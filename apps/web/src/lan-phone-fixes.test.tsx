// 手机真机验收修复回归（ISSUE-0189）：远程敏感操作被拒绝时保留主文案与 hint、在底部操作区渲染红色 ErrorNotice 并触发错误 toast。
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorCode, FeatureKey, PROTOCOL_VERSION, type ApiError, type Hello } from '@aic/protocol';
import { ProjectSettingsPage } from './pages/project-settings-page';
import { formatApiError } from './components/ui';
import { ApiRequestError } from './api/http';
import { appStore } from './state/app';
import { toastError, toastStore } from './state/ui';

const initialState = appStore.get();
afterEach(() => {
  appStore.set(() => initialState);
  toastStore.set(() => []);
});

function makeLanHello(): Hello {
  return {
    server: 'ai-console-gateway',
    version: '0.1.0',
    protocol: PROTOCOL_VERSION,
    features: {
      [FeatureKey.TaskUsage]: true, [FeatureKey.FakeAgent]: true, [FeatureKey.RealAgents]: true,
      [FeatureKey.Profiles]: true, [FeatureKey.Approvals]: true, [FeatureKey.Groups]: true,
      [FeatureKey.FsBrowse]: false, [FeatureKey.Worktrees]: true, [FeatureKey.Handoff]: true,
      [FeatureKey.TaskMemory]: true, [FeatureKey.Lan]: true, [FeatureKey.SideChat]: false,
      [FeatureKey.AgentToggle]: true, [FeatureKey.Drafts]: true, [FeatureKey.IndependentCatalog]: true,
      [FeatureKey.IndependentDiscovery]: true, [FeatureKey.IndependentRuntime]: true,
      [FeatureKey.PageAssets]: false, [FeatureKey.PageGenerate]: false, [FeatureKey.PageAutomations]: false,
      [FeatureKey.PageMonitor]: true, [FeatureKey.PageCapabilities]: true,
    },
    machine: { id: 'm-1', name: 'STUDIO-PC', os: 'windows' },
    device: { id: 'd-lan', name: 'Android · Chrome 浏览器', kind: 'browser', source: 'lan' },
    lastSeq: 1,
    bootId: 'boot-1',
    lastExit: null,
    lanConnection: true,
  };
}

describe('手机真机验收修复回归（ISSUE-0189）', () => {
  it('formatApiError 与 toastError 保留主文案与 hint，不丢失拒绝原因', () => {
    const err: ApiError = {
      code: ErrorCode.AccessConfirmationRequired,
      message: '电脑上已拒绝这项操作',
      hint: '原配置和文件未改动；如需继续，请重新发起并在电脑上点允许。',
      actions: [],
    };
    const text = formatApiError(new ApiRequestError(err, 409));
    expect(text).toContain('电脑上已拒绝这项操作');
    expect(text).toContain('原配置和文件未改动');
    toastError(err);
    expect(toastStore.get()).toEqual([
      expect.objectContaining({ kind: 'err', text: expect.stringContaining('电脑上已拒绝这项操作') }),
    ]);
  });

  it('ProjectSettingsPage 在权限规则区底部渲染红色 ErrorNotice 与完整拒绝文案', () => {
    appStore.set((s) => ({
      ...s,
      hello: makeLanHello(),
      projects: [{
        id: 'p_phone', name: 'AIC测试', path: 'D:/AIC测试', isGit: false,
        defaultAgent: null, ignoreGlobs: [], carryGlobs: [], createdAt: 1,
      }],
    }));
    const rejected: ApiError = {
      code: ErrorCode.AccessConfirmationRequired,
      message: '电脑上已拒绝这项操作',
      hint: '原配置和文件未改动；如需继续，请重新发起并在电脑上点允许。',
      actions: [],
    };
    const html = renderToStaticMarkup(createElement(ProjectSettingsPage, { projectId: 'p_phone', initialRulesError: rejected }));
    expect(html).toContain('class="rules-error"');
    expect(html).toContain('class="alert err"');
    expect(html).toContain('电脑上已拒绝这项操作');
    expect(html).toContain('原配置和文件未改动');
    expect(html).toContain('保存权限规则需要在电脑上确认');
  });
});
