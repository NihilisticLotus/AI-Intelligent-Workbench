import { afterEach, expect, it, vi } from 'vitest';
import type { AutomationRule } from '@aic/protocol';
import { api } from '../state/app';
import { runRequest, scheduleLabel, upcomingRules } from '../lib/automation-display';
import { automationApi } from './automations';

const base:AutomationRule = { id:'rule',projectId:'project',name:'巡检',trigger:{kind:'interval',minutes:60},
  action:{kind:'project_report'},triage:'always',keepAwake:false,archived:false,reminder:false,revision:1,
  enabled:false,previewed:false,nextAt:null,createdAt:1,updatedAt:1 };
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

it('归档确认绑定打开弹窗时的版本，晚到的更新不得替换为新版参数',async()=>{
  const request=vi.spyOn(api,'request').mockResolvedValue(base);
  const opened=base.revision;
  const later={...base,revision:2};
  await automationApi.archive(later,opened);
  expect(request).toHaveBeenCalledWith('POST','/automations/rule/archive',expect.objectContaining({body:{revision:1}}));
});

it('同一版本的试跑或回查丢失回执时保持请求号，重试成功后新操作使用新编号',()=>{
  const storage=new Map<string,string>();
  vi.stubGlobal('sessionStorage',{getItem:(k:string)=>storage.get(k),setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)});
  const first=runRequest('desktop',base,'preview');
  expect(runRequest('desktop',base,'preview').id).toBe(first.id);
  expect(runRequest('desktop',base,'manual').id).not.toBe(first.id);
  expect(runRequest('desktop',{...base,revision:2},'preview').id).not.toBe(first.id);
  const later=runRequest('desktop',base,'reminder');
  expect(runRequest('desktop',base,'reminder').id).toBe(later.id);
  first.received();
  expect(runRequest('desktop',base,'preview').id).not.toBe(first.id);
});
it('编辑中的时间预览与已启用规则的持久日程使用不同读口',async()=>{
  const request=vi.spyOn(api,'request').mockResolvedValue({times:[]});
  await automationApi.schedule(base.trigger);
  await automationApi.ruleSchedule(base.id);
  expect(request.mock.calls.map(([method,path])=>[method,path])).toEqual([['POST','/automations/preview-schedule'],['GET','/automations/rule/schedule']]);
});
it('按月末、星期和相对目录显示中文触发说明',()=>{
  expect(scheduleLabel({kind:'monthly',time:'09:00',timeZone:'Asia/Shanghai',day:'last'})).toContain('最后一天');
  expect(scheduleLabel({kind:'weekly',time:'09:00',timeZone:'Asia/Shanghai',weekdays:[1,3]})).toContain('周一、三');
  expect(scheduleLabel({kind:'files',folder:'.',extensions:['csv','tsv'],debounceSeconds:3})).toContain('项目根目录');
});
it('点击通知可按回执编号直达首页以外的待审批，向前翻使用服务端游标',async()=>{
  const request=vi.spyOn(api,'request').mockResolvedValue({});
  await automationApi.receipt('rule','old_run');
  await automationApi.history('rule','opaque_cursor');
  expect(request.mock.calls[0]?.[1]).toBe('/automations/rule/runs/old_run');
  expect(request.mock.calls[1]?.[2]?.query).toEqual({cursor:'opaque_cursor'});
});
it('项目日程按登记时间排列，排除已归档、暂停和无固定时刻的规则',()=>{
  const late={...base,id:'late',enabled:true,nextAt:200};
  const early={...late,id:'early',nextAt:100};
  expect(upcomingRules([late,{...early,enabled:false},early,{...early,archived:true},{...early,nextAt:null}]).map(r=>r.id))
    .toEqual(['early','late']);
});
