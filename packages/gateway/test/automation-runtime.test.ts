import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AutomationTrigger } from '@aic/protocol';
import { openDb, type Db } from '../src/db';
import { AutomationService } from '../src/automations';
import { startAutomationTriggers } from '../src/automation-runtime';
import { scanAutomationFiles } from '../src/automation-watch';
import { holdAutomationPower } from '../src/automation-power';

const fileTrigger = { kind: 'files' as const, folder: '配表', extensions: ['csv'], debounceSeconds: 2 };
let root: string, project: string, db: Db, service: AutomationService;
let runtime: ReturnType<typeof startAutomationTriggers>;
let now: number;
function open() {
  db = openDb(path.join(root, 'gateway.db'));
  service = new AutomationService(db, { assertCanStartTurn() {} }, () => now);
  runtime = startAutomationTriggers(service, { now: () => now, pollMs: 60000 });
}
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'aic-auto-runner-')); project = path.join(root, '项目');
  await mkdir(path.join(project, '配表'), { recursive: true });
  now = Date.parse('2026-12-01T02:00Z');
  open();
  db.run('INSERT INTO projects(id,name,path,created_at) VALUES(?,?,?,?)', 'p', '测试项目', project, now);
});
afterEach(async () => {
  await runtime.close();
  db.close();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});
async function enable(trigger: AutomationTrigger) {
  const rule = service.create({ projectId: 'p', name: '测试规则', trigger, action: { kind: 'project_report' }, triage: 'always', keepAwake: false });
  service.run(rule.id, { revision: rule.revision, mode: 'preview', requestId: 'test_preview' });
  return service.enable(rule.id, { revision: rule.revision, enabled: true }, trigger.kind === 'files' ? await scanAutomationFiles(project, trigger) : undefined);
}

describe('真实目录、SQLite 与自动化驱动', () => {
  it('连续保存重置防抖，重启保留基线与唯一回执，停用期间的编辑不会补触发', async () => {
    const rule = await enable(fileTrigger);
    const csv = path.join(project, '配表', '角色.csv');
    await writeFile(csv, '初稿'); await runtime.poll();
    now += 1500;
    await writeFile(csv, '第一次修改'); await runtime.poll();
    now += 1500;
    await writeFile(csv, '第二次修改及校对'); await runtime.poll();
    expect(service.runs(rule.id).filter(run => run.source === 'files')).toHaveLength(0);
    now += 2000; await runtime.poll();
    const receipt = service.runs(rule.id).find(run => run.source === 'files')!;
    expect(receipt.status).toBe('succeeded');
    await runtime.close(); db.close(); open();
    now += 60000; await runtime.poll();
    expect(service.runs(rule.id).filter(run => run.source === 'files').map(run => run.id)).toEqual([receipt.id]);
    const paused = service.enable(rule.id, { revision: rule.revision, enabled: false });
    await writeFile(csv, '暂停期间改动');
    service.enable(rule.id, { revision: paused.revision, enabled: true }, await scanAutomationFiles(project, fileTrigger));
    await runtime.poll(); now += 10000; await runtime.poll();
    expect(service.runs(rule.id).filter(run => run.source === 'files')).toHaveLength(1);
  });

  it('运行已入账但回执丢失时继续监控，不给文件规则记权限失败', async () => {
    const rule = await enable(fileTrigger);
    await writeFile(path.join(project, '配表', '场景.csv'), '新记录');
    await runtime.poll();
    const commit = service.files.bind(service);
    vi.spyOn(service, 'files').mockImplementationOnce((...args) => {
      commit(...args);
      throw Error('模拟 SQLite 提交后回执丢失');
    });
    now += 2000;
    await runtime.poll().catch(() => {});
    expect(service.get(rule.id).enabled).toBe(true);
    await runtime.poll();
    expect(service.runs(rule.id).filter(run => run.source === 'files').map(run => run.status)).toEqual(['succeeded']);
  });

  it('休眠后多条日历规则按十五秒错峰，重启后已受理时段不重放', async () => {
    const one = await enable({ kind: 'interval', minutes: 60 });
    const two = await enable({ kind: 'interval', minutes: 60 });
    now += 3 * 3600_000;
    const counts = () => [one, two].map(rule => service.runs(rule.id).filter(run => run.source === 'catchup' && run.status === 'succeeded').length).sort();
    await runtime.poll(); expect(counts()).toEqual([0, 1]);
    // 第一次补跑后立刻退出。重新打开还要遵守上一回执的错峰时刻。
    await runtime.close(); db.close(); open();
    now += 14999; await runtime.poll(); expect(counts()).toEqual([0, 1]);
    now++; await runtime.poll(); expect(counts()).toEqual([1, 1]);
    await runtime.close(); db.close(); open();
    await runtime.poll(); expect(counts()).toEqual([1, 1]);
  });

  it('已登记监控目录消失后暂停并留记录，修复前只记一次', async () => {
    const rule = await enable(fileTrigger);
    await rm(path.join(project, '配表'), { recursive: true });
    await runtime.poll(); await runtime.poll();
    expect(service.get(rule.id).enabled).toBe(false);
    const errors = service.runs(rule.id).filter(r => r.status === 'failed');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain('暂停');
    expect(errors[0]!.message).not.toContain(project);
  });

  it('关服时等待正在扫描的目录，不在关闭存储后记账或错误暂停', async () => {
    const rule = await enable(fileTrigger);
    const readCursor = vi.spyOn(service, 'fileCursor');
    const markError = vi.spyOn(service, 'watchError');
    const poll = runtime.poll();
    await runtime.close();
    await poll;
    expect(readCursor).not.toHaveBeenCalled();
    expect(markError).not.toHaveBeenCalled();
    expect(service.get(rule.id).enabled).toBe(true);
    await runtime.poll();
    expect(readCursor).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform !== 'win32')('Windows 固定电源助手能查询供电并持有线程，请求可释放', async () => {
    const request = holdAutomationPower();
    try { expect(['ac', 'battery']).toContain(await request.ready); }
    finally { request.release(); }
  });
});
