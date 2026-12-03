import { FeatureKey } from '@aic/protocol';
import { createStore } from './store';
import { navigate } from './ui';

export const automationTarget = createStore<{ projectId: string; ruleId: string; runId: string } | null>(null);

/** 从待办定位到原项目、原规则的这一次运行。 */
export function openAutomationRun(projectId: string, ruleId: string, runId: string) {
  automationTarget.set(() => ({ projectId, ruleId, runId }));
  navigate({ page: 'feature', key: FeatureKey.PageAutomations });
}
