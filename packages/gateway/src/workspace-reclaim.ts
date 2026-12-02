import { createHash } from 'node:crypto';
import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceFile } from '@aic/protocol';

export const RECLAIM_ENTRY_LIMIT = 20_000;
export const RECLAIM_BYTE_LIMIT = 512 * 1024 * 1024;

/** 回收核对必须包含忽略文件、隐藏文件、空目录，不能复用制作差异时的排除规则。 */
export async function reclaimInventory(root: string, worktree: boolean, readFile: (root: string, name: string) => Promise<WorkspaceFile>) {
  const files = new Map<string, string>(), dirs = new Set<string>();
  let bytes = 0;
  async function visit(directory: string) {
    const here = path.join(root, directory), stat = await lstat(here);
    if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(here, await realpath(here)) !== '') throw Error('副本目录身份无法核对');
    for (const entry of await readdir(here, { withFileTypes: true })) {
      const name = directory ? directory + '/' + entry.name : entry.name;
      if (worktree && name === '.git' && entry.isFile()) continue;
      if (entry.name.toLowerCase() === '.git' || entry.isSymbolicLink()) throw Error('副本中有独立仓库或链接');
      if (files.size + dirs.size >= RECLAIM_ENTRY_LIMIT) throw Error('副本文件清单超过本次回收核对上限');
      if (entry.isDirectory()) {
        dirs.add(name);
        await visit(name);
      } else {
        const file = await lstat(path.join(root, name));
        bytes += file.size;
        if (!file.isFile() || file.nlink !== 1 || bytes > RECLAIM_BYTE_LIMIT) throw Error('副本文件无法在本次限额内核对');
        files.set(name, (await readFile(root, name)).hash);
      }
    }
  }
  await visit('');
  const hash = createHash('sha256');
  for (const name of [...dirs].sort()) hash.update(JSON.stringify(['dir', name]));
  for (const name of [...files.keys()].sort()) hash.update(JSON.stringify(['file', name, files.get(name)]));
  return { files, dirs, digest: hash.digest('hex') };
}

export function reclaimContent(files:Map<string,string>, names:readonly string[]) {
  const content = createHash('sha256');
  for (const name of [...names].sort()) {
    const digest = files.get(name);
    if (!digest) throw Error('缺少已交付文件的字节凭据');
    content.update(JSON.stringify([name,digest]));
  }
  return content.digest('hex');
}

export function countReclaimChanges(actual: Awaited<ReturnType<typeof reclaimInventory>>, expected: Map<string, string | null>, modified: Set<string>) {
  const directories = new Set<string>();
  for (const [name, hash] of expected) {
    if (!actual.files.has(name) || (hash !== null && hash !== actual.files.get(name))) modified.add(name);
    for (let dir = path.posix.dirname(name); dir !== '.'; dir = path.posix.dirname(dir)) directories.add(dir);
  }
  for (const name of actual.files.keys()) if (!expected.has(name)) modified.add(name);
  for (const name of actual.dirs) if (!directories.has(name)) modified.add(name);
  return modified.size;
}
