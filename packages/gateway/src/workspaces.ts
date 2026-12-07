// 工作区只由登记记录寻址；任务副本与原项目之间不建立链接。
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, type Stats } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rm, writeFile, chmod, mkdtemp, rmdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { Errors } from './util';
import { WorkspaceRetention, WorkspaceOperationRecord, WorkspaceRecord, WorkspaceRequest, type MergeWorkspaceBody, type WorkspaceOperationResult, type WorkspaceChange, type WorkspaceChanges, type WorkspaceFile, type WorkspaceFileDiff } from '@aic/protocol';
import type { Db } from './db';
import { Git, GitError } from './git';
import { countReclaimChanges, reclaimContent, reclaimInventory, RECLAIM_BYTE_LIMIT, RECLAIM_ENTRY_LIMIT } from './workspace-reclaim';
import type { WorkspaceReclaimList, WorkspaceReclaimPreview } from '@aic/protocol';
import { IndependentCommandExecutor } from './independent/commands';
import { WorkspaceTransferReply, type WorkspaceTransferItem } from '@aic/protocol';
import type { WorkspaceFileReviewBody, WorkspaceFileReviewResult, WorkspaceFileReviews, WorkspaceTablePreview } from '@aic/protocol';
import type { SecretService } from './secrets';
import { HandoffRedactor } from './handoff/redact';
import { canPublishTableText, hideWorkspacePaths, parseTablePreview } from './workspace-table';

export const SNAPSHOT_FILE_LIMIT = 50 * 1024 * 1024;
export const COPY_CONFIRM_LIMIT = 100 * 1024 * 1024;
export const FILE_DIFF_LIMIT = 1024 * 1024;
const TURN_FILE_LIMIT = 1000;
const TURN_SIZE_LIMIT = 64 * 1024 * 1024;
function turnLimit() { return fail('workspace.turn_limit','副本文件清单或总大小超过本轮摘要上限，可查看任务累计改动。'); }
const IGNORED = new Set([
  '.git', 'node_modules', 'dist', '.venv', 'Library', 'Temp', 'Intermediate', 'DerivedDataCache', 'Binaries',
  '.aic-data', '.claude', '.codex', '.codebuddy', '.workbuddy', '.zcode', '.gemini', '.ssh', '.aws', '.azure',
].map(x => x.toLowerCase()));

export class WorkspaceError extends Error {
  constructor(readonly code: string, message: string, readonly files: string[] = [], readonly bytes?: number) { super(message); }
}
function fail(code: string, message: string): never { throw new WorkspaceError(code, message); }
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
// 只保留副本根的工作台目录，子目录中的同名文件仍属于项目。
function consolePath(relative: string): boolean {
  return samePath(relative.split('/')[0]!, '.aic');
}
const consoleSpec = process.platform === 'win32' ? ':(top,icase,literal).aic' : ':(top,literal).aic';
const excludeConsole = process.platform === 'win32' ? ':(top,exclude,icase,literal).aic' : ':(top,exclude,literal).aic';
function environmentPath(name: string) {
  return name.toLowerCase().split('/').some(part => part === '.env' || part.startsWith('.env.'));
}
export function protectedTablePath(name: string) {
  return environmentPath(name) || name.toLowerCase().split('/').some(part =>
    part === '.aic' || (part.startsWith('.') && IGNORED.has(part)) ||
    /^\.?(?:credentials?|secrets?|tokens?|passwords?|cookies)(?:\.|$)/.test(part));
}
// 跨版本展示旧文字只适用于普通源码。配置、凭据标记或含本机路径的文件仍可按既有入口查阅。
const quoteFile = /\.(?:txt|c|cc|cpp|cxx|h|hpp|cs|gd|lua|js|jsx|ts|tsx|py|shader|hlsl|glsl)$/i;
const sensitiveQuote = /password|passwd|credential|secret|token|authorization|bearer|cookie|api[ _-]?key|private[ _-]?key|密钥|密码|令牌|凭据|\*\*\*|已(?:打码|脱敏|隐藏)/i;
function reviewPathHash(relative: string) {
  return createHash('sha256').update(relative).digest('hex');
}
export function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== '' && !rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel);
}
export function workspaceRelative(value: string): string {
  if (!value || value.includes('\0') || value.includes(':') || value.includes('\\') || value.startsWith('/') || value.split('/').some(x => !x || x === '.' || x === '..')) {
    return fail('workspace.path', '文件路径不在工作区内。');
  }
  return value;
}
function matches(file: string, globs: string[]): boolean {
  return globs.some(raw => {
    const glob = raw.replaceAll('\\', '/').replace(/\/$/, '');
    if (!glob || glob.startsWith('/') || glob.includes(':') || glob.split('/').includes('..')) return fail('workspace.glob', '文件规则必须是工作区内的相对通配符。');
    const candidate = process.platform === 'win32' ? file.toLowerCase() : file;
    const pattern = process.platform === 'win32' ? glob.toLowerCase() : glob;
    return path.posix.matchesGlob(candidate, pattern) || path.posix.matchesGlob(candidate, `${pattern}/**`);
  });
}
async function safePath(root: string, relative: string, missing = false): Promise<string> {
  const parts = workspaceRelative(relative).split('/');
  let cursor = root;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    try {
      const stat = await lstat(cursor);
      if (stat.isSymbolicLink()) fail('workspace.link', '工作区包含符号链接或目录联接，不能安全操作。');
      const actual = await realpath(cursor);
      if (!isInside(root, actual)) fail('workspace.path', '文件路径越过工作区边界。');
      if (stat.isFile() && stat.nlink > 1) fail('workspace.link', '工作区文件具有硬链接，不能安全操作。');
    } catch (e) {
      if (missing && (e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw e;
    }
  }
  return cursor;
}
/** 同步程序可保留修改时间，缓存还需核对文件状态变更时间。 */
export type HashCache = Map<string, { size: number; mtimeMs: number; ctimeMs: number; ino: number; hash: string }>;
async function fileInfo(root: string, relative: string): Promise<WorkspaceFile> {
  const file = await safePath(root, relative);
  return hashFile(root, relative, file, await lstat(file));
}
// 旧索引或基准路径可能已变成目录；目录中的现有文件由 Git 另行列出。
async function inspectWorktreeFile(root: string, relative: string) {
  try {
    const file = await safePath(root, relative);
    const stat = await lstat(file);
    if (!stat.isDirectory()) return { file, stat };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
  }
}
async function hashFile(root: string, relative: string, file: string, before: Stats, cache?: HashCache): Promise<WorkspaceFile> {
  if (!before.isFile()) fail('workspace.file', '工作区只支持普通文件。');
  const known = cache?.get(file);
  if (known && known.size === before.size && known.mtimeMs === before.mtimeMs && known.ctimeMs === before.ctimeMs && known.ino === before.ino) return { path: relative, size: before.size, mtimeMs: before.mtimeMs, hash: known.hash };
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const after = await lstat(await safePath(root, relative));
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || before.ino !== after.ino) fail('workspace.changed', '准备工作区时文件发生变化，请重试。');
  const digest = hash.digest('hex');
  // 与 git 的“同一时刻写入”判断一致：刚修改不到 2 秒的文件不缓存，避免同一时间戳内的再次写入被漏掉。
  if (cache && Date.now() - Math.max(before.mtimeMs, before.ctimeMs) > 2000) cache.set(file, { size: before.size, mtimeMs: before.mtimeMs, ctimeMs: before.ctimeMs, ino: before.ino, hash: digest });
  return { path: relative, size: before.size, mtimeMs: before.mtimeMs, hash: digest };
}
async function enumerate(root: string, ignores: string[], builtins: boolean, legacyFiles: readonly string[] = []): Promise<WorkspaceFile[]> {
  // 先校验规则，空目录也不能绕过非法规则校验。
  for (const glob of ignores) matches('aic-validation', [glob]);
  const result: WorkspaceFile[] = [];
  const visit = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = path.relative(root, path.join(dir, entry.name)).split(path.sep).join('/');
      if (consolePath(rel) || entry.name.toLowerCase() === '.git' || (builtins && IGNORED.has(entry.name.toLowerCase())) || matches(rel, ignores)) continue;
      const file = await safePath(root, rel);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) result.push(await fileInfo(root, rel));
      else fail('workspace.file', '工作区包含不能复制的特殊文件。');
    }
  };
  await visit(root);
  // 旧应用凭据只授权核对列出的路径，不遍历项目自己的 .aic。
  for (const name of legacyFiles) {
    try { result.push(await fileInfo(root, name)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  return result.sort((a,b) => a.path.localeCompare(b.path));
}
function equivalent(a: WorkspaceFile[], b: WorkspaceFile[]) {
  return a.length === b.length && a.every((f,i) => f.path === b[i]?.path && f.hash === b[i]?.hash);
}

export class WorkspaceManager {
  private reclaimTickets = new Map<string, { device: string; task: string; digest: string; expires: number }>();
  private projectOperations = new Set<string>();
  private pending = new Map<string, Promise<unknown>>();
  private changesCache = new Map<string, { fingerprint: string; until: number; value: { result: WorkspaceChanges; tree: string } }>();
  private hashCaches = new Map<string, HashCache>();
  invalidate(taskId: string) { this.changesCache.delete(taskId); }
  /** null 表示路径空闲；已有文件只在收据匹配时返回哈希，其他情况保留原文件。 */
  private async artifactHash(record: WorkspaceRecord, name: string): Promise<string | null | undefined> {
    const receipt = this.db.get<{hash:string}>('SELECT hash FROM workspace_artifacts WHERE task_id=? AND path=?',record.taskId,name);
    try {
      await safePath(record.path,name);
      if (receipt && (await fileInfo(record.path,name)).hash === receipt.hash) return receipt.hash;
      return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined;
      // 路径在副本内被删除时，基准或暂存区里的项目文件仍归项目所有。
      if (record.kind === 'worktree' && record.baseRef) {
        const tracked = await this.git.checked(['ls-files','--cached','--with-tree='+record.baseRef,'-z','--',consoleSpec],this.options(record));
        const reserved = tracked.toString().split('\0').filter(Boolean);
        if (reserved.some(file => samePath(file,name) || isInside(file,name) || isInside(name,file))) return undefined;
      }
      return null;
    }
  }
  async artifactConflicts(taskId: string, name: string): Promise<boolean> {
    const record = this.get(taskId);
    return !!record && record.state === 'ready' && (await this.artifactHash(await this.checkedRecord(taskId),name)) === undefined;
  }
  /** 只发布到登记副本。目标目录与文件由现有 Windows 句柄宿主校验。 */
  writeTaskArtifacts(taskId: string, files: ReadonlyMap<string,string>) {
    // 保留目录已从改动和快照排除，说明写入只需与其他说明写入及清理串行。
    return this.exclusive('artifacts:'+taskId, async () => {
      const record = await this.checkedRecord(taskId);
      if (record.state !== 'ready' || record.reclaimMove) return;
      const artifacts = new Map(files);
      for (const name of artifacts.keys()) {
        if (name !== '.aic/TASK.md' && !/^\.aic\/handoffs\/[1-9]\d*\.(json|md)$/.test(name)) fail('workspace.path','工作台说明文件名无效。');
      }
      // 忽略文件自身也被 * 覆盖，Agent 的普通 git add 不会暂存本目录。
      if (record.kind === 'worktree') artifacts.set('.aic/.gitignore','*\n');
      const directory = await safePath(await this.root(),'workspace-transfers',true);
      await mkdir(directory, {recursive:true});
      const tmp = await mkdtemp(path.join(directory,taskId+'-'));
      const batch: WorkspaceTransferItem[] = [];
      try {
        for (const [name,text] of artifacts) {
          const hash = createHash('sha256').update(text).digest('hex');
          const current = await this.artifactHash(record,name);
          if (current === undefined || current === hash) continue;
          const source = path.join(tmp,batch.length+'.after');
          await writeFile(source,text,{flag:'wx',mode:0o600});
          batch.push({path:name,expectedHash:current,source,sourceHash:hash});
        }
        if (!batch.length) return;
        await this.guardedTransfer(record.path,batch,tmp);
        this.db.tx(() => {
          for (const item of batch) this.db.run('INSERT INTO workspace_artifacts(task_id,path,hash) VALUES(?,?,?) ON CONFLICT(task_id,path) DO UPDATE SET hash=excluded.hash',taskId,item.path,item.sourceHash);
        });
      } finally {
        if (path.dirname(tmp) !== directory) fail('workspace.path','说明文件的临时目录位置不匹配。');
        await rm(tmp,{recursive:true,force:true});
      }
    });
  }
  /** 删除本任务登记的检查点引用（取消未发送的交接时使用）。 */
  dropCheckpoint(taskId: string, ref: string) {
    return this.exclusive(taskId, async () => {
      const record = await this.checkedRecord(taskId);
      const row = this.db.get<{oid:string}>('SELECT oid FROM handoff_checkpoints WHERE task_id=? AND ref=?',taskId,ref);
      if (!row) return;
      await this.git.checked(['update-ref','-d',ref,row.oid],this.options(record));
      this.db.run('DELETE FROM handoff_checkpoints WHERE task_id=? AND ref=?',taskId,ref);
    });
  }
  /** 删除工作台写过且未被改动的说明文件；被 Agent 改过的保留。 */
  removeTaskArtifacts(taskId: string, names: readonly string[]) {
    return this.exclusive('artifacts:'+taskId, async () => {
      const record = await this.checkedRecord(taskId);
      if (record.state !== 'ready') return;
      for (const name of names) if (!/^\.aic\/handoffs\/[1-9]\d*\.(json|md)$/.test(name)) fail('workspace.path','工作台说明文件名无效。');
      const batch: WorkspaceTransferItem[] = [];
      for (const name of names) {
        const current = await this.artifactHash(record,name);
        if (current) batch.push({path:name,expectedHash:current,source:null,sourceHash:null});
      }
      if (!batch.length) return;
      const directory = await safePath(await this.root(),'workspace-transfers',true);
      await mkdir(directory, {recursive:true});
      const tmp = await mkdtemp(path.join(directory,taskId+'-'));
      try { await this.guardedTransfer(record.path,batch,tmp); }
      finally {
        if (path.dirname(tmp) !== directory) fail('workspace.path','说明文件的临时目录位置不匹配。');
        await rm(tmp,{recursive:true,force:true});
      }
      this.db.tx(() => { for (const item of batch) this.db.run('DELETE FROM workspace_artifacts WHERE task_id=? AND path=?',taskId,item.path); });
    });
  }
  async settle() { await Promise.allSettled([...this.pending.values()]); }
  constructor(private readonly db: Db, readonly git: Git, private readonly dataDir: string,
    private readonly tablePrivacy?: { secrets: SecretService; sessionSecrets: (id: string) => readonly string[] }) {}

  get(taskId: string): WorkspaceRecord | undefined {
    const row = this.db.get<{ record_json: string }>('SELECT record_json FROM workspace_records WHERE task_id=?', taskId);
    return row ? WorkspaceRecord.parse(JSON.parse(row.record_json)) : undefined;
  }
  private save(record: WorkspaceRecord) {
    this.db.run('INSERT INTO workspace_records(task_id,record_json,updated_at) VALUES(?,?,?) ON CONFLICT(task_id) DO UPDATE SET record_json=excluded.record_json,updated_at=excluded.updated_at', record.taskId, JSON.stringify(record), Date.now());
  }
  private async exclusive<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(id);
    const next = (previous ?? Promise.resolve()).catch(() => {}).then(operation);
    this.pending.set(id, next);
    try { return await next; } finally { if (this.pending.get(id) === next) this.pending.delete(id); }
  }
  private async root() {
    await mkdir(this.dataDir, { recursive: true });
    return realpath(this.dataDir);
  }
  private async location(request: Pick<WorkspaceRequest, 'projectId' | 'taskId'>, parent = 'worktrees') {
    // ID 不解析；用完整 ID 保证不同任务的短前缀碰撞不会覆盖目录。
    for (const id of [request.projectId, request.taskId]) if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) fail('workspace.id', '工作区标识无效。');
    return safePath(await this.root(), `${parent}/${request.projectId}/${request.taskId}`, true);
  }
  private async checkedRecord(id: string) {
    const record = this.get(id);
    if (!record) return fail('workspace.missing', '没有登记的工作副本。');
    if (record.taskId !== id) fail('workspace.id', '工作副本登记标识不匹配。');
    const expected = await this.location(record);
    if (!samePath(expected, record.path)) return fail('workspace.path', '工作副本登记路径不匹配，已停止操作。');
    if (!samePath(await realpath(record.path), record.path)) return fail('workspace.path', '工作副本路径发生变化，已停止操作。');
    if (record.gitDir && !samePath(await this.location(record, 'shadow'), record.gitDir)) fail('workspace.path', '影子仓库路径不匹配。');
    if (!samePath(await realpath(record.projectPath), record.projectPath)) fail('workspace.path', '原项目位置发生变化。');
    if (record.kind === 'worktree') {
      const pointer = await readFile(await safePath(record.path, '.git'), 'utf8');
      const match = /^gitdir: (.+)\r?\n?$/.exec(pointer);
      if (!match || !record.worktreeGitDir || !samePath(path.resolve(record.path, match[1]!.trim()), record.worktreeGitDir)) fail('workspace.registration', '工作副本的 git 登记文件发生变化。');
      const backlink = (await readFile(path.join(record.worktreeGitDir,'gitdir'),'utf8')).trim();
      if (!samePath(path.resolve(backlink),path.join(record.path,'.git'))) fail('workspace.registration', 'git 工作副本登记不匹配。');
    }
    return record;
  }
  async runtimePath(taskId: string): Promise<string> {
    const record = await this.checkedRecord(taskId);
    if (record.state !== 'ready' || record.reclaimMove) return fail('workspace.state', '工作副本尚未准备好，不能启动任务。');
    return record.path;
  }
  private options(record: WorkspaceRecord) {
    const gitDir = record.gitDir ?? record.worktreeGitDir;
    return { cwd: record.path, gitDir, workTree: gitDir ? record.path : undefined };
  }
  private async create(input: WorkspaceRequest, kind: 'worktree' | 'copy') {
    const request = WorkspaceRequest.parse(input);
    return this.exclusive(request.taskId, async () => {
      if (!this.git.available) throw new GitError('unavailable', 'worktree');
      if (this.get(request.taskId)) fail('workspace.exists', '任务已经有登记的工作副本。');
      const source = await realpath(request.projectPath);
      const data = await this.root();
      if (samePath(source, data) || isInside(source, data) || isInside(data, source)) fail('workspace.overlap', '项目与数据目录不能互相包含。');
      const target = await this.location(request);
      try { await lstat(target); return fail('workspace.exists', '工作副本目录已存在，不能覆盖。'); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      let sourceFiles: WorkspaceFile[];
      let baseRef: string | null = null, baseBranch: string | null = null, branch: string | null = null;
      if (kind === 'worktree') {
        const cwd = { cwd: source };
        if ((await this.git.checked(['rev-parse','--is-inside-work-tree'], cwd)).toString().trim() !== 'true') fail('workspace.git', '项目目录不是有效的 git 仓库。');
        const top = (await this.git.checked(['rev-parse','--show-toplevel'], cwd)).toString().trim();
        if (!samePath(await realpath(top), source)) fail('workspace.git', '请使用 git 仓库的根目录创建项目。');
        baseRef = (await this.git.checked(['rev-parse','--verify','HEAD'], cwd)).toString().trim();
        const symbolic = await this.git.run(['symbolic-ref','--quiet','--short','HEAD'], cwd);
        baseBranch = symbolic.code === 0 ? symbolic.stdout.toString().trim() : null;
        const slug = request.title.toLowerCase().match(/[a-z0-9]+/g)?.join('-').slice(0, 40);
        branch = `aic/${request.taskId}${slug ? `-${slug}` : ''}`;
        const exists = await this.git.run(['show-ref','--verify','--quiet',`refs/heads/${branch}`], cwd);
        if (exists.code === 0) fail('workspace.exists', '任务分支已经存在，不能接管或覆盖。');
        if (exists.code !== 1) throw new GitError('failed', 'show-ref', exists.code);
        const allUntracked = request.carryGlobs.length ? await this.git.checked(['ls-files','--others','-z'], cwd) : Buffer.alloc(0);
        sourceFiles = [];
        for (const rel of allUntracked.toString().split('\0').filter(Boolean)) {
          if (!consolePath(rel) && matches(rel, request.carryGlobs)) sourceFiles.push(await fileInfo(source, rel));
        }
      } else sourceFiles = await enumerate(source, request.ignoreGlobs, true);
      const bytes = sourceFiles.reduce((sum,f) => sum + f.size, 0);
      if (bytes > COPY_CONFIRM_LIMIT && !request.confirmLargeCopy) throw new WorkspaceError('workspace.copy_confirmation', '需要确认复制超过 100 MB 的文件。', sourceFiles.map(f => f.path), bytes);
      let lfs = false;
      try { lfs = /filter\s*=\s*lfs/.test(await readFile(await safePath(source,'.gitattributes'), 'utf8')); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      const record: WorkspaceRecord = {
        taskId: request.taskId, projectId: request.projectId, kind, path: target, projectPath: source,
        gitDir: kind === 'copy' ? await this.location(request, 'shadow') : null, worktreeGitDir: null, branch, baseBranch, baseRef,
        snapshotBefore: null, snapshotAfter: null, ignoreGlobs: request.ignoreGlobs,
        largeFiles: sourceFiles.filter(f => f.size > SNAPSHOT_FILE_LIMIT), sourceFiles, snapshotFiles: [], lfs, state: 'preparing', createdAt: Date.now(),
      };
      this.save(record);
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await this.location(request);
        if (kind === 'worktree') {
          await this.git.checked(['worktree','add','-b',branch!,target,baseRef!], { cwd: source });
          record.worktreeGitDir = await realpath((await this.git.checked(['rev-parse','--absolute-git-dir'], { cwd: target })).toString().trim());
          this.save(record);
          record.largeFiles = (await this.currentFiles(record)).filter(f => f.size > SNAPSHOT_FILE_LIMIT);
        }
        else {
          await mkdir(target);
          await mkdir(record.gitDir!, { recursive: true });
          await this.git.checked(['init'], this.options(record));
        }
        for (const file of sourceFiles) {
          const from = await safePath(source, file.path);
          const to = await safePath(target, file.path, true);
          await mkdir(path.dirname(to), { recursive: true });
          await safePath(target, file.path, true);
          await copyFile(from, to, 1); // COPYFILE_EXCL：不覆盖已检出的文件。
          const copied = await fileInfo(target, file.path);
          const current = await fileInfo(source, file.path);
          if (copied.hash !== file.hash || current.hash !== file.hash) fail('workspace.changed', '复制时原文件发生变化，已停止准备。');
        }
        if (kind === 'copy' && !equivalent(sourceFiles, await enumerate(source, request.ignoreGlobs, true))) fail('workspace.changed', '复制期间原目录发生变化，已停止准备。');
        // 检出后的链接也必须拒绝，避免后续 Agent 沿链接触碰原项目。
        await this.currentFiles(record);
        record.state = 'ready'; this.save(record);
        if (kind === 'copy') await this.takeSnapshot(record, '任务开始前');
        return this.get(record.taskId)!;
      } catch (e) {
        record.state = 'failed'; this.save(record);
        // 保留失败登记供安全清理，不假装已经准备好，也不退回原目录执行。
        throw e;
      }
    });
  }
  createWorktree(input: WorkspaceRequest) { return this.create(input, 'worktree'); }
  createCopy(input: WorkspaceRequest) { return this.create(input, 'copy'); }

  private async currentFiles(record: WorkspaceRecord, limitTurn = false): Promise<WorkspaceFile[]> {
    if (record.kind === 'copy') return enumerate(record.path, record.ignoreGlobs, true);
    const opts = {...this.options(record),...(limitTurn ? {maxOutput:256*1024} : {})};
    const names = (await this.git.checked(['ls-files','--cached','--others','--exclude-standard','-z'],opts)).toString().split('\0').filter(Boolean);
    // 暂存区里已删除但磁盘仍存在的基线文件也要比较，不能被新 .gitignore 隐藏。
    if (record.baseRef) names.push(...(await this.git.checked(['ls-tree','-r','--name-only','-z',record.baseRef],opts)).toString().split('\0').filter(Boolean));
    const paths = [...new Set(names)].filter(file => !consolePath(file));
    if (limitTurn) {
      if (paths.length > TURN_FILE_LIMIT) return turnLimit();
      let bytes = 0;
      for (const relative of paths) {
        bytes += (await inspectWorktreeFile(record.path, relative))?.stat.size ?? 0;
        if (bytes > TURN_SIZE_LIMIT) return turnLimit();
      }
    }
    let cache = this.hashCaches.get(record.taskId);
    if (!cache) { cache = new Map(); this.hashCaches.set(record.taskId, cache); }
    const result: WorkspaceFile[] = [];
    for (const relative of paths) {
      const info = await inspectWorktreeFile(record.path, relative);
      if (info) result.push(await hashFile(record.path, relative, info.file, info.stat, cache));
    }
    return result;
  }

  private async buildTree(record: WorkspaceRecord, files: WorkspaceFile[], objectEnv: NodeJS.ProcessEnv = {}, limitTurn = false): Promise<string> {
    const index = path.join(await this.root(), `workspace-index-${randomUUID()}`);
    const opts = { ...this.options(record), env: { ...objectEnv, GIT_INDEX_FILE: index } };
    try {
      await this.git.checked(['read-tree','--empty'], opts);
      const small = files.filter(f => f.size <= SNAPSHOT_FILE_LIMIT);
      // 显式文件清单含未跟踪文件；私有索引不修改 Agent 或用户已经暂存的内容。
      if(record.kind==='copy') {
        // 影子快照必须保存原始字节，不能让 autocrlf 或 attributes 过滤器改变回滚内容。
        const entries:string[]=[];
        for(const file of small) {
          const target=await safePath(record.path,file.path);
          const oid=(await this.git.checked(['hash-object','-w','--no-filters','--',target],opts)).toString().trim();
          entries.push(`100644 ${oid}\t${workspaceRelative(file.path)}\0`);
        }
        if(entries.length)await this.git.checked(['update-index','-z','--index-info'],{...opts,input:entries.join('')});
      } else if (small.length) await this.git.checked(['add','-f','--pathspec-from-file=-','--pathspec-file-nul'], {
        ...opts, input: Buffer.from(small.map(f => workspaceRelative(f.path)).join('\0') + '\0'),
        env: { ...opts.env, GIT_LITERAL_PATHSPECS: '1' },
      });
      const tree = (await this.git.checked(['write-tree'], opts)).toString().trim();
      const current = await this.currentFiles(record,limitTurn);
      if (!equivalent([...files].sort((a,b)=>a.path.localeCompare(b.path)), [...current].sort((a,b)=>a.path.localeCompare(b.path)))) fail('workspace.changed', '读取改动时文件发生变化，请刷新。');
      return tree;
    } finally {
      await rm(index, { force: true }); await rm(`${index}.lock`, { force: true });
    }
  }
  private async takeSnapshot(record: WorkspaceRecord, label: string) {
    const files = await this.currentFiles(record);
    const tree = await this.buildTree(record, files);
    const args = ['commit-tree', tree, '-m', label];
    if (record.snapshotAfter) args.push('-p', record.snapshotAfter);
    const oid = (await this.git.checked(args, { ...this.options(record), env: {
      GIT_AUTHOR_NAME: 'AI Console', GIT_AUTHOR_EMAIL: 'snapshot@ai-console.local',
      GIT_COMMITTER_NAME: 'AI Console', GIT_COMMITTER_EMAIL: 'snapshot@ai-console.local',
    } })).toString().trim();
    await this.git.checked(['update-ref','refs/heads/aic/snapshots', oid], this.options(record));
    record.snapshotBefore ??= oid; record.snapshotAfter = oid; record.baseRef ??= oid; record.snapshotFiles = files;
    // 首次大文件清单作为回滚能力依据；后续大文件的变化通过 diff 单独检测。
    this.save(record);
    return oid;
  }
  snapshot(taskId: string, label: string): Promise<string> {
    return this.exclusive(taskId, async () => {
      const record = await this.checkedRecord(taskId);
      if (record.kind !== 'copy' || record.state !== 'ready') return fail('workspace.state', '此工作区不能创建影子快照。');
      return this.takeSnapshot(record, label);
    });
  }

  async sourceChanges(taskId: string): Promise<string[]> {
    const record = await this.checkedRecord(taskId);
    const current = await enumerate(record.projectPath, record.ignoreGlobs, true);
    const before = new Map(record.sourceFiles.filter(f => !consolePath(f.path)).map(f => [f.path, f.hash]));
    const after = new Map(current.map(f => [f.path, f.hash]));
    return [...new Set([...before.keys(), ...after.keys()])].filter(p => before.get(p) !== after.get(p));
  }

  /** git 工作树共享原仓库的对象库，计算差异所需的新对象只临时写入工作台。 */
  private async openComparisonObjects(record: WorkspaceRecord, turn = false) {
    if (record.kind!=='worktree') return {env:{}, close:async () => {}};
    const objects=(await this.git.checked(['rev-parse','--path-format=absolute','--git-path','objects'],this.options(record))).toString().trimEnd();
    if (!path.isAbsolute(objects)) return fail('workspace.path','找不到登记工作树对应的 Git 对象目录。');
    const root=await this.root();
    const temporary=await mkdtemp(path.join(root,turn ? 'turn-comparison-' : 'comparison-'));
    const env = {GIT_OBJECT_DIRECTORY:temporary,GIT_ALTERNATE_OBJECT_DIRECTORIES:JSON.stringify(objects.split(path.sep).join('/'))};
    return {env, close:async () => {
      if(path.dirname(temporary)!==root) fail('workspace.path','临时对象目录登记有误。');
      await rm(temporary,{recursive:true,force:true,maxRetries:3,retryDelay:50});
    }};
  }
  private async comparisonObjects<T>(record: WorkspaceRecord, read: (env:NodeJS.ProcessEnv)=>Promise<T>) {
    const objects = await this.openComparisonObjects(record);
    try { return await read(objects.env); }
    finally { await objects.close(); }
  }
  /** 私有对象只活到本轮结束。复制副本直接使用运行入口已经创建的影子快照。 */
  beginTurnComparison(taskId: string) {
    return this.exclusive(taskId, async () => {
      const record = await this.checkedRecord(taskId);
      if (record.state !== 'ready') return fail('workspace.state','工作副本尚未就绪。');
      const objects = await this.openComparisonObjects(record,true);
      const capture = async (side: WorkspaceRecord) => {
        if (side.kind === 'copy') {
          if (!side.snapshotAfter) return fail('workspace.base','缺少本轮的副本快照。');
          const files = side.snapshotFiles.filter(f => !consolePath(f.path));
          if (files.length > TURN_FILE_LIMIT || files.reduce((n,f) => n+f.size,0) > TURN_SIZE_LIMIT) return turnLimit();
          return { tree:side.snapshotAfter, files };
        }
        const files = await this.currentFiles(side,true);
        return { tree:await this.buildTree(side,files,objects.env,true), files };
      };
      try {
        const before = await capture(record);
        return { close:objects.close, finish:() => this.exclusive(taskId, async () => {
          const latest = await this.checkedRecord(taskId);
          if (latest.state !== 'ready' || latest.kind !== record.kind || latest.baseRef !== record.baseRef)
            return fail('workspace.changed','本轮期间工作副本登记已变更。');
          const after = await capture(latest);
          if ((record.kind === 'copy' || before.tree === after.tree) && equivalent(before.files, after.files)) return [];
          return this.compareTrees(latest,before.tree,after.tree,after.files,before.files.filter(f => f.size > SNAPSHOT_FILE_LIMIT),objects.env);
        }) };
      } catch (error) {
        await objects.close();
        throw error;
      }
    });
  }
  private async changes(record: WorkspaceRecord, liveCopy = false, env?:NodeJS.ProcessEnv, needTree=false): Promise<{ result: WorkspaceChanges; tree: string }> {
    if (!record.baseRef) return fail('workspace.base', '工作副本没有可比较的基准。');
    const useSnapshot = record.kind === 'copy' && !liveCopy;
    const current = useSnapshot ? record.snapshotFiles.filter(f => !consolePath(f.path)) : await this.currentFiles(record);
    // git 内容指纹让外部编辑立即失效；copy 以最新快照为准，快照完成即失效。
    const fingerprint = JSON.stringify([record.baseRef, record.snapshotAfter, current.map(f => [f.path, f.hash, f.size])]);
    const cached = this.changesCache.get(record.taskId);
    if (!needTree && cached && cached.until > Date.now() && cached.fingerprint === fingerprint) return cached.value;
    if(record.kind==='worktree' && !env) return this.comparisonObjects(record, objects=>this.changes(record,liveCopy,objects));
    const tree = useSnapshot ? record.snapshotAfter! : await this.buildTree(record, current,env);
    const files = await this.compareTrees(record,record.baseRef,tree,current,record.largeFiles,env);
    const value = { tree, result: { files, revision: createHash('sha256').update(fingerprint).digest('hex'), added: files.reduce((n,f) => n+f.added,0), removed: files.reduce((n,f) => n+f.removed,0) } };
    if (!liveCopy) this.changesCache.set(record.taskId, { fingerprint, until: Date.now() + 1500, value });
    return value;
  }
  private async compareTrees(record:WorkspaceRecord, from:string, tree:string, current:WorkspaceFile[], largeFiles:WorkspaceFile[], env?:NodeJS.ProcessEnv) {
    const opts = {...this.options(record),env};
    const baseEntries = (await this.git.checked(['ls-tree','-rlz', from], opts)).toString().split('\0').filter(Boolean);
    const baseSizes = new Map<string, number>();
    for (const entry of baseEntries) {
      const match = /^\d+ blob [a-f0-9]+\s+(\d+)\t([\s\S]*)$/.exec(entry);
      if (match) baseSizes.set(match[2]!, Number(match[1]));
    }
    const afterSizes = new Map(current.map(f => [f.path, f.size]));
    const readDiff = async (option: string, detectRenames = true) =>
      (await this.git.checked(['diff','--no-ext-diff','--no-textconv',detectRenames ? '--find-renames' : '--no-renames',from,tree,option,'-z','--','.',excludeConsole],opts)).toString().split('\0');
    const readCounts = async (detectRenames: boolean) => {
      const stats = await readDiff('--numstat', detectRenames);
      const counts = new Map<string, { added: number; removed: number; binary: boolean }>();
      for (let i = 0; i < stats.length && stats[i]; i++) {
        const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(stats[i]!);
        if (!m) fail('workspace.diff', '无法解析改动统计。');
        let file = m[3]!;
        if (!file) { i++; file = stats[++i]!; }
        counts.set(file, { added: m[1] === '-' ? 0 : Number(m[1]), removed: m[2] === '-' ? 0 : Number(m[2]), binary: m[1] === '-' });
      }
      return counts;
    };
    const status = await readDiff('--name-status'), counts = await readCounts(true);
    const largeBase = new Map(largeFiles.map(f => [f.path, f]));
    const hasLargeSide = (file: string) => largeBase.has(file) || (afterSizes.get(file) ?? 0) > SNAPSHOT_FILE_LIMIT;
    let separateCounts: typeof counts | undefined;
    const files: WorkspaceChange[] = [];
    for (let i = 0; i < status.length && status[i]; i++) {
      const mode = status[i]![0];
      const oldPath = workspaceRelative(status[++i]!);
      const file = mode === 'R' ? workspaceRelative(status[++i]!) : oldPath;
      if (!['A','M','D','R','T'].includes(mode!)) fail('workspace.diff', '改动类型暂不支持。');
      // 大资源在比较树中可能没有对象。若 Git 把另一份小文件配成改名，
      // 恢复小文件独立的增删统计，大资源本身由下方两端的清单补回。
      if (mode === 'R' && (hasLargeSide(oldPath) || hasLargeSide(file))) {
        separateCounts ??= await readCounts(false);
        for (const [name, change] of [[oldPath,'D'],[file,'A']] as const) {
          if (hasLargeSide(name)) continue;
          const stat = separateCounts.get(name);
          if (!stat) fail('workspace.diff', '缺少文件的独立增删统计。');
          const beforeSize = baseSizes.get(name) ?? 0, afterSize = afterSizes.get(name) ?? 0;
          files.push({path:name,status:change,...stat,beforeSize,afterSize,tooLarge:Math.max(beforeSize,afterSize)>FILE_DIFF_LIMIT});
        }
        continue;
      }
      const beforeSize = baseSizes.get(oldPath) ?? 0, afterSize = afterSizes.get(file) ?? 0;
      files.push({ path: file, ...(mode === 'R' ? { oldPath } : {}), status: (mode === 'T' ? 'M' : mode) as WorkspaceChange['status'],
        ...(counts.get(file) ?? { added: 0, removed: 0, binary: false }), beforeSize, afterSize,
        tooLarge: beforeSize > FILE_DIFF_LIMIT || afterSize > FILE_DIFF_LIMIT });
    }
    // 快照不存大文件，但不能把它们的变化静默丢掉或误显示成删除。
    for (const f of current) {
      const initial = largeBase.get(f.path);
      if (f.size <= SNAPSHOT_FILE_LIMIT && !initial) continue;
      if (initial?.hash === f.hash) {
        const at = files.findIndex(x => x.path === f.path);
        if (at >= 0) files.splice(at, 1);
        continue;
      }
      const at = files.findIndex(x => x.path === f.path);
      const change: WorkspaceChange = { path: f.path, status: initial || baseSizes.has(f.path) ? 'M' : 'A', added: 0, removed: 0, binary: true, tooLarge: true, beforeSize: initial?.size ?? baseSizes.get(f.path) ?? 0, afterSize: f.size };
      if (at >= 0) files[at] = change; else files.push(change);
    }
    for (const initial of largeFiles) if (!consolePath(initial.path) && !afterSizes.has(initial.path) && !files.some(f => f.path === initial.path)) {
      files.push({ path: initial.path, status: 'D', added: 0, removed: 0, binary: true, tooLarge: true, beforeSize: initial.size, afterSize: 0 });
    }
    return files;
  }
  diff(taskId: string): Promise<WorkspaceChanges> {
    return this.exclusive(taskId, async () => (await this.changes(await this.checkedRecord(taskId))).result);
  }
  /** 检查点单独核对原始字节，包括 git 忽略的环境文件；不复用显示改动的哈希缓存。 */
  private async checkpointFiles(record: WorkspaceRecord, previous: readonly WorkspaceFile[] = []) {
    this.hashCaches.delete(record.taskId);
    const files = await this.currentFiles(record);
    const seen = new Set(files.map(file => file.path));
    const names = previous.map(file => file.path);
    if (record.kind === 'worktree') {
      const ignored = await this.git.checked(['ls-files','--others','--ignored','--exclude-standard','-z','--',':(icase,glob)**/.env',':(icase,glob)**/.env.*'], this.options(record));
      names.push(...ignored.toString().split('\0').filter(Boolean));
    }
    for (const name of new Set(names)) {
      if (seen.has(name) || consolePath(name)) continue;
      try { files.push(await fileInfo(record.path, name)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return files.sort((a,b) => a.path.localeCompare(b.path));
  }

  createCheckpoint(taskId: string, ordinal: number) {
    return this.exclusive(taskId, async () => {
      if (!Number.isSafeInteger(ordinal) || ordinal < 1) throw Errors.badRequest('检查点序号无效');
      const record = await this.checkedRecord(taskId);
      if (record.state !== 'ready') throw Errors.invalidState('工作副本尚未准备好');
      const files = await this.checkpointFiles(record);
      const ref = 'refs/aic/checkpoints/' + taskId + '/' + ordinal;
      const index = path.join(await this.root(), 'workspace-index-' + randomUUID());
      const opts = { ...this.options(record), env: { GIT_INDEX_FILE: index, GIT_AUTHOR_NAME: 'AI Console',
        GIT_AUTHOR_EMAIL: 'snapshot@ai-console.local', GIT_COMMITTER_NAME: 'AI Console', GIT_COMMITTER_EMAIL: 'snapshot@ai-console.local' } };
      try {
        await this.git.checked(['read-tree','--empty'], opts);
        const entries: string[] = [];
        for (const file of files) {
          if (environmentPath(file.path) || file.size > SNAPSHOT_FILE_LIMIT) continue;
          const local = await safePath(record.path, file.path);
          const data = await readFile(local);
          if (createHash('sha256').update(data).digest('hex') !== file.hash) fail('workspace.changed','生成检查点期间文件已变化。');
          const oid = (await this.git.checked(['hash-object','-w','--stdin','--no-filters'], { ...opts, input: data })).toString().trim();
          const mode = (await lstat(local)).mode & 0o111 ? '100755' : '100644';
          entries.push(mode + ' ' + oid + '\t' + workspaceRelative(file.path) + '\0');
        }
        if (entries.length) await this.git.checked(['update-index','-z','--index-info'], { ...opts, input: entries.join('') });
        const tree = (await this.git.checked(['write-tree'], opts)).toString().trim();
        const oid = (await this.git.checked(['commit-tree', tree, '-m','交接检查点 ' + ordinal],opts)).toString().trim();
        if (!equivalent(files, await this.checkpointFiles(record))) fail('workspace.changed','生成检查点期间文件已变化。');
        await this.git.checked(['update-ref',ref,oid,'0'.repeat(oid.length)],opts);
        try { this.db.run('INSERT INTO handoff_checkpoints(task_id,ref,oid,manifest_json) VALUES(?,?,?,?)',taskId,ref,oid,JSON.stringify(files)); }
        catch (error) { await this.git.checked(['update-ref','-d',ref,oid],opts); throw error; }
        return ref;
      } finally {
        await rm(index,{force:true}); await rm(index + '.lock',{force:true});
      }
    });
  }

  private async registeredCheckpoint(record: WorkspaceRecord, ref: string) {
    const row = this.db.get<{oid:string; manifest_json:string}>('SELECT oid,manifest_json FROM handoff_checkpoints WHERE task_id=? AND ref=?',record.taskId,ref);
    if (!row) throw Errors.notFound('找不到这个任务的检查点');
    const oid = (await this.git.checked(['rev-parse','--verify',ref],this.options(record))).toString().trim();
    if (oid !== row.oid) throw Errors.invalidState('检查点引用已经变化');
    return {oid, files:JSON.parse(row.manifest_json) as WorkspaceFile[]};
  }

  /** 不传修订标识只生成确认清单；实际恢复前重新计算，确保按用户看到的版本操作。 */
  checkpointRestore(taskId: string, ref: string, confirmedRevision?: string) {
    return this.exclusive(taskId, async () => {
      const record = await this.checkedRecord(taskId);
      const snapshot = await this.registeredCheckpoint(record,ref);
      const inspect = () => this.checkpointFiles(record,snapshot.files);
      const current = await inspect();
      const changed = this.changedPaths(snapshot.files,current);
      const before = new Map(snapshot.files.map(file => [file.path,file]));
      const after = new Map(current.map(file => [file.path,file]));
      const skipped = changed.filter(name => environmentPath(name) || Math.max(before.get(name)?.size ?? 0, after.get(name)?.size ?? 0) > SNAPSHOT_FILE_LIMIT);
      const excluded = new Set(skipped);
      const files = changed.filter(name => !excluded.has(name));
      const revision = createHash('sha256').update(JSON.stringify([ref,snapshot.oid,changed.map(name => [name,after.get(name)?.hash ?? null])])).digest('hex');
      if (confirmedRevision !== undefined) {
        if (revision !== confirmedRevision) throw Errors.invalidState('工作副本已变化，请重新查看恢复清单');
        if (files.length) await this.transferFiles(record,record.path,current,files,async name => {
          const file = before.get(name);
          if (!file) return null;
          const data = await this.git.checked(['cat-file','blob',snapshot.oid + ':' + workspaceRelative(name)],{...this.options(record),maxOutput:file.size + 1});
          if (createHash('sha256').update(data).digest('hex') !== file.hash) fail('workspace.changed','检查点内容与清单不符。');
          return data;
        },async () => { this.invalidate(taskId); },[],inspect);
      }
      return {files,skipped,revision};
    });
  }

  async checkpointFile(taskId:string,checkpoint:string,name:string):Promise<string> {
    const relative=workspaceRelative(name), parts=relative.toLowerCase().split('/');
    if(parts.some(p=>['.git','.aic','.claude','.codex','.codebuddy','.workbuddy','.zcode','.gemini'].includes(p))) throw Errors.forbidden('历史查询只读取项目文件');
    if(!checkpoint.startsWith('refs/aic/checkpoints/'+taskId+'/') || !/^[1-9]\d*$/.test(checkpoint.slice(('refs/aic/checkpoints/'+taskId+'/').length))) throw Errors.forbidden('检查点不属于这个任务');
    return this.exclusive(taskId,async()=>{
      const record=await this.checkedRecord(taskId);
      const opts=this.options(record);
      const snapshot=await this.registeredCheckpoint(record,checkpoint);
      if(environmentPath(relative) && snapshot.files.some(file=>file.path===relative)) return '（环境文件内容已打码）';
      // 只查固化的树，普通文件才能读取，绝不打开当前磁盘路径或跟随仓库链接。
      const entry=await this.git.checked(['ls-tree','-lz',snapshot.oid,'--',':(literal)'+relative],opts);
      const match=/^(100644|100755) blob ([a-f0-9]{40,64}) +(\d+)\t([\s\S]+)\0$/.exec(entry.toString());
      if(!match || match[4]!==relative) throw Errors.notFound('检查点内没有这个普通文件');
      if(parts.some(p=>p==='.env'||p.startsWith('.env.'))) return '（环境文件内容已打码）';
      const size=Number(match[3]);
      if(size>SNAPSHOT_FILE_LIMIT) throw Errors.tooLarge('文件超过工作副本的快照上限');
      const data=await this.git.checked(['cat-file','blob',match[2]!],{...opts,maxOutput:size+1});
      if(data.includes(0))throw Errors.badRequest('历史查询只支持文本文件');
      return data.toString('utf8');
    });
  }

  handoffChanges(taskId: string) {
    return this.exclusive(taskId,async()=>{
      const record=await this.checkedRecord(taskId);
      const {result}=await this.changes(record,true);
      const commits:{id:string;title:string}[]=[];
      if (record.kind==='worktree' && record.baseRef) {
        const out=await this.git.checked(['log','-8','--format=%H%x00%s','--no-decorate',record.baseRef+'..HEAD'],this.options(record));
        for(const row of out.toString().trimEnd().split('\n').filter(Boolean)) {
          const split=row.indexOf('\0');
          commits.push({id:row.slice(0,split),title:row.slice(split+1)});
        }
      }
      return {files:result.files,commits};
    });
  }
  async tablePreview(taskId: string, name: string, secrets: SecretService, sessionSecrets: () => readonly string[]): Promise<WorkspaceTablePreview> {
    const relative = workspaceRelative(name);
    const unavailable = (reason: string) => ({ status: 'unavailable' as const, path: relative, reason });
    if (!/\.(csv|tsv)$/i.test(relative)) throw Errors.badRequest('配表预览只支持 CSV 和 TSV 文件。');
    if (protectedTablePath(relative)) {
      throw Errors.forbidden('受保护的文件不能预览为配表。');
    }
    const known = new Set(sessionSecrets());
    let names = relative;
    const checkName = async () => {
      const stored = await secrets.forRedaction(names);
      for (const key of sessionSecrets()) known.add(key);
      if (new HandoffRedactor([...stored, ...known]).text(names) !== names) {
        throw Errors.forbidden('文件名含有受保护的信息，不能预览。');
      }
    };
    await checkName();
    const result = await this.exclusive(taskId, async () => {
      const record = await this.checkedRecord(taskId);
      if (record.state !== 'ready') return unavailable('工作副本尚未准备好。');
      return this.comparisonObjects(record, async env => {
        const { result, tree } = await this.changes(record, false, env, record.kind === 'worktree');
        const file = result.files.find(f => f.path === relative);
        if (!file) return unavailable('该文件已不在任务累计改动中，请刷新改动列表。');
        if (file.oldPath) {
          if (protectedTablePath(file.oldPath)) throw Errors.forbidden('原文件受保护，不能预览为配表。');
          names = file.oldPath + '\n' + relative;
          await checkName();
        }
        if (file.status === 'D') return unavailable('文件已删除，当前副本没有可预览的配表。');
        if (file.tooLarge) return unavailable('文件超过 1 MiB，无法预览。');
        if (file.binary) return unavailable('二进制文件无法预览为配表。');
        const patch = await this.patchFor(record, file, tree, env);
        if (patch.patch === null) return unavailable('文本差异超过 1 MiB，无法预览。');
        // 只读生成补丁时的同一棵树，避免打开用户原项目或随后被替换的磁盘路径。
        const bytes = await this.tableBlob(record, tree, relative, env);
        if (!bytes) return unavailable('当前版本没有可预览的限额内普通文件。');
        for (const key of sessionSecrets()) known.add(key);
        return parseTablePreview(relative, bytes, secrets, [...known]);
      });
    });
    // 读取工作副本期间任务可能完成交接。任何返回（包括“文件已删除”）都携带文件名。
    const usedKeyCount = known.size;
    await checkName();
    if (result.status === 'ready' && known.size !== usedKeyCount) return unavailable('会话凭据已更新，请刷新配表预览。');
    return result;
  }

  private async tableBlob(record: WorkspaceRecord, tree: string, name: string, env: NodeJS.ProcessEnv): Promise<Buffer | null> {
    const opts = { ...this.options(record), env };
    const entry = await this.git.checked(['ls-tree', '-lz', tree, '--', ':(literal)' + name], opts);
    const match = /^(?:100644|100755) blob ([a-f0-9]{40,64}) +(\d+)\t([\s\S]+)\0$/.exec(entry.toString());
    if (!match || match[3] !== name || Number(match[2]) > FILE_DIFF_LIMIT) return null;
    return this.git.checked(['cat-file', 'blob', match[1]!], { ...opts, maxOutput: Number(match[2]) + 1 });
  }

  /** 两端都为 M 仍可能经历同名重建。只证明任务基线以来最近 256 个主线提交或影子快照。 */
  private async sameQuoteFile(record: WorkspaceRecord, base: string, name: string, env: NodeJS.ProcessEnv) {
    const options = { ...this.options(record), env };
    const ref = record.kind === 'copy' ? record.snapshotAfter : 'HEAD';
    if (!ref) return false;
    if (ref === base) return true;
    const history = await this.git.checked(['rev-list','--first-parent','--max-count=257',ref], options);
    const ancestors = history.toString().trim().split('\n');
    if (ancestors[0] === base) return true;
    if (!ancestors.includes(base)) return false;
    const changes = await this.git.checked(['log','--first-parent','-m','--no-renames','--no-ext-diff','--no-textconv',
      '--format=%H','--max-count=1','--diff-filter=ADT',base + '..' + ancestors[0],'--',':(literal)' + name], options);
    return changes.length === 0;
  }

  /** 新建或单条按需对照时才审查两侧完整普通文件。检查材料只在 Gateway 内短暂使用。 */
  commentSource(taskId: string, relative: string) {
    const name = workspaceRelative(relative);
    return this.exclusive(taskId, () => this.withReviewTree(taskId, async (record, files, tree, env) => {
      const file = files.find(f => f.path === name);
      if (!file) return null;
      const diff = await this.reviewPatch(record, file, tree, env);
      const unverified = { diff, inspectionText: null };
      if (diff.patch === null || !diff.patchHash || diff.file.path !== name || !record.baseRef ||
          file.status !== 'M' || file.oldPath || !quoteFile.test(name) || protectedTablePath(name) ||
          name.split('/').some(part => part.startsWith('.')) || sensitiveQuote.test(name)) return unverified;
      if (!await this.sameQuoteFile(record, record.baseRef, name, env)) return unverified;
      const material = [name];
      for (const ref of [record.baseRef, tree]) {
        const blob = await this.tableBlob(record, ref, name, env);
        if (!blob) return unverified;
        let text: string;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(blob); }
        catch { return unverified; }
        if (text.includes('\0') || sensitiveQuote.test(text) || hideWorkspacePaths(text) !== text) return unverified;
        material.push(text);
      }
      return { diff, inspectionText: material.join('\n') };
    }));
  }

  fileDiff(taskId: string, relative: string, liveCopy = false): Promise<WorkspaceFileDiff> {
    return this.fileDiffs(taskId, [relative], diff => diff, liveCopy).then(async files => {
      const diff = files.get(relative) ?? fail('workspace.file', '该文件不在任务改动列表中。');
      if (diff.file.path !== relative) throw Errors.forbidden('文件名含有受保护的信息，不能显示文本差异。');
      const reason = await this.reviewBlockedReason(taskId, diff);
      return reason ? { ...diff, reviewBlockedReason: reason } : diff;
    });
  }

  private async withReviewTree<T>(taskId: string, read: (record: WorkspaceRecord, files: WorkspaceChange[], tree: string, env: NodeJS.ProcessEnv) => Promise<T>, liveCopy = false) {
    const record = await this.checkedRecord(taskId);
    return this.comparisonObjects(record, async env => {
      const { result, tree } = await this.changes(record, liveCopy, env, liveCopy || record.kind === 'worktree');
      return read(record, result.files, tree, env);
    });
  }

  /** 同一批意见共享一棵比较树；临时 Git 对象在全部文件读完后释放。 */
  fileDiffs<T>(taskId: string, paths: readonly string[], select: (diff: WorkspaceFileDiff) => T, liveCopy = false): Promise<Map<string, T>> {
    const selected = new Set(paths.map(workspaceRelative));
    return this.exclusive(taskId, () => this.withReviewTree(taskId, async (record, files, tree, env) => {
      const patches = new Map<string, T>();
      for (const file of files) {
        if (selected.has(file.path)) patches.set(file.path, select(await this.reviewPatch(record, file, tree, env)));
      }
      return patches;
    }, liveCopy));
  }

  private async reviewBlockedReason(taskId: string, diff: WorkspaceFileDiff) {
    if (!diff.patchHash || diff.patch === null) return;
    const names = [diff.file.path, ...(diff.file.oldPath ? [diff.file.oldPath] : [])];
    const reason = '该文件含有受保护的信息，无法标记已阅。';
    if (names.some(protectedTablePath)) return reason;
    const policy = this.tablePrivacy;
    if (!policy) return;
    const text = names.join('\n') + '\n' + diff.patch;
    const redact = new HandoffRedactor([...await policy.secrets.forRedaction(text), ...policy.sessionSecrets(taskId)]);
    if (redact.text(text) !== text) return reason;
  }

  listFileReviews(taskId: string): Promise<WorkspaceFileReviews> {
    return this.exclusive(taskId, async () => {
      const rows = this.db.all<{ path_hash: string; patch_hash: string }>(
        'SELECT path_hash, patch_hash FROM workspace_file_reviews WHERE task_id=?', taskId);
      if (!rows.length) return { items: [] };
      const saved = new Map(rows.map(row => [row.path_hash, row.patch_hash]));
      const policy = this.tablePrivacy;
      const startingSecrets = new Set(policy?.sessionSecrets(taskId));
      const items = await this.withReviewTree(taskId, async (record, files, tree, env) => {
        const items: WorkspaceFileReviews['items'] = [];
        for (const file of files) {
          const previous = saved.get(reviewPathHash(file.path));
          const priorVersion = previous ?? (file.oldPath ? saved.get(reviewPathHash(file.oldPath)) : undefined);
          if (!priorVersion) continue;
          const diff = await this.reviewPatch(record, file, tree, env);
          if (diff.file.path !== file.path || !diff.patchHash || await this.reviewBlockedReason(taskId, diff)) continue;
          items.push({ path: file.path, patchHash: priorVersion, state: previous === diff.patchHash ? 'reviewed' : 'outdated' });
        }
        return items;
      });
      if (!items.length || !policy) return { items };
      // 较早核完的文件名仍在等待其他文件和 Git 清理。发布前再次核对本批对外字段。
      const keys = await policy.secrets.forRedaction(items.map(item => item.path).join('\n'));
      const current = policy.sessionSecrets(taskId);
      if (current.some(value => !startingSecrets.has(value))) throw Errors.conflict('审阅期间会话凭据已更新，请刷新已阅状态。');
      const redact = new HandoffRedactor([...keys, ...startingSecrets, ...current]);
      return { items: items.filter(item => redact.text(item.path) === item.path) };
    });
  }

  setFileReview(taskId: string, input: WorkspaceFileReviewBody): Promise<WorkspaceFileReviewResult> {
    const relative = workspaceRelative(input.path);
    return this.exclusive(taskId, () => this.withReviewTree(taskId, async (record, files, tree, env) => {
      const file = files.find(f => f.path === relative);
      if (!file) throw Errors.conflict('所选文件已不在当前改动中，请刷新改动列表。');
      const diff = await this.reviewPatch(record, file, tree, env);
      if (diff.file.path !== relative || await this.reviewBlockedReason(taskId, diff)) throw Errors.forbidden('受保护的文件无法标记已阅。');
      if (diff.patch === null || diff.patchHash !== input.patchHash) throw Errors.conflict('文件差异已变化或无法核对，请刷新后重新审阅。');
      const task = this.db.get<{ status: string }>('SELECT status FROM tasks WHERE id=?', taskId);
      if (!task || ['merged','discarded'].includes(task.status)) throw Errors.invalidState('任务已结束，无法更改已阅标记。');
      const pathHash = reviewPathHash(relative);
      if (input.reviewed) {
        this.db.run(`INSERT INTO workspace_file_reviews(task_id,path_hash,patch_hash) VALUES(?,?,?)
          ON CONFLICT(task_id,path_hash) DO UPDATE SET patch_hash=excluded.patch_hash`, taskId, pathHash, input.patchHash);
      } else {
        const saved = this.db.get<{ patch_hash: string }>('SELECT patch_hash FROM workspace_file_reviews WHERE task_id=? AND path_hash=?', taskId, pathHash);
        if (saved && saved.patch_hash !== input.patchHash) throw Errors.conflict('其他页面已标记另一个版本，请刷新后核对。');
        this.db.run('DELETE FROM workspace_file_reviews WHERE task_id=? AND path_hash=? AND patch_hash=?', taskId, pathHash, input.patchHash);
      }
      return { path: relative, patchHash: input.patchHash, state: input.reviewed ? 'reviewed' : 'unreviewed' };
    }));
  }

  private async reviewPatch(record: WorkspaceRecord, file: WorkspaceChange, tree: string, env: NodeJS.ProcessEnv): Promise<WorkspaceFileDiff> {
    let diff = await this.patchFor(record, file, tree, env);
    if (diff.patch !== null && (!diff.patch.startsWith('diff --git ') || diff.patch.includes('\ndiff --git '))) {
      diff = { file, patch: null, hiddenReason: '无法确认差异只包含所选文件，请刷新改动列表。' };
    }
    const before = file.oldPath ?? file.path;
    const isTable = (name: string) => /\.(csv|tsv)$/i.test(name);
    if (!(isTable(before) || isTable(file.path))) return diff;
    const hidden = { file, patch: null, hiddenReason: '无法确认整份配表差异均可公开，已隐藏文本差异。' };
    const policy = this.tablePrivacy;
    if (!policy) return hidden;
    const names = before + '\n' + file.path;
    const stored = await policy.secrets.forRedaction(names);
    const sessions = policy.sessionSecrets(record.taskId);
    const hideNames = (redact: HandoffRedactor) => ({ ...hidden, file: { ...file, path: redact.text(file.path),
      ...(file.oldPath ? { oldPath: redact.text(file.oldPath) } : {}) } });
    const redact = new HandoffRedactor([...stored, ...sessions]);
    if (redact.text(names) !== names) return hideNames(redact);
    if (diff.patch === null) return diff;
    if (protectedTablePath(before) || protectedTablePath(file.path) || !isTable(before) || !isTable(file.path)) return hidden;
    // 两侧内容来自生成补丁的同一对 Git 对象。删除行、未展示的列同样会出现在文本差异中。
    const sides = [
      ...(file.status === 'A' ? [] : [{ oid: record.baseRef!, name: before }]),
      ...(file.status === 'D' ? [] : [{ oid: tree, name: file.path }]),
    ];
    for (const side of sides) {
      const bytes = await this.tableBlob(record, side.oid, side.name, env);
      if (!bytes || !await canPublishTableText(side.name, bytes, policy.secrets, sessions)) return hidden;
    }
    // 异步读取期间会话可能轮换，仅发布按当前凭据核过的补丁。
    const current = policy.sessionSecrets(record.taskId);
    if (current.some(value => !sessions.includes(value))) return hideNames(new HandoffRedactor([...stored, ...sessions, ...current]));
    return diff;
  }

  private async patchFor(record: WorkspaceRecord, file: WorkspaceChange, tree: string, env: NodeJS.ProcessEnv): Promise<WorkspaceFileDiff> {
      if (file.binary || file.tooLarge) return { file, patch: null };
      try {
        const names = file.oldPath ? [file.oldPath, file.path] : [file.path];
        const pathspecs = names.flatMap(name => {
          const escaped = name.replace(/[[\]*?]/g, '\\$&');
          if (names.some(other => other.startsWith(name + '/'))) {
            // 改名端点可能互为祖孙，排除整目录会连另一个端点也排掉。转义首字符使 glob 精确匹配这一项。
            return [':(top,glob)' + (escaped.startsWith('\\') ? escaped : '\\' + escaped)];
          }
          // literal 仍会递归选择另一侧的同名目录，必须显式排除它的后代。
          return [':(top,literal)' + name, ':(top,exclude,glob)' + escaped + '/**'];
        });
        const patch = await this.git.checked(['diff','--no-color','--no-ext-diff','--no-textconv','--find-renames',record.baseRef!,tree,'--', ...pathspecs], {
          ...this.options(record), maxOutput: FILE_DIFF_LIMIT, env,
        });
        const text = patch.toString('utf8');
        return { file, patch: text, patchHash: createHash('sha256').update(text).digest('hex') };
      } catch (e) {
        if (e instanceof GitError && e.kind === 'output_limit') return { file: { ...file, tooLarge: true }, patch: null };
        throw e;
      }
  }

  restoreFile(taskId: string, relative: string): Promise<WorkspaceChanges> {
    workspaceRelative(relative);
    return this.exclusive(taskId, async () => {
      const record = await this.checkedRecord(taskId);
      if (record.state !== 'ready') return fail('workspace.state', '工作副本尚未准备好。');
      const { result } = await this.changes(record);
      const file = result.files.find(f => f.path === relative);
      if (!file) return fail('workspace.file', '该文件不在任务改动列表中。');
      if (record.largeFiles.some(f => f.path === relative || f.path === file.oldPath)) return fail('workspace.large', '此文件超过快照上限，不能还原。');
      const names = [...new Set([file.path, ...(file.oldPath ? [file.oldPath] : [])])];
      if (record.kind === 'worktree' && (await this.lfsFiles(record.path, names)).length) return fail('workspace.lfs', '此文件由 Git LFS 管理，工作台不能还原它的内容，请用你自己的 git 工具处理。');
      const before = await Promise.all(names.map(async name => {
        const target = await safePath(record.path, name, true);
        try {
          const stat = await lstat(target);
          if (!stat.isFile() || stat.size > SNAPSHOT_FILE_LIMIT) return fail('workspace.large', '此文件无法安全还原，请先备份后手动处理。');
          return { name, target, bytes: await readFile(target), mode: stat.mode };
        } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; return { name, target, bytes: null, mode: null }; }
      }));
      const basePath = file.oldPath ?? file.path;
      const bytes = file.status === 'A' ? null : await this.git.checked(['show', record.baseRef! + ':' + basePath], { ...this.options(record), maxOutput: SNAPSHOT_FILE_LIMIT });
      try {
        for (const item of before) {
          await safePath(record.path, item.name, true);
          if (item.name === basePath && bytes !== null) {
            await mkdir(path.dirname(item.target), { recursive: true });
            await safePath(record.path, item.name, true); await writeFile(item.target, bytes);
          } else await rm(item.target, { force: true });
        }
        if (record.kind === 'copy') await this.takeSnapshot(record, '还原单个文件');
      } catch (e) {
        for (const item of before) {
          await safePath(record.path, item.name, true);
          if (item.bytes === null) await rm(item.target, { force: true });
          else { await writeFile(item.target, item.bytes); if (process.platform !== 'win32') await chmod(item.target, item.mode!); }
        }
        throw e;
      } finally { this.invalidate(taskId); }
      return (await this.changes(record)).result;
    });
  }


  operation(taskId: string): WorkspaceOperationRecord | undefined {
    const row = this.db.get<{ record_json: string }>('SELECT record_json FROM workspace_operations WHERE task_id=?', taskId);
    return row ? WorkspaceOperationRecord.parse(JSON.parse(row.record_json)) : undefined;
  }
  private saveOperation(record: WorkspaceOperationRecord) {
    this.db.tx(() => {
      this.db.run('INSERT INTO workspace_operations(task_id,record_json) VALUES(?,?) ON CONFLICT(task_id) DO UPDATE SET record_json=excluded.record_json', record.taskId, JSON.stringify(record));
      this.syncFinishedTask(record);
    });
  }
  private syncFinishedTask(record: WorkspaceOperationRecord) {
    if (!['merged','applied','rolled_back','discarded'].includes(record.state)) return;
    const status = record.state === 'discarded' ? 'discarded' : 'merged';
    this.db.run('UPDATE tasks SET status=?,finished_at=?,updated_at=? WHERE id=? AND (status<>? OR finished_at IS NOT ?)',
      status, record.finishedAt, Date.now(), record.taskId, status, record.finishedAt);
  }
  private operationRecord(taskId: string, state: WorkspaceOperationRecord['state']): WorkspaceOperationRecord {
    return {taskId,state,beforeCommit:null,mergeCommit:null,rollbackCommit:null,strategy:null,conflictFiles:[],appliedFiles:[],changedFiles:[],skippedLargeFiles:[],finishedAt:Date.now(),removedAt:null};
  }
  private projectOperation<T>(taskId: string, action: (record: WorkspaceRecord) => Promise<T>): Promise<T> {
    return this.exclusive(taskId, async () => {
      const record=await this.checkedRecord(taskId), key=record.projectPath.toLowerCase();
      if (this.projectOperations.has(key)) return fail('workspace.busy','同项目正在执行合并或回滚，请稍后重试。');
      if (record.state !== 'ready') return fail('workspace.state','工作副本尚未准备好。');
      if(this.operation(taskId)?.state==='pending')return fail('workspace.recovery','上次项目操作尚未确认完成，请重启工作台核对操作记录；不要重复合并。');
      this.projectOperations.add(key);
      try { return await action(record); } finally { this.projectOperations.delete(key); this.invalidate(taskId); }
    });
  }
  /** 这些路径里由 Git LFS 管理的文件（ISSUE-0097）：工作台不下载 LFS 对象，代为检出只会写出指针文本。 */
  private async lfsFiles(cwd: string, files: string[]): Promise<string[]> {
    if (!files.length) return [];
    const out = (await this.git.checked(['check-attr','-z','--stdin','filter'], { cwd, input: files.join('\0') + '\0' })).toString().split('\0');
    const result: string[] = [];
    for (let i = 0; i + 2 < out.length; i += 3) if (out[i + 2] === 'lfs') result.push(out[i]!);
    return result;
  }
  /** 任务改了提交钩子所在目录时，不能在用户项目里运行它们（ISSUE-0098）。 */
  private async hookFiles(projectPath: string, files: string[]): Promise<string[]> {
    const configured = await this.git.run(['config','--get','core.hooksPath'], { cwd: projectPath });
    const dirs = ['.husky', '.githooks'];
    if (configured.code === 0) {
      const value = configured.stdout.toString().trim();
      const resolved = path.resolve(projectPath, value);
      if (value && isInside(projectPath, resolved)) dirs.push(path.relative(projectPath, resolved).split(path.sep).join('/'));
    }
    const fold = (s: string) => process.platform === 'win32' ? s.toLowerCase() : s;
    return files.filter(file => dirs.some(dir => fold(file) === fold(dir) || fold(file).startsWith(fold(dir) + '/')));
  }
  private async head(cwd: string) { return (await this.git.checked(['rev-parse','--verify','HEAD'],{cwd})).toString().trim(); }
  private async currentBranch(cwd: string) {
    const result=await this.git.run(['symbolic-ref','--quiet','--short','HEAD'],{cwd});
    if (result.code!==0 && result.code!==1) throw new GitError('failed','symbolic-ref',result.code);
    return result.code===0 ? result.stdout.toString().trim() : null;
  }
  private async dirtyFiles(cwd: string, untrackedAllowed: ReadonlySet<string> = new Set()) {
    const fields=(await this.git.checked(['status','--porcelain=v1','-z','--untracked-files=all'],{cwd})).toString().split('\0');
    const files: string[]=[];
    for(let i=0;i<fields.length && fields[i];i++) {
      const entry=fields[i]!;
      if(entry.startsWith('?? ')&&untrackedAllowed.has(process.platform==='win32'?entry.slice(3).toLowerCase():entry.slice(3)))continue;
      files.push(workspaceRelative(entry.slice(3)));
      if (/[RC]/.test(entry.slice(0,2))) files.push(workspaceRelative(fields[++i]!));
    }
    return [...new Set(files)];
  }
  private carriedSet(record: WorkspaceRecord): Set<string> {
    return new Set(record.kind==='worktree'?record.sourceFiles.map(f=>process.platform==='win32'?f.path.toLowerCase():f.path):[]);
  }
  private async originalReady(record: WorkspaceRecord): Promise<WorkspaceOperationResult | null> {
    const actual=await this.currentBranch(record.projectPath);
    if (!record.baseBranch || actual!==record.baseBranch) return {status:'wrong_branch',expected:record.baseBranch,actual};
    // 带入副本的本地文件在项目里是未跟踪文件，合并不会碰它们；只排除这些未跟踪项，任何已跟踪改动仍阻止（ISSUE-0099）。
    const files=(await this.dirtyFiles(record.projectPath,this.carriedSet(record)));
    return files.length ? {status:'dirty',files} : null;
  }

  private changedPaths(before: WorkspaceFile[], after: WorkspaceFile[]): string[] {
    const a=new Map(before.map(f=>[f.path,f.hash])), b=new Map(after.map(f=>[f.path,f.hash]));
    return [...new Set([...a.keys(),...b.keys()])].filter(name=>a.get(name)!==b.get(name)).sort();
  }
  private async guardedTransfer(root: string, files:WorkspaceTransferItem[], temporary: string, directories?:string[]) {
    const privateRoot=await this.root();
    const request=path.join(temporary,randomUUID()+'.json');
    const quote=(s:string)=>"'"+s.replaceAll("'","''")+"'";
    const host=fileURLToPath(new URL('./workspace-transfer.ps1',import.meta.url));
    const guard=fileURLToPath(new URL('./independent/file-guard.cs',import.meta.url));
    const bootstrap=`& ([scriptblock]::Create([IO.File]::ReadAllText(${quote(host)},[Text.Encoding]::UTF8))) ${quote(request)} ${quote(guard)}`;
    await writeFile(request,JSON.stringify({root,protectedRoot:privateRoot,managed:isInside(privateRoot,root),files,reclaim:!!directories,directories}),{flag:'wx',mode:0o600});
    const executor=new IndependentCommandExecutor(privateRoot);
    const result=await executor.run({program:path.join(process.env.SystemRoot??'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),args:['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand',Buffer.from(bootstrap,'utf16le').toString('base64')],timeoutMs:120000,maxOutputBytes:1024*1024},{cwd:directories ? temporary : root});
    if(result.reason!=='completed'||result.exitCode!==0)fail('workspace.recovery','文件操作被中断；已保留恢复材料，请先核对目录。');
    let reply;
    try {reply=WorkspaceTransferReply.parse(JSON.parse(result.stdout));}catch{fail('workspace.recovery','文件宿主未完整返回结果，已保留恢复材料。');}
    if(reply.files.some((name,i)=>name!==files[i]?.path))fail('workspace.recovery','文件宿主返回的清单不一致，已保留恢复材料。');
    if(!reply.ok)throw new WorkspaceError(reply.reason==='interrupted'?'workspace.recovery':'workspace.transfer','文件已变化、被占用或无法安全替换，操作已停止。',reply.files);
    if(reply.files.length!==files.length)fail('workspace.recovery','文件宿主返回的清单不完整，已保留恢复材料。');
  }
  /** 备份与候选内容先放在数据目录；校验整批后才写目标，异常时仅恢复本次已写入的文件。 */
  private async transferFiles(record: WorkspaceRecord, targetRoot: string, expected: WorkspaceFile[], names: string[], source: (name: string) => Promise<Buffer | string | null>, done: () => Promise<void>, legacyFiles: readonly string[] = [], inspect = () => enumerate(targetRoot,record.ignoreGlobs,true,legacyFiles)) {
    const privateRoot=await this.root(); const transfers=await safePath(privateRoot,'workspace-transfers',true);await mkdir(transfers,{recursive:true});
    const temporary=await mkdtemp(path.join(transfers,record.taskId+'-'));
    const saved=new Map<string,{backup:string|null; prepared:string|null; expected:string|null; result:string|null}>();
    const written: string[]=[]; const createdDirs: string[]=[]; let keep=false;
    const check=async(name:string,hash:string|null)=>{
      try { const info=await fileInfo(targetRoot,name); if(info.hash!==hash) fail('workspace.changed','目标文件已变化，停止操作。'); }
      catch(e) { if((e as NodeJS.ErrnoException).code==='ENOENT' && hash===null) return; throw e; }
    };
    try {
      if(!equivalent(expected,await inspect())) fail('workspace.changed','目标目录已偏离预检基线，未应用任何文件。');
      const hashes=new Map(expected.map(f=>[f.path,f.hash]));
      for(let i=0;i<names.length;i++) {
        const name=workspaceRelative(names[i]!); const previous=hashes.get(name)??null;
        const backup=previous===null?null:path.join(temporary,i+'.before');
        if(backup) { await copyFile(await safePath(targetRoot,name),backup,1); if((await fileInfo(temporary,path.basename(backup))).hash!==previous) fail('workspace.changed','备份期间目标文件发生变化。'); }
        const value=await source(name); const prepared=value===null?null:path.join(temporary,i+'.after');
        if(prepared) { if(typeof value==='string') await copyFile(value,prepared,1);else await writeFile(prepared,value!,{flag:'wx'}); }
        const result=prepared?(await fileInfo(temporary,path.basename(prepared))).hash:null;
        saved.set(name,{backup,prepared,expected:previous,result});
      }
      if(!equivalent(expected,await inspect())) fail('workspace.changed','准备期间目标目录发生变化，未应用任何文件。');
      for(const name of names) {
        const item=saved.get(name)!;await check(name,item.expected);
        await safePath(targetRoot,name,true);
        if(item.prepared) {
          const parts=name.split('/').slice(0,-1);let relative='';
          for(const part of parts){relative=relative?relative+'/'+part:part;const dir=await safePath(targetRoot,relative,true);try { await lstat(dir); }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;createdDirs.push(dir);}}
        }
      }
      await writeFile(path.join(temporary,'manifest.json'),JSON.stringify({targetRoot,files:[...saved].map(([name,item])=>({path:name,...item}))}),{flag:'wx',mode:0o600});
      try {await this.guardedTransfer(targetRoot,names.map(name=>{const item=saved.get(name)!;return {path:name,expectedHash:item.expected,source:item.prepared,sourceHash:item.result};}),temporary);written.push(...names);}
      catch(e){if(e instanceof WorkspaceError)written.push(...e.files);throw e;}
      await done();
    } catch(e) {
      if(e instanceof WorkspaceError && e.code==='workspace.recovery')keep=true;
      try {const undo:WorkspaceTransferItem[]=[];for(const name of [...written].reverse()){const item=saved.get(name)!;await check(name,item.result);undo.push({path:name,expectedHash:item.result,source:item.backup,sourceHash:item.expected});}if(undo.length)await this.guardedTransfer(targetRoot,undo,temporary);}catch {keep=true;}
      for(const dir of [...new Set(createdDirs)].reverse()) { try { await rmdir(dir); }catch { /* 非空目录保留，不递归清理用户新增文件。 */ } }
      if(keep) fail('workspace.recovery','操作未完整恢复；已保留本次恢复材料，请先核对原目录，不要再次应用。');
      throw e;
    } finally {
      if(!isInside(transfers,temporary)||path.dirname(temporary)!==transfers) fail('workspace.path','恢复目录登记不匹配。');
      if(!keep) await rm(temporary,{recursive:true,force:true});
    }
  }
  async applyCopy(taskId: string): Promise<WorkspaceOperationResult> {
    return this.projectOperation(taskId,async record=>{
      if(record.kind!=='copy') return fail('workspace.kind','此操作只用于非 git 独立副本。');
      if(['applied','merged','discarded','rolled_back'].includes(this.operation(taskId)?.state??''))return fail('workspace.finished','此任务已结束。');
      const original=await enumerate(record.projectPath,record.ignoreGlobs,true);
      const current=await this.currentFiles(record);
      if(!equivalent(record.snapshotFiles.filter(f=>!consolePath(f.path)),current))return fail('workspace.changed','副本在最新快照后发生变化，请先完成一轮任务更新快照再应用。');
      const names=this.changedPaths(record.sourceFiles,current).filter(name=>!consolePath(name));if(!names.length)return {status:'no_changes'};
      // 只有任务要写的文件在项目里也被改过才算冲突；用户对其他文件的改动不阻止应用，也不会被覆盖（ISSUE-0101）。
      const touched=new Set(names);
      const drift=this.changedPaths(record.sourceFiles,original).filter(name=>touched.has(name));if(drift.length)return {status:'source_changed',files:drift};
      for(const name of names) {
        const initial=record.sourceFiles.find(f=>f.path===name);if(!initial||initial.size>SNAPSHOT_FILE_LIMIT)continue;
        const bytes=await this.git.checked(['show',record.baseRef!+':'+name],{...this.options(record),maxOutput:SNAPSHOT_FILE_LIMIT});
        if(createHash('sha256').update(bytes).digest('hex')!==initial.hash)fail('workspace.snapshot','初始快照无法按原始字节回滚，已停止应用。请从新任务重新准备副本。');
      }
      const after=new Map(current.map(f=>[f.path,f]));
      const large=names.filter(name=>[...record.sourceFiles,...current].some(f=>f.path===name&&f.size>SNAPSHOT_FILE_LIMIT));
      await this.transferFiles(record,record.projectPath,original,names,async name=>{
        const file=after.get(name);if(!file)return null;
        const currentFile=await fileInfo(record.path,name);if(currentFile.hash!==file.hash)fail('workspace.changed','副本文件发生变化，停止应用。');
        return safePath(record.path,name);
      },async()=>{
        const applied=await enumerate(record.projectPath,record.ignoreGlobs,true);
        const want=new Map(current.map(f=>[f.path,f.hash])),got=new Map(applied.map(f=>[f.path,f.hash]));
        if(names.some(name=>want.get(name)!==got.get(name)))fail('workspace.changed','应用时目标或副本发生变化，正在恢复本次写入。');
        this.saveOperation({...this.operationRecord(taskId,'applied'),appliedFiles:applied,changedFiles:names,skippedLargeFiles:large});
      });
      return {status:'applied',files:names,skippedLargeFiles:large};
    });
  }
  async rollbackCopy(taskId: string): Promise<WorkspaceOperationResult> {
    return this.projectOperation(taskId,async record=>{
      if(record.kind!=='copy')return fail('workspace.kind','此操作只用于非 git 独立副本。');
      const operation=this.operation(taskId), applied=operation?.state==='applied';
      if(operation && ['discarded','rolled_back','merged'].includes(operation.state))return fail('workspace.finished','没有可以回滚的副本或应用。');
      const legacy = applied && this.db.get('SELECT 1 FROM workspace_operations WHERE task_id=? AND legacy_applied=1', taskId);
      const legacyFiles = legacy ? operation.changedFiles.filter(consolePath) : [];
      const root=applied?record.projectPath:record.path, current=await enumerate(root,record.ignoreGlobs,true,legacyFiles);
      // 撤销应用只处理当初应用的文件；用户之后对其他文件的改动保留，不算冲突（ISSUE-0101）。
      const appliedNames=applied?new Set(operation.changedFiles):null;
      if(applied) { const drift=this.changedPaths(operation.appliedFiles,current).filter(name=>appliedNames!.has(name));if(drift.length)return {status:'source_changed',files:drift}; }
      const names=this.changedPaths(record.sourceFiles,current).filter(name=>(!consolePath(name)||legacyFiles.includes(name))&&(!appliedNames||appliedNames.has(name)));
      const skipped=names.filter(name=>[...record.sourceFiles,...current].some(f=>f.path===name&&f.size>SNAPSHOT_FILE_LIMIT));
      const small=names.filter(name=>!skipped.includes(name));const originals=new Map(record.sourceFiles.map(f=>[f.path,f]));
      const previous=structuredClone(record);
      try {await this.transferFiles(record,root,current,small,async name=>{
        const initial=originals.get(name);if(!initial)return null;
        const bytes=await this.git.checked(['show',record.baseRef!+':'+name],{...this.options(record),maxOutput:SNAPSHOT_FILE_LIMIT});
        if(createHash('sha256').update(bytes).digest('hex')!==initial.hash)fail('workspace.snapshot','初始快照与原始文件字节不一致，停止回滚。');return bytes;
      },async()=>{
        if(!applied)await this.takeSnapshot(record,'回滚副本到任务开始前');
        this.saveOperation({...operation??this.operationRecord(taskId,'restored'),taskId,state:applied?'rolled_back':'restored',changedFiles:names,skippedLargeFiles:skipped,finishedAt:Date.now()});
      },legacyFiles);}catch(e){if(!applied){await this.git.checked(['update-ref','refs/heads/aic/snapshots',previous.snapshotAfter!],this.options(previous));this.save(previous);}throw e;}
      return {status:'rolled_back',skippedLargeFiles:skipped};
    });
  }

  async mergeGit(taskId: string, body: MergeWorkspaceBody): Promise<WorkspaceOperationResult> {
    return this.projectOperation(taskId, async record => {
      if (record.kind!=='worktree') return fail('workspace.kind','此操作只用于 git 工作副本。');
      if (['merged','applied','discarded','rolled_back'].includes(this.operation(taskId)?.state ?? '')) return fail('workspace.finished','此任务已结束。');
      if (!record.branch || await this.currentBranch(record.path)!==record.branch) return fail('workspace.branch','任务分支发生变化，不能合并。');
      const blocked=await this.originalReady(record); if(blocked) return blocked;
      const before=await this.head(record.projectPath), opts={cwd:record.path};
      // 即使最终树已删掉说明，中间提交也会随“保留提交记录”进入项目历史。
      const internalCommit = await this.git.checked(['rev-list','--full-history','-1',before+'..HEAD','--',consoleSpec],opts);
      // 保留提交记录会把 .aic 带进项目历史，只能请用户改用压缩合并；压缩合并只发布最终树，可先从任务分支移除 .aic。
      if (internalCommit.length && body.strategy!=='squash') {
        const files=(await this.git.checked(['log','--format=','--name-only','-z',before+'..HEAD','--',consoleSpec],opts)).toString().split('\0').map(s=>s.trim()).filter(Boolean).map(workspaceRelative);
        return {status:'manual_required',reason:'private_history',files:[...new Set(files)]};
      }
      if ((await this.dirtyFiles(record.path)).length) {
        await this.git.checked(['add','--all','--','.',excludeConsole],opts);
        // 只排除 add 无法移除其他进程先前放入暂存区的任务说明。
        await this.git.checked(['reset','-q','HEAD','--',consoleSpec],opts);
        // 从项目带入的本地文件只供副本运行使用，不能进入任务提交和用户仓库历史（ISSUE-0099）。
        const carried=record.sourceFiles.map(f=>workspaceRelative(f.path));
        if(carried.length)await this.git.checked(['reset','-q','--pathspec-from-file=-','--pathspec-file-nul'],{...opts,input:carried.join('\0')+'\0',env:{GIT_LITERAL_PATHSPECS:'1'}});
        const staged=await this.git.run(['diff','--cached','--quiet'],opts);
        if(staged.code===1) await this.git.checked(['commit','-m',body.message],opts);
        else if(staged.code!==0) throw new GitError('failed','diff',staged.code);
      }
      if (body.strategy==='squash' && (await this.git.checked(['diff','--name-only','-z',before,'HEAD','--',consoleSpec],opts)).length) {
        // 只改任务分支的暂存区：.aic 恢复到项目基准的样子，副本里的说明文件不动（仍被 .aic/.gitignore 忽略）。
        await this.git.checked(['reset','-q',before,'--',consoleSpec],opts);
        await this.git.checked(['commit','-m','移除工作台专用目录 .aic'],opts);
      }
      const merge=await this.git.run(['merge','--no-edit','-m','整合项目基准分支',before],opts);
      if(merge.code!==0) {
        const files=(await this.git.checked(['diff','--name-only','--diff-filter=U','-z'],opts)).toString().split('\0').filter(Boolean).map(workspaceRelative);
        const merging=await this.git.run(['rev-parse','--verify','MERGE_HEAD'],opts);
        if(merging.code===0) await this.git.checked(['merge','--abort'],opts);
        if(!files.length) throw new GitError('failed','merge',merge.code);
        this.saveOperation({...this.operationRecord(taskId,'conflict'),conflictFiles:files,beforeCommit:before});
        return {status:'conflict',files};
      }
      const second=await this.originalReady(record); if(second) return second;
      const current=await this.head(record.projectPath);
      if(current!==before) return {status:'new_commits',expected:before,actual:current};
      const taskHead=await this.head(record.path);
      const same=await this.git.run(['diff','--quiet',before,taskHead],opts);
      if(same.code===0) return {status:'no_changes'};
      if(same.code!==1) throw new GitError('failed','diff',same.code);
      const changed=(await this.git.checked(['diff','--name-only','-z',before,taskHead],opts)).toString().split('\0').filter(Boolean).map(workspaceRelative);
      if (changed.some(consolePath)) return fail('workspace.private_history','合并结果涉及工作台专用目录 .aic，已停止合并。');
      const lfs = await this.lfsFiles(record.path, changed); if (lfs.length) return { status: 'manual_required', reason: 'lfs', files: lfs };
      const hooks = await this.hookFiles(record.projectPath, changed); if (hooks.length) return { status: 'manual_required', reason: 'hooks', files: hooks };
      // 被忽略的本地文件也不能因新增受跟踪文件而被静默覆盖。
      const ignored=(await this.git.checked(['ls-files','--others','--ignored','--exclude-standard','-z'],{cwd:record.projectPath})).toString().split('\0').filter(Boolean);
      const collisions=ignored.filter(file=>changed.some(p=>samePath(p,file)||isInside(p,file)||isInside(file,p)));
      if(collisions.length) return {status:'dirty',files:collisions};
      const original={cwd:record.projectPath};
      // 压缩合并不保留任务提交父链。记录已交付分支头，回收时才能识别用户后来创建的提交。
      record.deliveredHead = taskHead;
      // Git 的文本过滤可能把不同的原始字节判为相同。无法取得有界凭据时仍允许交付，回收会保留副本。
      try { record.deliveredContent = await this.captureDelivery(record,taskHead); }
      catch { record.deliveredContent = null; }
      this.save(record);
      const pending={...this.operationRecord(taskId,'pending'),beforeCommit:before,strategy:body.strategy,changedFiles:changed,
        pending:{kind:'merge' as const,headBefore:before,expectedTree:(await this.git.checked(['rev-parse',taskHead+'^{tree}'],opts)).toString().trim()}};
      // 先登记意图；提交已产生而最终登记失败时，重启只核对提交并补记录，不重写项目。
      this.saveOperation(pending);
      try {
        if(body.strategy==='squash') {
          await this.git.checked(['merge','--squash','--no-commit','--no-overwrite-ignore',record.branch],original);
          await this.git.checked(['commit','-m',body.message],{...original,userCommit:true});
        } else await this.git.checked(['merge','--no-ff','--no-edit','--no-overwrite-ignore','-m',body.message,record.branch],{...original,userCommit:true});
      } catch(e) {
        const merging=await this.git.run(['rev-parse','--verify','MERGE_HEAD'],original);
        if(merging.code===0) await this.git.checked(['merge','--abort'],original);
        else if(await this.head(record.projectPath)===before) {
          // 原项目在操作前已确认干净；这里只撤回本次失败压缩合并写入的索引和文件。
          await this.git.checked(['reset','--merge',before],original);
        }
        if(await this.head(record.projectPath)===before && !(await this.dirtyFiles(record.projectPath,this.carriedSet(record))).length)this.db.run('DELETE FROM workspace_operations WHERE task_id=?',taskId);
        throw e;
      }
      const commit=await this.head(record.projectPath);
      this.saveOperation({...this.operationRecord(taskId,'merged'),beforeCommit:before,mergeCommit:commit,strategy:body.strategy,changedFiles:changed});
      return {status:'merged',commit};
    });
  }
  async rollbackGit(taskId: string): Promise<WorkspaceOperationResult> {
    return this.projectOperation(taskId, async record => {
      const operation=this.operation(taskId);
      if(record.kind!=='worktree'||operation?.state!=='merged'||!operation.mergeCommit) return fail('workspace.state','没有可撤销的合并。');
      const blocked=await this.originalReady(record); if(blocked) return blocked;
      const actual=await this.head(record.projectPath);
      if(actual!==operation.mergeCommit) return {status:'new_commits',expected:operation.mergeCommit,actual};
      const opts={cwd:record.projectPath};
      const lfs=await this.lfsFiles(record.projectPath,operation.changedFiles);if(lfs.length)return {status:'manual_required',reason:'lfs',files:lfs};
      this.saveOperation({...operation,state:'pending',pending:{kind:'rollback',headBefore:actual,expectedTree:(await this.git.checked(['rev-parse',operation.beforeCommit+'^{tree}'],opts)).toString().trim()}});
      try {
        await this.git.checked(['revert','--no-commit',...(operation.strategy==='merge'?['-m','1']:[]),operation.mergeCommit],opts);
        await this.git.checked(['commit','-m','撤销任务合并','-m',`撤销的合并提交：${operation.mergeCommit}`],{...opts,userCommit:true});
      }catch(e) {
        const state=await this.git.run(['rev-parse','--verify','REVERT_HEAD'],opts);
        if(state.code===0)await this.git.checked(['revert','--abort'],opts);
        else if(await this.head(record.projectPath)===actual)await this.git.checked(['reset','--merge',actual],opts);
        if(await this.head(record.projectPath)===actual&&!(await this.dirtyFiles(record.projectPath,this.carriedSet(record))).length)this.saveOperation(operation);throw e;
      }
      const commit=await this.head(record.projectPath);
      this.saveOperation({...operation,state:'rolled_back',rollbackCommit:commit,finishedAt:Date.now()});
      return {status:'rolled_back',skippedLargeFiles:[],commit};
    });
  }

  async recoverOperations() {
    // Gateway 从单实例锁内启动，清除上次进程异常退出时未释放的本轮对象。
    const root = await this.root();
    for (const entry of await readdir(root,{withFileTypes:true})) {
      if (!entry.isDirectory() || !/^turn-comparison-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
      try {
        const temporary = await safePath(root,entry.name);
        await rm(temporary,{recursive:true,force:true,maxRetries:3,retryDelay:50});
      } catch { console.warn('[workspace] 本轮比较的临时对象暂时无法清理，下次启动将重试。'); }
    }
    const unresolved:string[]=[];
    for (const {task_id} of this.db.all<{task_id:string}>("SELECT task_id FROM workspace_records WHERE json_extract(record_json,'$.reclaimMove') IS NOT NULL")) {
      try { await this.recoverReclaim(this.get(task_id)!); } catch { unresolved.push(task_id); }
    }
    for(const {task_id:id} of this.db.all<{task_id:string}>('SELECT task_id FROM workspace_operations')) {
      const operation=this.operation(id);
      if(!operation)continue;
      if(operation.state!=='pending'){this.syncFinishedTask(operation);continue;}
      if(!operation.pending){unresolved.push(id);continue;}
      try {
        const record=await this.checkedRecord(id),pending=operation.pending;
        if(record.kind!=='worktree'||await this.currentBranch(record.projectPath)!==record.baseBranch){unresolved.push(id);continue;}
        const head=await this.head(record.projectPath),opts={cwd:record.projectPath};
        if(head===pending.headBefore) {
          if((await this.dirtyFiles(record.projectPath,this.carriedSet(record))).length){unresolved.push(id);continue;}
          if(pending.kind==='merge')this.db.run('DELETE FROM workspace_operations WHERE task_id=?',id);
          else {const {pending:_pending,...rest}=operation;this.saveOperation({...rest,state:'merged'});}
        }else {
          const parent=(await this.git.checked(['rev-parse',head+'^'],opts)).toString().trim();
          const tree=(await this.git.checked(['rev-parse',head+'^{tree}'],opts)).toString().trim();
          if(parent!==pending.headBefore||tree!==pending.expectedTree){unresolved.push(id);continue;}
          const {pending:_pending,...rest}=operation;
          this.saveOperation({...rest,state:pending.kind==='merge'?'merged':'rolled_back',...(pending.kind==='merge'?{mergeCommit:head}:{rollbackCommit:head}),finishedAt:Date.now()});
        }
      }catch{unresolved.push(id);}
    }
    return unresolved;
  }
  async discard(taskId: string): Promise<WorkspaceOperationResult> {
    const operation=this.operation(taskId);
    if(operation && ['merged','applied','rolled_back','pending'].includes(operation.state))return fail('workspace.finished','已合并、应用或待核对的任务不能丢弃，请先核对操作记录。');
    if(!this.get(taskId))return fail('workspace.missing','没有可以丢弃的登记副本。');
    // 先持久化终态；清理中断时不再允许恢复 Agent，后续清理可以重试。
    this.saveOperation(operation?.state==='discarded'?operation:this.operationRecord(taskId,'discarded'));
    await this.remove(taskId);
    return {status:'discarded'};
  }
  retention(): WorkspaceRetention {
    const row=this.db.get<{value:string}>("SELECT value FROM meta WHERE key='workspace_retention'");
    return row?WorkspaceRetention.parse(JSON.parse(row.value)):{days:7};
  }
  setRetention(input: WorkspaceRetention) {
    const value=WorkspaceRetention.parse(input);
    this.db.run("INSERT INTO meta(key,value) VALUES('workspace_retention',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",JSON.stringify(value));return value;
  }
  async listReclaims(projectId: string): Promise<WorkspaceReclaimList> {
    const rows = this.db.all<WorkspaceReclaimList['items'][number]>(`SELECT t.id AS taskId, t.title,
      t.workspace_kind AS kind, CASE
      WHEN json_extract(w.record_json,'$.state') <> 'ready' OR json_extract(w.record_json,'$.reclaimMove') IS NOT NULL THEN 'unavailable'
      WHEN json_extract(o.record_json,'$.state') IN ('applied','merged','rolled_back','discarded') THEN 'finished'
      ELSE 'active' END AS state
      FROM tasks t JOIN workspace_records w ON t.id=w.task_id LEFT JOIN workspace_operations o ON t.id=o.task_id
      WHERE t.project_id=? AND t.workspace_kind IN ('copy','worktree') ORDER BY t.updated_at DESC, t.id`, projectId);
    const keys = await this.tablePrivacy?.secrets.forStableRedaction(rows.map(row => row.title).join('\n')) ?? [];
    return { items:rows.map(row => ({ ...row, title: hideWorkspacePaths(new HandoffRedactor([...keys, ...(this.tablePrivacy?.sessionSecrets(row.taskId) ?? [])]).text(row.title)) })) };
  }

  /** 同一工作副本按实际运行目录识别。一个仓库里的另一份独立工作树不占用目标目录。 */
  private async checkoutOccupied(record: WorkspaceRecord, active: (id: string) => boolean, parked?:string) {
    const projectReason='另一个已登记项目使用此目录或其中的子目录，请在项目列表核对。';
    const taskReason='同一份副本有任务、会话或审批占用，请先查看关联任务。';
    const within = (candidate:string) => [record.path,parked].some(root=>root && (samePath(root,candidate) || isInside(root,candidate)));
    for (const project of this.db.all<{path:string}>('SELECT path FROM projects')) {
      if (within(project.path)) return projectReason;
      try { if (within(await realpath(project.path))) return projectReason; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    const rows = this.db.all<{id:string; status:string; cwd:string|null; registered:string|null; dependent:number}>(`
      SELECT t.id,t.status,CASE WHEN t.workspace_kind IN ('worktree','copy') THEN t.workspace_path ELSE p.path END AS cwd,
      json_extract(w.record_json,'$.path') AS registered,
      (EXISTS(SELECT 1 FROM approvals a WHERE a.task_id=t.id AND a.status='pending') OR
       EXISTS(SELECT 1 FROM sessions s WHERE s.task_id=t.id AND s.status='active')) AS dependent
      FROM tasks t LEFT JOIN projects p ON p.id=t.project_id LEFT JOIN workspace_records w ON w.task_id=t.id`);
    if (!rows.some(row=>row.id===record.taskId)) return taskReason;
    for (const row of rows) {
      const live = active(row.id) || !!row.dependent || ['running','waiting','queued'].includes(row.status);
      if (row.id === record.taskId) {
        if (live || !['merged','discarded'].includes(row.status)) return taskReason;
        continue;
      }
      if (!live && ['merged','discarded'].includes(row.status)) continue;
      for (const cwd of new Set([row.cwd,row.registered].filter((p): p is string => !!p))) {
        if (within(cwd)) return taskReason;
        // 空闲任务的下一轮也可能沿目录联接使用这份副本。解析失败时保留，避免误判。
        const resolved = await realpath(cwd);
        if (within(resolved)) return taskReason;
      }
      if (live && !row.cwd && !row.registered) return taskReason;
    }
    return active(record.taskId) ? taskReason : null;
  }

  private async deliveredTree(record:WorkspaceRecord,head:string) {
    const listing = await this.git.checked(['ls-tree','-r','-z',head],this.options(record));
    return listing.toString().split('\0').filter(Boolean).map(line=>{
      const match = /^(?:100644|100755) blob [a-f0-9]+\t([\s\S]+)$/.exec(line);
      if (!match) return fail('workspace.recovery','副本包含无法安全核对的 Git 条目。');
      return workspaceRelative(match[1]!);
    });
  }

  /** 交付凭据只需要提交树声明的文件；后台仍可单独写入工作台说明。回收预览另核对完整副本。 */
  private async captureDelivery(record:WorkspaceRecord,head:string) {
    const names=await this.deliveredTree(record,head);
    if (names.length > RECLAIM_ENTRY_LIMIT) return null;
    const files=new Map<string,string>();
    let bytes=0;
    for (const name of names) {
      const absolute=await safePath(record.path,name), stat=await lstat(absolute);
      bytes+=stat.size;
      if (bytes > RECLAIM_BYTE_LIMIT) return null;
      files.set(name,(await hashFile(record.path,name,absolute,stat)).hash);
    }
    return reclaimContent(files,names);
  }

  private async inspectReclaim(taskId: string, active: (id:string) => boolean) {
    const blocked = (status: WorkspaceReclaimPreview['status'], reason: string, changedCount = 0) =>
      ({ taskId, status, reason, changedCount, revision:null, disk:null, record:null } as const);
    try {
      const operation = this.operation(taskId);
      if (operation?.removedAt != null) return blocked('unavailable','副本已回收，任务历史和操作记录仍可查看。');
      if (!operation || !['merged','applied','rolled_back','discarded'].includes(operation.state))
        return blocked('busy','这个任务还没有可回收的已交付副本。');
      const record = await this.checkedRecord(taskId);
      if (record.state !== 'ready' || record.reclaimMove || operation.state === 'discarded') return blocked('unavailable','上次操作未完成或缺少交付凭据，已保留副本。');
      const occupant=await this.checkoutOccupied(record,active);
      if (occupant) return blocked('busy',occupant);
      const expected = new Map<string,string|null>(), modified = new Set<string>();
      let tracked:string[] = [];
      if (record.kind === 'worktree') {
        if (!record.deliveredHead || !record.deliveredContent || !operation.mergeCommit)
          return blocked('unavailable','交付时未记录完整的分支与文件字节凭据，已保留副本。');
        const opts = this.options(record);
        if (await this.head(record.path) !== record.deliveredHead || await this.currentBranch(record.path) !== record.branch)
          return blocked('dirty','分支或提交在交付后发生变化，已保留副本。',1);
        const registered = (await this.git.checked(['worktree','list','--porcelain','-z'], {cwd:record.projectPath})).toString().split('\0\0').find(block =>
          block.split('\0').includes('branch refs/heads/' + record.branch));
        if (!registered || !samePath(path.resolve(registered.split('\0')[0]!.slice(9)),record.path) ||
            registered.split('\0').some(line => /^(?:locked|prunable)(?: |$)/.test(line))) return blocked('unavailable','Git 登记已锁定或无法核实副本身份。');
        tracked = await this.deliveredTree(record,record.deliveredHead);
        for (const name of tracked) expected.set(name,null);
        const index = path.join(await this.root(),'reclaim-index-' + randomUUID());
        try {
          const temporary = { ...opts, env:{ GIT_INDEX_FILE:index } };
          await this.git.checked(['read-tree',record.deliveredHead],temporary);
          // 新索引没有用户的 assume-unchanged/skip-worktree 标记或旧的 stat 缓存。
          for (const options of [temporary,opts]) {
            const args = options === temporary ? [] : ['--cached',record.deliveredHead];
            const changed = await this.git.checked(['diff','--name-only','--no-renames','-z',...args],options);
            for (const name of changed.toString().split('\0').filter(Boolean)) modified.add(name);
          }
        } finally { await rm(index,{force:true}); await rm(index+'.lock',{force:true}); }
        for (const file of record.sourceFiles) if (!expected.has(file.path)) expected.set(file.path,file.hash);
      } else {
        if (!record.gitDir || !record.snapshotAfter || !record.baseRef) return blocked('unavailable','缺少复制副本的交付凭据。');
        const shadowHead = (await this.git.checked(['rev-parse','--verify','refs/heads/aic/snapshots'],this.options(record))).toString().trim();
        if (shadowHead !== record.snapshotAfter) return blocked('unavailable','影子快照身份发生变化。');
        for (const file of record.sourceFiles) expected.set(file.path,file.hash);
        const delivered = new Map(operation.appliedFiles.map(file=>[file.path,file.hash]));
        for (const name of operation.changedFiles) {
          const hash = delivered.get(name);
          if (hash) expected.set(name,hash); else expected.delete(name);
        }
      }
      for (const receipt of this.db.all<{path:string; hash:string}>('SELECT path,hash FROM workspace_artifacts WHERE task_id=?',taskId))
        if (!expected.has(receipt.path)) expected.set(receipt.path,receipt.hash);
      const disk = await reclaimInventory(record.path, record.kind==='worktree', fileInfo);
      const count = countReclaimChanges(disk,expected,modified);
      if (count) return blocked('dirty','发现交付清单以外的改动，已保留副本。',count);
      if (record.deliveredContent && record.deliveredContent !== reclaimContent(disk.files,tracked))
        return blocked('dirty','文件的实际字节与交付时不同，已保留副本。',1);
      const latestOccupant=await this.checkoutOccupied(record,active);
      if (latestOccupant) return blocked('busy',latestOccupant);
      const version = createHash('sha256').update(JSON.stringify([taskId,record.createdAt,record.path,record.deliveredHead,
        record.snapshotAfter,operation.state,operation.finishedAt,operation.mergeCommit,disk.digest])).digest('hex');
      return { taskId,status:'ready' as const,reason:'可回收。任务与操作记录保留，回收后无法再用此副本撤销合并或应用。',
        changedCount:0,revision:version,disk:disk.digest,record };
    } catch { return blocked('unavailable','无法完整核对登记、文件或占用状态，已保留副本。'); }
  }

  async previewReclaim(taskId: string, device: string, active: (id:string) => boolean): Promise<WorkspaceReclaimPreview> {
    // 与确认、到期回收保持同一锁序，等工件的新文件及其数据库收据一起可见。
    const { disk: _disk, record: _record, ...result } = await this.exclusive('artifacts:'+taskId,
      ()=>this.exclusive(taskId,()=>this.inspectReclaim(taskId,active)));
    if (!result.revision) return result;
    const at = Date.now(), revision = randomUUID();
    for (const [key,item] of this.reclaimTickets) if (item.expires <= at) this.reclaimTickets.delete(key);
    if (this.reclaimTickets.size >= 1024) this.reclaimTickets.delete(this.reclaimTickets.keys().next().value!);
    this.reclaimTickets.set(revision, {task:taskId,device,digest:result.revision,expires:at + 5 * 60_000});
    return { ...result,revision };
  }

  reclaimTicket(taskId:string, device:string, revision:string) {
    if (this.operation(taskId)?.removedAt != null) throw Errors.conflict('副本已回收，任务历史和操作记录仍可查看。');
    const ticket = this.reclaimTickets.get(revision);
    if (!ticket || ticket.task !== taskId || ticket.device !== device || ticket.expires <= Date.now())
      throw Errors.conflict('回收预览已失效，请在此设备上重新预览。');
    return ticket;
  }

  private async reclaimLocations(record: WorkspaceRecord) {
    const move = record.reclaimMove;
    if (!move || !samePath(record.path,await this.location(record)) ||
        !samePath(record.projectPath,await realpath(record.projectPath))) return fail('workspace.path','副本回收登记无法核实。');
    const parked = await this.location({projectId:record.projectId,taskId:'reclaim_'+move.nonce});
    const present = async (location:string) => {
      try { await lstat(location); return true; }
      catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
    };
    return {parked,atOriginal:await present(record.path),atPark:await present(parked)};
  }

  private async moveReclaim(record:WorkspaceRecord, from:string, to:string) {
    if (record.kind === 'worktree') await this.git.checked(['worktree','move',from,to],{cwd:record.projectPath});
    else await rename(from,to);
  }

  private async finishReclaim(record:WorkspaceRecord) {
    const {parked,atOriginal,atPark} = await this.reclaimLocations(record);
    if (atOriginal || atPark || record.reclaimMove?.phase !== 'verified') return fail('workspace.changed','副本目录发生变化，保留登记。');
    if (record.kind === 'worktree') {
      const ref = 'refs/heads/'+record.branch, opts = {cwd:record.projectPath};
      if (!record.deliveredHead || !record.branch?.startsWith('aic/'+record.taskId)) return fail('workspace.branch','缺少分支交付凭据。');
      const blocks = (await this.git.checked(['worktree','list','--porcelain','-z'],opts)).toString().split('\0\0');
      const registration = blocks.find(block=>block.split('\0').includes('branch '+ref));
      if (registration) {
        if (!samePath(path.resolve(registration.split('\0')[0]!.slice(9)),parked) ||
            !registration.split('\0').includes('HEAD '+record.deliveredHead)) return fail('workspace.changed','分支登记发生变化。');
        await this.git.checked(['worktree','remove',parked],opts);
      }
      const tip = await this.git.run(['rev-parse','--verify','--quiet',ref],opts);
      if (tip.code === 0) await this.git.checked(['update-ref','-d',ref,record.deliveredHead],opts);
      else if (tip.code !== 1) throw new GitError('failed','rev-parse',tip.code);
      for (const checkpoint of this.db.all<{ref:string;oid:string}>('SELECT ref,oid FROM handoff_checkpoints WHERE task_id=?',record.taskId)) {
        await this.git.checked(['update-ref','-d',checkpoint.ref,checkpoint.oid],opts);
        this.db.run('DELETE FROM handoff_checkpoints WHERE task_id=? AND ref=?',record.taskId,checkpoint.ref);
      }
    } else {
      const shadow = await this.location(record,'shadow');
      if (!record.gitDir || !samePath(shadow,record.gitDir)) return fail('workspace.path','影子仓库登记无法核实。');
      await rm(shadow,{recursive:true,force:true});
    }
    this.finishRemoval(record.taskId);
  }

  private async recoverReclaim(record:WorkspaceRecord) {
    const {parked,atOriginal,atPark} = await this.reclaimLocations(record);
    if (!atPark && !atOriginal) return this.finishReclaim(record);
    if (atPark && atOriginal) return fail('workspace.changed','原位置已有新目录，保留两份副本。');
    if (atPark) {
      if (record.reclaimMove?.phase === 'verified') {
        const disk=await reclaimInventory(parked,record.kind==='worktree',fileInfo);
        let pointer=false;
        if (record.kind==='worktree') {
          try { await lstat(await safePath(parked,'.git')); pointer=true; }
          catch(e) { if ((e as NodeJS.ErrnoException).code!=='ENOENT') throw e; }
        }
        const known = new Set(record.reclaimMove.directories ?? []);
        if (!pointer && !disk.files.size && [...disk.dirs].every(dir=>known.has(dir))) {
          await this.clearParked(parked,disk);
          return this.finishReclaim(record);
        }
        // 若最后一刻有新文件而 .git 指针已随核实文件关闭，用双向登记归还剩余内容。
        if (record.kind==='worktree' && !pointer) {
          const backlink=(await readFile(path.join(record.worktreeGitDir!,'gitdir'),'utf8')).trim();
          if (!samePath(path.resolve(backlink),path.join(parked,'.git'))) return fail('workspace.registration','无法核实待恢复工作树的登记。');
          await writeFile(path.join(parked,'.git'),'gitdir: '+record.worktreeGitDir+'\n',{flag:'wx'});
        }
      }
      await this.moveReclaim(record,parked,record.path);
    } else if (record.reclaimMove?.phase === 'verified') return fail('workspace.changed','回收中的副本位置发生变化。');
    delete record.reclaimMove;
    this.save(record);
  }

  private async clearParked(parked:string,disk:Awaited<ReturnType<typeof reclaimInventory>>) {
    const transfers=await safePath(await this.root(),'workspace-transfers',true);
    await mkdir(transfers,{recursive:true});
    const temporary=await mkdtemp(path.join(transfers,'reclaim-'));
    try {
      const files=[...disk.files].map(([name,hash])=>({path:name,expectedHash:hash,source:null,sourceHash:null}));
      await this.guardedTransfer(parked,files,temporary,[...disk.dirs]);
    } finally { await rm(temporary,{recursive:true,force:true}); }
  }

  private async reclaimVerified(record:WorkspaceRecord,digest:string,active:(id:string)=>boolean) {
    if (process.platform !== 'win32') return fail('workspace.platform','当前系统缺少安全回收所需的文件保护。');
    record.reclaimMove = {nonce:randomUUID(),digest,phase:'moving'};
    this.save(record);
    try {
      const {parked,atOriginal,atPark} = await this.reclaimLocations(record);
      if (!atOriginal || atPark || await this.checkoutOccupied(record,active)) return fail('workspace.busy','副本位置变化或有任务占用。');
      await this.moveReclaim(record,record.path,parked);
      const disk = await reclaimInventory(parked,record.kind==='worktree',fileInfo);
      if (disk.digest !== digest || await this.checkoutOccupied(record,active,parked)) return fail('workspace.changed','副本内容或占用状态发生变化。');
      if (record.kind === 'worktree') {
        const pointer = (await readFile(await safePath(parked,'.git'),'utf8')).trim();
        const backlink = (await readFile(path.join(record.worktreeGitDir!,'gitdir'),'utf8')).trim();
        if (!pointer.startsWith('gitdir: ') || !samePath(path.resolve(parked,pointer.slice(8)),record.worktreeGitDir!) ||
            !samePath(path.resolve(backlink),path.join(parked,'.git')) || await this.head(parked) !== record.deliveredHead ||
            await this.currentBranch(parked) !== record.branch) return fail('workspace.registration','回收中的 Git 登记发生变化。');
        await this.git.checked(['diff','--cached','--quiet',record.deliveredHead!],{cwd:parked});
        disk.files.set('.git',(await fileInfo(parked,'.git')).hash);
      }
      record.reclaimMove.phase='verified';
      record.reclaimMove.directories=[...disk.dirs];
      this.save(record);
      // 宿主先锁定全部已核实的文件并重算字节哈希，只回收已核实且最终仍为空的目录。
      await this.clearParked(parked,disk);
      await this.finishReclaim(record);
    } catch (error) {
      try { await this.recoverReclaim(record); } catch { /* 保留迁移登记与未核实内容，重启时继续核对。 */ }
      if (this.operation(record.taskId)?.removedAt == null) throw error;
    }
  }

  async confirmReclaim(taskId:string, device:string, revision:string, active:(id:string)=>boolean) {
    return this.exclusive('artifacts:'+taskId,()=>this.exclusive(taskId,async()=>{
      const ticket = this.reclaimTicket(taskId,device,revision);
      this.reclaimTickets.delete(revision);
      const state = await this.inspectReclaim(taskId,active);
      if (state.revision !== ticket.digest || !state.record || !state.disk) throw Errors.conflict(state.record ? '副本已变化，请重新预览。' : state.reason);
      try { await this.reclaimVerified(state.record,state.disk,active); }
      catch { throw Errors.conflict('副本发生变化、被占用或回收未完成。请刷新清单重新核对。'); }
      return { taskId,reclaimed:true as const };
    }));
  }

  async cleanup(beforeRemove: (id: string) => Promise<boolean> = async()=>true, at=Date.now(), active:(id:string)=>boolean=()=>false) {
    const cutoff=at-this.retention().days*86400000;
    const rows=this.db.all<{task_id:string}>('SELECT task_id FROM workspace_records');
    const removed:string[]=[],failed:string[]=[];
    for(const row of rows) {
      const operation=this.operation(row.task_id);
      if(!operation || operation.removedAt!==null || !['merged','applied','discarded','rolled_back'].includes(operation.state)||operation.finishedAt>cutoff)continue;
      try {
        if (!await beforeRemove(row.task_id)) continue;
        await this.exclusive('artifacts:'+row.task_id,()=>this.exclusive(row.task_id,async()=>{
          const state=await this.inspectReclaim(row.task_id,active);
          if (!state.record || !state.disk) { if (state.status === 'unavailable') failed.push(row.task_id); return; }
          await this.reclaimVerified(state.record,state.disk,active);
          removed.push(row.task_id);
        }));
      } catch { failed.push(row.task_id); }
    }
    return {removed,failed};
  }
  async open(taskId:string) {
    const directory=await this.runtimePath(taskId);
    if(process.platform!=='win32')return fail('workspace.platform','当前资源管理器入口仅支持 Windows。');
    await new Promise<void>((resolve,reject)=>{
      const child=spawn(path.join(process.env.SystemRoot??'C:\\Windows','explorer.exe'),[directory],{shell:false,windowsHide:false,stdio:'ignore'});
      child.once('error',()=>reject(new WorkspaceError('workspace.open','资源管理器未能打开。')));
      child.once('spawn',()=>{child.unref();resolve();});
    });
  }

  removeWorktree(taskId: string): Promise<void> { return this.remove(taskId); }
  remove(taskId: string): Promise<void> {
    return this.exclusive('artifacts:'+taskId, () => this.exclusive(taskId, async () => {
      const pending = this.get(taskId);
      if (pending?.reclaimMove) return fail('workspace.recovery','副本回收尚未核对完成，请重启工作台重试。');
      if(pending?.state==='removing') {
        const expected=await this.location(pending);
        if(!samePath(expected,pending.path))fail('workspace.path','清理登记不匹配。');
        let missing=false;try{await lstat(expected);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;missing=true;}
        if(missing) {
          if(pending.kind==='worktree') {
            if(!pending.branch?.startsWith(`aic/${taskId}`)||!pending.removalRef)fail('workspace.registration','缺少分支清理登记。');
            const ref=`refs/heads/${pending.branch}`,current=await this.git.run(['rev-parse','--verify',ref],{cwd:pending.projectPath});
            const registrations=(await this.git.checked(['worktree','list','--porcelain','-z'],{cwd:pending.projectPath})).toString();
            if(registrations.split('\0').includes(`branch ${ref}`))fail('workspace.registration','分支已被其他工作副本使用，已停止清理。');
            if(current.code===0)await this.git.checked(['update-ref','-d',ref,pending.removalRef],{cwd:pending.projectPath});
            else if(current.code!==128)throw new GitError('failed','rev-parse',current.code);
          }else if(pending.gitDir){const shadow=await this.location(pending,'shadow');if(!samePath(shadow,pending.gitDir))fail('workspace.path','影子仓库清理登记不匹配。');await rm(shadow,{recursive:true,force:true});}
          this.finishRemoval(taskId);return;
        }
      }
      // git add 尚未成功的准备记录可能没有目录；只移除自己的失败登记，不猜测分支归属。
      if (pending?.state === 'failed' && !pending.worktreeGitDir) {
        const expected = await this.location(pending);
        if (!samePath(expected, pending.path)) fail('workspace.path', '工作副本登记路径不匹配。');
        try { await lstat(expected); }
        catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
          this.db.run('DELETE FROM workspace_records WHERE task_id=?',taskId); return;
        }
      }
      // 原项目或副本目录已被用户在资源管理器中删除/移走时，仍允许安全清理受管副本与登记记录（避免任务/项目卡死无法删除）
      if (pending) {
        const expected = await this.location(pending);
        if (!samePath(expected, pending.path)) fail('workspace.path', '工作副本登记路径不匹配。');
        const exists = async (p: string) => { try { await lstat(p); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; } };
        const [copyExists, projectExists] = await Promise.all([exists(expected), exists(pending.projectPath)]);
        if (!copyExists || !projectExists) {
          if (copyExists) await rm(expected, { recursive: true, force: true });
          if (pending.gitDir) {
            const shadow = await this.location(pending, 'shadow');
            if (samePath(shadow, pending.gitDir)) await rm(shadow, { recursive: true, force: true });
          }
          if (pending.kind === 'worktree' && projectExists && pending.branch?.startsWith(`aic/${taskId}`)) {
            const opts={cwd:pending.projectPath},ref='refs/heads/'+pending.branch;
            const list=(await this.git.checked(['worktree','list','--porcelain','-z'],opts)).toString();
            const block=list.split('\0\0').find(item=>samePath(path.resolve(item.split('\0')[0]!.slice(9)),expected));
            if (block) {
              const fields=block.split('\0'),head=fields.find(line=>line.startsWith('HEAD '))?.slice(5);
              if (!head || !fields.includes('branch '+ref)) return fail('workspace.registration','工作树登记发生变化，保留分支。');
              await this.git.checked(['worktree','remove',expected],opts);
              await this.git.checked(['update-ref','-d',ref,head],opts);
            }
          }
          this.finishRemoval(taskId);
          return;
        }
      }
      const record = await this.checkedRecord(taskId);
      if (record.kind === 'worktree') {
        if (!record.branch?.startsWith(`aic/${record.taskId}`)) fail('workspace.branch', '拒绝删除非本任务分支。');
        const list = (await this.git.checked(['worktree','list','--porcelain','-z'], { cwd: record.projectPath })).toString();
        const block = list.split('\0\0').find(x => x.startsWith(`worktree ${record.path.split(path.sep).join('/')}\0`) || x.startsWith(`worktree ${record.path}\0`));
        if (!block?.split('\0').includes(`branch refs/heads/${record.branch}`)) fail('workspace.registration', 'git 工作副本登记不匹配，已停止删除。');
        record.removalRef=(await this.git.checked(['rev-parse','--verify',`refs/heads/${record.branch}`],{cwd:record.projectPath})).toString().trim();
        for (const item of this.db.all<{ref:string;oid:string}>('SELECT ref,oid FROM handoff_checkpoints WHERE task_id=?',taskId)) {
          await this.git.checked(['update-ref','-d',item.ref,item.oid],this.options(record));
          this.db.run('DELETE FROM handoff_checkpoints WHERE task_id=? AND ref=?',taskId,item.ref);
        }
        record.state = 'removing'; this.save(record);
        await this.git.checked(['worktree','remove','--force',record.path], { cwd: record.projectPath });
        await this.git.checked(['update-ref','-d',`refs/heads/${record.branch}`,record.removalRef], { cwd: record.projectPath });
      } else {
        record.state = 'removing'; this.save(record);
        // checkedRecord 已验证绝对路径与数据目录登记一致，再次拒绝目录联接。
        await this.location(record); await rm(record.path, { recursive: true });
        if (record.gitDir) { await this.location(record, 'shadow'); await rm(record.gitDir, { recursive: true, force: true }); }
      }
      this.finishRemoval(taskId);
    }));
  }
  private finishRemoval(taskId:string) {
    this.db.tx(()=>{
      this.db.run('DELETE FROM workspace_records WHERE task_id=?',taskId);this.hashCaches.delete(taskId);
      this.db.run('UPDATE tasks SET workspace_path=NULL WHERE id=?',taskId);
      const operation=this.operation(taskId);if(operation)this.saveOperation({...operation,removedAt:Date.now()});
    });this.invalidate(taskId);
  }
}
