import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, symlink, link, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanAutomationFiles, countAutomationFileChanges, listAutomationFolders } from '../src/automation-watch';

let root: string;
let project: string;
const trigger = { kind: 'files' as const, folder: '.', extensions: ['csv'], debounceSeconds: 1 };
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'aic-auto-scope-'));
  project = path.join(root, '项目');
  await mkdir(project);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('自动化目录与元数据边界', () => {
  it('选择器给出相对路径、返回上一级，普通配表覆盖改名和删除', async () => {
    const dir = path.join(project, '数值');
    await mkdir(dir);
    await mkdir(path.join(dir, '角色'));
    expect(await listAutomationFolders(project)).toEqual({ folder: '.', parent: null, items: [{ name: '数值', folder: '数值' }], truncated: false });
    expect(await listAutomationFolders(project, '数值')).toEqual({ folder: '数值', parent: '.', items: [{ name: '角色', folder: '数值/角色' }], truncated: false });
    const blank = await scanAutomationFiles(project, trigger);
    await writeFile(path.join(dir, '技能.csv'), '伤害,10');
    await writeFile(path.join(dir, '说明.md'), '策划');
    const one = await scanAutomationFiles(project, trigger);
    expect(one).not.toMatch(/数值|技能|伤害|策划/);
    expect(countAutomationFileChanges(blank, one)).toBe(1);
    await writeFile(path.join(dir, '技能.csv'), '伤害,11,新');
    await writeFile(path.join(dir, '掉落.csv'), '数量,1');
    const two = await scanAutomationFiles(project, trigger);
    expect(countAutomationFileChanges(one, two)).toBe(2);
    await rm(path.join(dir, '技能.csv'));
    expect(countAutomationFileChanges(two, await scanAutomationFiles(project, trigger))).toBe(1);
  });

  it('拒绝穿越、NTFS 数据流、配置和凭据，跳过联接、硬链接和额外目录', async () => {
    await mkdir(path.join(project, '.git'));
    await mkdir(path.join(project, '.aic-data'));
    await mkdir(path.join(project, 'credentials'));
    await mkdir(path.join(project, 'node_modules'));
    const external = path.join(root, '另一个项目');
    await mkdir(external);
    const outside = path.join(external, '外部.csv');
    await writeFile(outside, '模拟素材');
    await symlink(external, path.join(project, '联接'), process.platform === 'win32' ? 'junction' : 'dir');
    await link(outside, path.join(project, '硬链.csv'));
    await writeFile(path.join(project, '.git', 'ref.csv'), '模拟元数据');
    await writeFile(path.join(project, 'access-token.csv'), '模拟凭据');
    expect((await listAutomationFolders(project)).items).toEqual([]);
    expect(await scanAutomationFiles(project, trigger)).toBe('[]');
    for (const folder of ['../另一个项目', '联接', '.git', '.aic-data', 'credentials', '子:流', 'x\\a', 'secret~1']) {
      await expect(scanAutomationFiles(project, { ...trigger, folder })).rejects.toThrow('项目内');
    }
    await expect(listAutomationFolders(path.join(project, '联接'))).rejects.toThrow('项目内');
    await expect(listAutomationFolders(path.join(project, '.aic-data'))).rejects.toThrow('项目内');
  });

  it('目录消失返回可读说明，名称与宿主绝对路径不会出现在错误中', async () => {
    await expect(listAutomationFolders(project, '消失的素材')).rejects.toThrow('已移动');
    try { await scanAutomationFiles(project, { ...trigger, folder: '消失的素材' }); }
    catch (e) { expect(String(e)).not.toContain(root); }
  });
});
