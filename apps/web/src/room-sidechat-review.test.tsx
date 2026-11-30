import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SideAnswer, Task } from '@aic/protocol';
import {
  getSideChatState, resetSideChatStore, setSideChatDraft, SideChatButton, submitSideChatQuestion,
} from './components/side-chat';
import { api } from './state/app';

const mkTask = (id: string): Task => ({
  id, projectId: 'p1', groupId: null, title: '任务 ' + id, prompt: '测试',
  status: 'review', permission: 'ask', agent: 'fake', model: 'demo-fast', effort: null,
  autoAllowLowRisk: false, autoMergeOnPass: false,
  lastActivityAt: 1, createdAt: 1, updatedAt: 1, profileId: null, source: 'manual',
});

afterEach(() => {
  resetSideChatStore();
  vi.restoreAllMocks();
});

it('侧聊按任务隔离在途状态，回答期间切走再切回不串任务，后台报错保留原问题与提示', async () => {
  let resolveA!: (v: SideAnswer) => void;
  let rejectB!: (e: Error) => void;
  vi.spyOn(api, 'request').mockImplementation((_method, path) => {
    if (path.includes('taskA')) return new Promise<SideAnswer>((r) => { resolveA = r; });
    return new Promise<SideAnswer>((_, rej) => { rejectB = rej; });
  });

  setSideChatDraft('taskA', { question: '跳跃手感怎么调？', quote: '重力 9.8' });
  const pendingA = submitSideChatQuestion('taskA');

  // 任务 A 在途时，切到任务 B 完全隔离，按钮文案只反映各自状态
  expect(getSideChatState('taskA').busy).toBe(true);
  expect(getSideChatState('taskB').busy).toBe(false);
  expect(getSideChatState('taskB').question).toBe('');
  expect(renderToStaticMarkup(<SideChatButton task={mkTask('taskA')} />)).toContain('侧聊（回答中…）');
  expect(renderToStaticMarkup(<SideChatButton task={mkTask('taskB')} />)).not.toContain('回答中');

  // 任务 B 发送失败（模拟抽屉已收起期间后台报错）：保留错误与原问题，不静默清空
  setSideChatDraft('taskB', { question: '为什么报错？' });
  const pendingB = submitSideChatQuestion('taskB');
  rejectB(new Error('网络超时'));
  await pendingB;
  expect(getSideChatState('taskB').busy).toBe(false);
  expect(getSideChatState('taskB').error).toContain('网络超时');
  expect(getSideChatState('taskB').question).toBe('为什么报错？');

  // 切回任务 A 后收到回复：自动递增 revision 并清空输入，任务 B 不受影响
  resolveA({ id: 'side_1', question: '跳跃手感怎么调？', quote: '重力 9.8', file: null, answer: '建议提高初速度', model: '离线演示' });
  const ans = await pendingA;
  expect(ans?.answer).toBe('建议提高初速度');
  expect(getSideChatState('taskA')).toMatchObject({ busy: false, question: '', quote: '', error: '', revision: 1 });
  expect(getSideChatState('taskB').question).toBe('为什么报错？');
});
