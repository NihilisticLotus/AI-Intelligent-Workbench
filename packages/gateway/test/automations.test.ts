import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AutomationRuleInput, type AutomationRule, type AutomationTrigger, ErrorCode } from '@aic/protocol';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb, type Db } from '../src/db';
import { AutomationService } from '../src/automations';
import { automationDayBounds } from '../src/automation-clock';
import { AppError } from '../src/util';

const start = new Date(2026, 11, 3, 9).getTime();
const template: AutomationRuleInput = { projectId: 'project', name: '每日检查', trigger: {kind: 'interval', minutes: 1},
  action: {kind: 'project_report'}, triage: 'always', keepAwake: false };
let dir: string;
let db: Db;
let now: number;
let block: 'manual' | 'automation' | null;
let service: AutomationService;
const reopen = () => {
  db = openDb(path.join(dir, 'scratch.sqlite'));
  service = new AutomationService(db, {assertCanStartTurn: (_agent, source) => {
    if (source === block) throw new AppError(429, {code: ErrorCode.UsageCapExceeded, message: '全工作台额度已达上限', actions: []});
  }}, () => now);
};
function preview(rule: AutomationRule, requestId = 'preview') {
  return service.run(rule.id, {mode: 'preview', revision: rule.revision, requestId});
}
function startRule(input: AutomationRuleInput) {
  const rule = service.create(input);
  preview(rule);
  return service.enable(rule.id, {enabled: true, revision: rule.revision}, input.trigger.kind === 'files' ? '[]' : undefined);
}
function writeRule() {
  const rule = service.create({...template, action: {kind: 'memory_digest'}});
  preview(rule);
  return rule;
}
function manual(rule: AutomationRule, requestId = 'run1') {
  return service.run(rule.id, {mode: 'manual', requestId, revision: rule.revision});
}
function task(id: string, project = 'project', status = 'review') {
  db.run(`INSERT INTO tasks(id,project_id,title,prompt,status,permission_level,agent,last_activity_at,created_at,updated_at)
    VALUES(?,?,?,? ,?,'ask','fake',?,?,?)`, id, project, '离线测试', '', status, now, now, now);
}
beforeEach(() => {
  now = start;
  block = null;
  dir = mkdtempSync(path.join(tmpdir(), 'aic-auto-db-'));
  reopen();
  db.run("INSERT INTO projects(id,name,path,created_at) VALUES('project','演示','演示',?),('other','其他','其他',?)", now, now);
  task('a');
});
afterEach(() => { db.close(); rmSync(dir, {recursive: true, force: true}); });

describe('2.7 白名单动作与持久运行账本', () => {
  it('重启仍能按原编号找回回执，即使规则有修改，同键异参会拒绝', () => {
    const rule = service.create(template);
    expect(() => service.enable(rule.id, {revision: 1, enabled: true})).toThrow('试跑');
    expect(() => manual(rule)).toThrow('试跑');
    const original = preview(rule);
    const enabled = service.enable(rule.id, {revision: 1, enabled: true});
    db.close(); reopen();
    expect(preview(rule)).toEqual(original);
    expect(() => service.run(rule.id, {requestId: 'preview', mode: 'manual', revision: enabled.revision})).toThrow('不同参数');
    expect(service.get(rule.id)).toEqual(enabled);
    expect(service.runs(rule.id)).toHaveLength(1);
  });
  it('合并漏跑后不覆盖手动试跑，重启再次提交旧游标也不启动', () => {
    const rule = startRule(template);
    now += 2 * 3600_000;
    service.clock(rule.id, rule.revision, rule.nextAt!, now);
    expect(service.runs(rule.id).map(r => [r.source, r.status])).toEqual([
      ['catchup','succeeded'], ['catchup','skipped'], ['preview','succeeded']]);
    expect(service.runs(rule.id)[1]!.message).toContain('119');
    db.close(); reopen();
    expect(service.clock(rule.id, rule.revision, rule.nextAt!, now).ran).toBe(false);
    expect(service.runs(rule.id)).toHaveLength(3);
    expect(service.get(rule.id).nextAt).toBe(now + 60_000);
  });
  it('旧单次超过12小时只记跳过，健康巡检走零成本判断', () => {
    const once = startRule({...template, trigger: {kind: 'once', at: now + 60_000}});
    now += 20 * 3600_000;
    expect(service.clock(once.id, once.revision, once.nextAt!, now).ran).toBe(false);
    expect(service.get(once.id).enabled).toBe(false);
    expect(service.runs(once.id)[0]!.status).toBe('skipped');
    const rule = service.create({...template, projectId: 'other', triage: 'when_attention'});
    preview(rule);
    expect(manual(rule)).toMatchObject({status: 'skipped', message: expect.stringContaining('巡检无异常')});
  });
  it('预演与超限均不落建议，等待确认的运行不重叠，已受理的重试免二次门禁', () => {
    const rule = startRule({...template, action: {kind: 'memory_digest'}});
    expect(db.get<{n:number}>('SELECT count(*) AS n FROM memory_suggestions')!.n).toBe(0);
    block = 'automation';
    now += 60_000;
    service.clock(rule.id, rule.revision, rule.nextAt!, now);
    expect(service.runs(rule.id)[0]).toMatchObject({status:'skipped',message:expect.stringContaining('上限')});
    const pending = manual(rule);
    expect(pending.status).toBe('pending');
    expect(manual(rule,'run2').message).toContain('上一运行');
    block = 'manual';
    expect(manual(rule)).toEqual(pending);
    const result = service.decide(rule.id, pending.id, {allow:true,revision:rule.revision},'desktop');
    expect(result).toMatchObject({status:'skipped',message:expect.stringContaining('上限')});
    expect(db.get<{n:number}>('SELECT count(*) AS n FROM memory_suggestions')!.n).toBe(0);
  });
  it('拒绝不写、跨项目和新版本不复用原批准，改动作后必须重新试跑', () => {
    const rule = writeRule();
    const old = manual(rule);
    expect(() => service.decide('other-rule',old.id,{allow:true,revision:1},'desktop')).toThrow();
    expect(service.decide(rule.id, old.id, {allow:false,revision:1},'desktop').status).toBe('rejected');
    const pending = manual(rule,'another');
    const edited = service.update(rule.id, {revision:1, input:{...template, name:'规则更新'}});
    expect(edited).toMatchObject({enabled:false,previewed:false});
    expect(() => manual(edited)).toThrow('不同参数');
    expect(() => manual(edited,'new')).toThrow('试跑');
    expect(() => service.decide(rule.id,pending.id,{allow:true,revision:1},'desktop')).toThrow();
    expect(service.pending()).toHaveLength(0);
    expect(db.get<{n:number}>('SELECT count(*) AS n FROM memory_suggestions')!.n).toBe(0);
  });
  it('规则审批在2小时到期，已经过期的确认不产生写入', () => {
    const rule = writeRule();
    const pending = manual(rule);
    now += 2 * 3600_000;
    expect(service.pending()).toEqual([]);
    expect(service.runs(rule.id)[0]).toMatchObject({status:'stale',message:expect.stringContaining('2 小时')});
    expect(() => service.decide(rule.id,pending.id,{allow:true,revision:1},'desktop')).toThrow();
  });
  it('跨午夜补做每日复盘时以原定时点的自然日生成摘要', () => {
    now = Date.parse('2026-12-03T04:55:00Z');
    db.run("UPDATE tasks SET last_activity_at=? WHERE id='a'", now);
    db.run("INSERT INTO events(task_id,type,payload,ts) VALUES('a','task.updated','{}',?)", now);
    const rule = startRule({...template,trigger:{kind:'daily',time:'23:58',timeZone:'America/New_York'},action:{kind:'memory_digest'}});
    now = Date.parse('2026-12-03T05:30:00Z');
    db.run("UPDATE tasks SET last_activity_at=? WHERE id='a'", now);
    task('newDay');
    service.clock(rule.id,rule.revision,rule.nextAt!,now);
    const receipt = service.runs(rule.id)[0];
    expect(receipt).toMatchObject({source:'catchup',status:'pending',taskId:'a'});
    expect(receipt!.message).toContain('12 月 2 日有 1 项任务更新');
  });
  it('日报日期涵盖完整25小时换钟日和跳日之前的最后一次午夜', () => {
    expect(automationDayBounds(Date.parse('2026-11-01T18:00:00Z'),'America/New_York')).toEqual({
      start:Date.parse('2026-11-01T04:00:00Z'),end:Date.parse('2026-11-02T05:00:00Z'),date:'2026-11-01'});
    expect(automationDayBounds(Date.parse('2011-12-29T13:00:00Z'),'Pacific/Apia')).toEqual({
      start:Date.parse('2011-12-29T10:00:00Z'),end:Date.parse('2011-12-30T10:00:00Z'),date:'2011-12-29'});
  });
  it('同日同摘要已处理后重复同意不会虚报新待审建议', () => {
    const rule = writeRule();
    const one = manual(rule);
    const taskChanges: (string|null)[] = [];
    service.onChanged = (_rule,_run,_pending,taskId) => taskChanges.push(taskId);
    const decide = (id:string) => service.decide(rule.id, id, {allow:true,revision:rule.revision}, 'desktop');
    expect(decide(one.id).message).toContain('待审记忆建议');
    expect(decide(one.id).status).toBe('succeeded');
    db.run("UPDATE memory_suggestions SET status='discarded'");
    const two = manual(rule,'second');
    const duplicate = decide(two.id);
    expect(duplicate).toMatchObject({status:'skipped',message:expect.stringContaining('已处理')});
    expect(decide(two.id)).toEqual(duplicate);
    expect(() => service.decide(rule.id,two.id,{revision:1,allow:false},'desktop')).toThrow('已处理');
    expect(db.get<{n:number}>("SELECT count(*) AS n FROM memory_suggestions WHERE status='pending'")!.n).toBe(0);
    expect(db.get<{n:number}>("SELECT count(*) AS n FROM memory_entries")!.n).toBe(0);
    expect(taskChanges.filter(Boolean)).toEqual(['a']);
  });
  it('文件游标与回执一起提交，完全相同触发不会二次运行', () => {
    const trigger: AutomationTrigger = {kind:'files',folder:'Data',extensions:['csv'],debounceSeconds:1};
    const rule = service.create({...template,trigger});
    preview(rule);
    expect(() => service.enable(rule.id,{enabled:true,revision:1})).toThrow('文件夹');
    const enabled = service.enable(rule.id,{enabled:true,revision:1},'[]');
    const event = service.files(rule.id, enabled.revision, 'change', 2, '[["a","b"]]');
    expect(event).toMatchObject({status:'succeeded',message: expect.stringContaining('2 项文件变化')});
    db.close(); reopen();
    expect(service.files(rule.id, enabled.revision, 'change', 2, '[["a","b"]]')).toEqual(event);
    expect(() => service.files(rule.id, enabled.revision,'change',3,'[]')).toThrow('不同参数');
    expect(service.fileCursor(rule.id,enabled.revision)).toBe('[["a","b"]]');
    service.watchError(rule.id,enabled.revision,'目录不可用。');
    expect(service.get(rule.id)).toMatchObject({enabled:false,previewed:false});
    expect(service.runs(rule.id)[0]).toMatchObject({status:'failed'});
    expect(service.files(rule.id,enabled.revision,'late',1,'[]')).toBeNull();
  });
  it('对话回查创建与启用原子持久化，取消后不跑，跨项目任务不能作为目标', () => {
    const reminder = service.createReminder('a',30,'later');
    expect(service.createReminder('a',30,'later')).toEqual(reminder);
    expect(() => service.createReminder('a',20,'later')).toThrow('其他时间');
    expect(service.reminders('a')).toEqual([reminder]);
    expect(service.reminders('b')).toEqual([]);
    expect(() => service.create({...template,projectId:'other',action:{kind:'task_check',taskId:'a'}})).toThrow('本项目');
    service.enable(reminder.id,{revision:reminder.revision,enabled:false});
    expect(service.reminders('a')).toEqual([]);
    expect(service.list('project')).toHaveLength(0);
    expect(service.list('project',true)).toContainEqual(expect.objectContaining({id:reminder.id,archived:true}));
    expect(service.clock(reminder.id,reminder.revision,reminder.nextAt!,now+31*60_000).ran).toBe(false);
  });
  it('结束的500条任务回查不会耗尽普通规则名额', () => {
    const reminder = service.createReminder('a', 5, 'r1');
    service.enable(reminder.id, {revision:reminder.revision,enabled:false});
    db.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<499)
      INSERT INTO automation_rules(id,project_id,input,revision,enabled,created_at,updated_at,reminder_key)
      SELECT 'old_'||i,'project',?,1,0,?,?,'key_'||i FROM n`, JSON.stringify(template), now, now);
    expect(service.create(template).enabled).toBe(false);
  });
  it('对话只读回查不能编辑成一次性写动作，取消后仍可读账本', () => {
    const rule = service.createReminder('a',1,'one');
    expect(() => service.update(rule.id,{revision:rule.revision,input:{...template,trigger:rule.trigger,action:{kind:'memory_digest'}}})).toThrow('任务回查');
    expect(service.reminders('a')[0]?.action).toEqual({kind:'task_check',taskId:'a'});
    const done = service.enable(rule.id,{revision:rule.revision,enabled:false});
    expect(done.archived).toBe(true);
    expect(service.runs(rule.id)).toHaveLength(1);
  });
  it('回滚事务会撤销动作、账本与推送', () => {
    const rule = writeRule();
    const emitted: string[] = [];
    service.onChanged = (_id, runId) => emitted.push(String(runId));
    expect(() => db.tx(() => { const p=manual(rule); service.decide(rule.id,p.id,{revision:1,allow:true},'desktop'); throw new Error('撤销'); })).toThrow('撤销');
    expect(service.runs(rule.id)).toHaveLength(1);
    expect(db.get<{n:number}>('SELECT count(*) AS n FROM memory_suggestions')!.n).toBe(0);
    expect(emitted).toEqual([]);
  });
  it('归档保留回执，已归档规则无法运行、编辑或挪用旧批准', () => {
    const rule = writeRule();
    const pending = manual(rule);
    const archive = service.archive(rule.id, rule.revision);
    expect(archive).toMatchObject({archived:true,enabled:false});
    expect(service.activeRules()).toHaveLength(0);
    expect(service.list('project')).toHaveLength(0);
    expect(service.list('project',true)).toEqual([archive]);
    expect(service.replay(rule.id,{revision:1,requestId:'run1',mode:'manual'})).toMatchObject({id:pending.id,status:'stale'});
    expect(service.runs(rule.id)).toHaveLength(2);
    expect(() => service.enable(rule.id,{revision:archive.revision,enabled:true})).toThrow('归档');
    expect(() => service.update(rule.id,{revision:archive.revision,input:template})).toThrow('归档');
    expect(() => manual(archive, 'fresh')).toThrow('归档');
    expect(() => service.decide(rule.id,pending.id,{allow:true,revision:1},'desktop')).toThrow('已处理');
    expect(db.get<{n:number}>('SELECT count(*) AS n FROM memory_suggestions')!.n).toBe(0);
  });
  it('同一时间有超过200次跳过时，旧待批可见，按原游标翻阅不重不漏', () => {
    const rule = writeRule();
    const pending = manual(rule);
    for (let i=0; i<201; i++) manual(rule,'skip'+i);
    const recent = service.runs(rule.id);
    expect(recent).toHaveLength(201);
    expect(recent[200]).toEqual(pending);
    const first = service.runsPage(rule.id,undefined,200);
    expect(first.items.some(r=>r.id===pending.id)).toBe(false);
    expect(service.findRun(rule.id,pending.id)).toEqual(pending);
    manual(rule,'late');
    const last = service.runsPage(rule.id,first.nextCursor!,200);
    expect(last.nextCursor).toBeNull();
    expect(last.items).toHaveLength(3);
    expect(new Set([...first.items,...last.items].map(r => r.id)).size).toBe(203);
    const other = service.create({...template,projectId:'other'});
    expect(() => service.runsPage(other.id,pending.id)).toThrow('位置无效');
    expect(() => service.findRun(other.id,pending.id)).toThrow('未找到');
    const result = service.decide(rule.id,pending.id,{allow:true,revision:1},'desktop');
    expect(result.status).toBe('succeeded');
  });
});
