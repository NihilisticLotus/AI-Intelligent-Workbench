import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { Task, WorkspaceChanges } from '@aic/protocol';
import { ChangesPanel } from './components/ChangesPanel';
import { platform } from './platform';
import { api, notifyPendingAttention } from './state/app';
import { changeFocus, openChanges } from './state/details';

const task: Task = {
  id: 't_child',
  projectId: 'p1',
  groupId: null,
  roleId: 'role_num',
  roomId: 't_room',
  title: '核对跳跃数值',
  prompt: '核对跳跃数值',
  status: 'review',
  permission: 'ask',
  agent: 'fake',
  model: 'demo-fast',
  effort: null,
  autoAllowLowRisk: false,
  autoMergeOnPass: false,
  lastActivityAt: 1,
  createdAt: 1,
  updatedAt: 1,
  workspace: { kind: 'worktree', path: 'D:/work', state: 'ready', branch: 'aic/jump', baseBranch: 'main', baseRef: 'HEAD' },
};

const changes: WorkspaceChanges = {
  files: [{ path: 'jump.txt', status: 'M', added: 2, removed: 0, binary: false, tooLarge: false, beforeSize: 10, afterSize: 30 }],
  added: 2,
  removed: 0,
};

afterEach(() => {
  changeFocus.set(() => null);
  vi.restoreAllMocks();
});

it('openChanges 支持空路径直开改动面板且不误报文件缺失', () => {
  openChanges(task.id, '');
  const html = renderToStaticMarkup(createElement(ChangesPanel, { task, changes, error: null, refresh: () => {} }));
  expect(html).toContain('jump.txt');
  expect(html).not.toContain('尚未出现在实际改动中');
});

it('Diff 行级批注与待你决定客户端接口统一走 /api/v1 契约', async () => {
  const req = vi.spyOn(api, 'request').mockResolvedValue({ items: [], approvalCount: 0, questionCount: 0 });
  await api.attention();
  await api.listDiffComments('t_child');
  await api.sendDiffComments('t_child', { includeOutdated: false, note: '请修改' });
  expect(req.mock.calls.map((c) => c.slice(0, 2))).toEqual([
    ['GET', '/attention'],
    ['GET', '/tasks/t_child/diff-comments'],
    ['POST', '/tasks/t_child/diff-comments/send'],
  ]);
});

it('正看目标卡或本设备静默时不发送系统提醒，其他设备仍可收到', async()=>{
  const display=vi.spyOn(platform,'notify').mockResolvedValue(undefined);
  const prefs=vi.spyOn(platform.prefs,'get').mockReturnValue(null);
  vi.spyOn(api,'attention').mockResolvedValue({approvalCount:0,questionCount:1,items:[{
    id:'room_question:q1',kind:'room_question',taskId:'room',roomId:'room',questionId:'q1',roundId:'round',
    approvalId:null,taskTitle:'夜间复核',roleName:'数值',summary:'采用几帧？',createdAt:1,
  }]});
  let focused=true;
  vi.stubGlobal('document',{visibilityState:'visible',hasFocus:()=>focused,querySelectorAll:()=>[{
    dataset:{notice:'room_question:q1'},getBoundingClientRect:()=>({width:120,top:20,bottom:80}),
  }]});
  vi.stubGlobal('window',{innerHeight:800});
  const notify=()=>notifyPendingAttention(new Set(),new Set(['q1']));
  try {
    await notify();expect(display).not.toHaveBeenCalled();
    focused=false;prefs.mockReturnValue('true');await notify();expect(display).not.toHaveBeenCalled();
  } finally {vi.unstubAllGlobals();}
  prefs.mockReturnValue(null);await notify();expect(display).toHaveBeenCalledOnce();
});

it('桌面提醒只投递仍待决定的脱敏摘要，已处理项不播报', async () => {
  const display = vi.spyOn(platform, 'notify').mockResolvedValue(undefined);
  vi.spyOn(api, 'attention').mockResolvedValue({ approvalCount: 1, questionCount: 0, items: [{
    id: 'approval:a1', kind: 'approval', taskId: 't1', approvalId: 'a1', roomId: null, roleName: '数值',
    taskTitle: '跳跃复核', summary: '核对（已隐藏路径）', createdAt: 1,
  }] });
  await notifyPendingAttention(new Set(['a1','已处理']), new Set(['旧讨论室']));
  expect(display).toHaveBeenCalledTimes(1);
  expect(display.mock.calls[0]?.[0]).toMatchObject({title:'有审批等你处理 · 数值 · 跳跃复核',body:'核对（已隐藏路径）',tag:'approval:a1'});
});
