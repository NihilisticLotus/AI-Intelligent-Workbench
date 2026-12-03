// 只核对登记项目下普通文件的元数据。目录选择、干跑与后台扫描共用同一条边界。
import { createHash } from 'node:crypto';
import { lstat, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { AutomationTrigger } from '@aic/protocol';
import { AppError, Errors } from './util';

type FileTrigger = Extract<AutomationTrigger, { kind: 'files' }>;
const MAX_FILES = 2048;
const MAX_ENTRIES = 8192;
const SKIP = new Set(['node_modules', 'dist', 'library', 'temp', 'intermediate', 'deriveddatacache', 'binaries', 'system volume information']);
const PRIVATE_NAME = /(?:^|[-_. ])(?:secret[s]?|credential[s]?|password[s]?|passwd|tokens?|cookies?|private[-_ ]?key|api[-_ ]?key|id_rsa|id_ed25519)(?:[-_. ]|$)|\.(?:pem|p12|pfx|key|kdbx|keystore)$/i;
const PROTECTED_ROOT = new Set(['.git', '.aic', '.aic-data', '.claude', '.codex', '.codebuddy', '.workbuddy', '.zcode', '.gemini', '.ssh', '.aws', '.azure']);
const errorScope = () => Errors.forbidden('只能选择项目内的普通文件夹，受保护目录和链接不能监控。');
const errorSize = () => Errors.tooLarge('监控范围过大，请选择更具体的项目子目录或文件类型。');

function allowed(name: string) {
  return name.length > 0 && name.length <= 255 && !name.startsWith('.') && !name.startsWith('$') &&
    !/[. ]$|[\\/:*?"<>|\u0000-\u001f]|~\d(?:\.|$)|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) &&
    !SKIP.has(name.toLowerCase()) && !PRIVATE_NAME.test(name);
}

async function readable<T>(operation: () => Promise<T>) {
  try { return await operation(); }
  catch (e) {
    if (e instanceof AppError) throw e;
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw Errors.notFound('项目文件夹或文件已移动，请重新核对监控范围。');
    throw Errors.forbidden('当前无法安全读取监控文件夹，请检查文件夹是否可访问。');
  }
}

function samePath(a: string, b: string) { return path.relative(a, b) === ''; }
function vanished(e: unknown) { return (e as NodeJS.ErrnoException).code === 'ENOENT'; }

async function safeDirectory(directory: string) {
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await realpath(directory), directory)) throw errorScope();
}

async function scopedRoot(projectRoot: string, folder: string) {
  if (!path.isAbsolute(projectRoot) || folder.length > 1000) throw errorScope();
  const parts = folder === '.' || folder === '' ? [] : folder.split('/');
  if (parts.length > 32 || !parts.every(allowed)) throw errorScope();
  // Windows 临时目录可能使用 8.3 的账户名。只在校验登记路径的每级均非链接之后转为规范名称。
  const project = path.resolve(projectRoot);
  let cursor = path.parse(project).root;
  const projectParts = project.substring(cursor.length).split(path.sep).filter(Boolean);
  if (!projectParts.length) throw errorScope();
  for (const part of projectParts) {
    if (PROTECTED_ROOT.has(part.toLowerCase())) throw errorScope();
    cursor = path.join(cursor, part);
    const stat = await lstat(cursor);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw errorScope();
  }
  const root = await realpath(project);
  if (root.split(path.sep).some(part => PROTECTED_ROOT.has(part.toLowerCase()))) throw errorScope();
  let absolute = root;
  for (const part of parts) {
    absolute = path.join(absolute, part);
    await safeDirectory(absolute);
  }
  return { absolute, folder: parts.join('/') || '.' };
}

/** 浏览结果只含相对标识；拒绝带链接的祖先，限制单次目录枚举。 */
export function listAutomationFolders(projectRoot: string, folder = '.') {
  return readable(async () => {
    const scope = await scopedRoot(projectRoot, folder);
    const items: { name: string; folder: string }[] = [];
    let entries = 0;
    let truncated = false;
    for await (const entry of await opendir(scope.absolute)) {
      if (++entries > MAX_ENTRIES) { truncated = true; break; }
      if (!entry.isDirectory() || !allowed(entry.name)) continue;
      if (items.length >= 250) { truncated = true; break; }
      try { await safeDirectory(path.join(scope.absolute, entry.name)); }
      catch (e) { if (vanished(e)) continue; throw e; }
      items.push({ name: entry.name, folder: scope.folder === '.' ? entry.name : scope.folder + '/' + entry.name });
    }
    await safeDirectory(scope.absolute);
    items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    return { folder: scope.folder, parent: scope.folder === '.' ? null : path.posix.dirname(scope.folder), items, truncated };
  });
}

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

/** 指纹中没有文件名或内容。纳秒时间、文件标识与大小可区分编辑器的原位保存和整文件替换。 */
export function scanAutomationFiles(projectRoot: string, trigger: FileTrigger, signal?: AbortSignal): Promise<string> {
  return readable(async () => {
    const scope = await scopedRoot(projectRoot, trigger.folder);
    const extensions = new Set(trigger.extensions.map(ext => ext.toLowerCase().replace(/^\./, '')));
    const files: [string, string][] = [];
    let entries = 0;
    async function visit(directory: string, relative: string, depth: number) {
      signal?.throwIfAborted();
      if (depth > 32) throw errorSize();
      await safeDirectory(directory);
      for await (const entry of await opendir(directory)) {
        signal?.throwIfAborted();
        if (++entries > MAX_ENTRIES) throw errorSize();
        if (entry.isSymbolicLink() || !allowed(entry.name)) continue;
        const child = path.join(directory, entry.name);
        const name = relative ? relative + '/' + entry.name : entry.name;
        if (entry.isDirectory()) {
          try { await visit(child, name, depth + 1); }
          catch (e) { if (!vanished(e)) throw e; }
          continue;
        }
        if (!entry.isFile() || (extensions.size && !extensions.has(path.extname(name).toLowerCase().slice(1)))) continue;
        const stat = await lstat(child, { bigint: true }).catch(e => { if (!vanished(e)) throw e; return null; });
        if (!stat?.isFile() || stat.nlink !== 1n) continue;
        if (files.length >= MAX_FILES) throw errorSize();
        files.push([hash(name), hash([stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/'))]);
      }
      await safeDirectory(directory);
    }
    await visit(scope.absolute, '', 0);
    files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return JSON.stringify(files);
  });
}

export function countAutomationFileChanges(before: string, after: string) {
  const old = new Map<string, string>(JSON.parse(before));
  const next = new Map<string, string>(JSON.parse(after));
  let count = 0;
  for (const [id, stamp] of next) if (old.get(id) !== stamp) count++;
  for (const id of old.keys()) if (!next.has(id)) count++;
  return count;
}
