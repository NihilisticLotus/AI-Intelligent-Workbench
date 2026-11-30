import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { Task, WorkspaceChanges } from '@aic/protocol';
import { ChangesPanel } from './components/ChangesPanel';
import { api } from './state/app';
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
