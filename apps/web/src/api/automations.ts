import { AutomationFolderListing, AutomationRule, AutomationRun, AutomationSchedulePreview, Page,
  type AutomationRuleInput } from '@aic/protocol';
import { api } from '../state/app';

const rulePath = (id: string) => '/automations/' + encodeURIComponent(id);
const reminderPath = (id: string) => '/tasks/' + encodeURIComponent(id) + '/automation-reminders';

export const automationApi = {
  rules: (projectId: string, archived=false) => api.request('GET', '/automations', { query: { projectId, archived: archived?'true':undefined }, parse: Page(AutomationRule) }),
  save: (input: AutomationRuleInput, editing?: Pick<AutomationRule,'id'|'revision'>) => editing
    ? api.request('PATCH', rulePath(editing.id), { body: { revision: editing.revision, input }, parse: AutomationRule })
    : api.request('POST', '/automations', { body: input, parse: AutomationRule }),
  toggle: (rule: AutomationRule, enabled: boolean) => api.request('POST', rulePath(rule.id) + '/enabled', {
    body: { revision: rule.revision, enabled }, parse: AutomationRule }),
  archive: (rule: Pick<AutomationRule,'id'>, confirmedRevision:number) => api.request('POST', rulePath(rule.id) + '/archive', { body:{revision:confirmedRevision}, parse: AutomationRule }),
  run: (rule: AutomationRule, mode: 'preview'|'manual', requestId: string) => api.request('POST', rulePath(rule.id) + '/run', {
    body: { revision: rule.revision, requestId, mode }, parse: AutomationRun }),
  history: (id: string, cursor:string|null=null) => api.request('GET', rulePath(id) + '/runs', { query:{cursor}, parse: Page(AutomationRun) }),
  receipt: (ruleId:string, runId:string) => api.request('GET', rulePath(ruleId)+'/runs/'+encodeURIComponent(runId), {parse:AutomationRun}),
  decide: (run: AutomationRun, allow: boolean) => api.request('POST', rulePath(run.ruleId) + '/runs/' + encodeURIComponent(run.id) + '/decision', {
    body: { revision: run.revision, allow }, parse: AutomationRun }),
  schedule: (trigger: AutomationRuleInput['trigger']) => api.request('POST', '/automations/preview-schedule', {
    body: { trigger }, parse: AutomationSchedulePreview }),
  ruleSchedule: (id: string) => api.request('GET', rulePath(id) + '/schedule', { parse: AutomationSchedulePreview }),
  folders: (projectId: string, folder: string) => api.request('GET', '/projects/' + encodeURIComponent(projectId) + '/automation-folders', {
    query: { folder }, parse: AutomationFolderListing }),
  reminders: (taskId: string) => api.request('GET', reminderPath(taskId), { parse: Page(AutomationRule) }),
  remind: (taskId: string, minutes: number, requestId: string) => api.request('POST', reminderPath(taskId), { body: { minutes, requestId }, parse: AutomationRule }),
};
