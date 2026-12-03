import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const revision = z.number().int().positive();
const timestamp = z.number().int().min(0).max(253402300799999);
const time = z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/, '请选择有效的时间');
const timeZone = z.string().min(1).max(100).refine(value => {
  try { new Intl.DateTimeFormat('zh-CN', { timeZone: value }); return true; } catch { return false; }
}, '时区无效');
const folder = z.string().min(1).max(300).refine(value => value === '.' || value.split('/').every(part =>
  part.length > 0 && !part.startsWith('.') && !/[<>:"\\|?*\u0000-\u001f]/.test(part) &&
  !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)), '请选择项目内的普通文件夹');
const extension = z.string().regex(/^\.?[a-zA-Z0-9]{1,12}$/, '文件类型只填写扩展名')
  .transform(value => value.replace(/^\./, '').toLowerCase());

export const AutomationTrigger = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('once'), at: timestamp }).strict(),
  z.object({ kind: z.literal('interval'), minutes: z.number().int().min(1).max(366 * 24 * 60) }).strict(),
  z.object({ kind: z.literal('daily'), time, timeZone }).strict(),
  z.object({ kind: z.literal('weekdays'), time, timeZone }).strict(),
  z.object({ kind: z.literal('weekly'), time, timeZone, weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7)
    .transform(days => [...new Set(days)].sort()) }).strict(),
  z.object({ kind: z.literal('monthly'), time, timeZone, day: z.union([z.number().int().min(1).max(31), z.literal('last')]) }).strict(),
  z.object({ kind: z.literal('files'), folder, extensions: z.array(extension).max(16).transform(values => [...new Set(values)].sort()),
    debounceSeconds: z.number().int().min(1).max(300) }).strict(),
]);
export type AutomationTrigger = z.infer<typeof AutomationTrigger>;

export const AutomationAction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project_report') }).strict(),
  z.object({ kind: z.literal('task_check'), taskId: id }).strict(),
  z.object({ kind: z.literal('memory_digest') }).strict(),
]);
export type AutomationAction = z.infer<typeof AutomationAction>;

export const AutomationRuleInput = z.object({
  projectId: id, name: z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f]+$/, '名称须在一行内'),
  trigger: AutomationTrigger, action: AutomationAction, triage: z.enum(['always', 'when_attention']), keepAwake: z.boolean(),
}).strict();
export type AutomationRuleInput = z.infer<typeof AutomationRuleInput>;
export const AutomationRule = AutomationRuleInput.extend({
  id, revision, enabled: z.boolean(), archived: z.boolean(), reminder: z.boolean(), previewed: z.boolean(),
  nextAt: timestamp.nullable(), createdAt: timestamp, updatedAt: timestamp,
});
export const AutomationArchive = z.object({ revision }).strict();
export type AutomationRule = z.infer<typeof AutomationRule>;

export const AutomationUpdate = z.object({ revision, input: AutomationRuleInput }).strict();
export const AutomationEnable = z.object({ revision, enabled: z.boolean() }).strict();
export const AutomationRunRequest = z.object({ revision, requestId: id, mode: z.enum(['preview', 'manual']) }).strict();
export const AutomationDecision = z.object({ revision, allow: z.boolean() }).strict();
export const AutomationPreviewSchedule = z.object({ trigger: AutomationTrigger }).strict();
export const AutomationReminder = z.object({ minutes: z.number().int().min(1).max(7 * 24 * 60), requestId: id }).strict();
export type AutomationUpdate = z.infer<typeof AutomationUpdate>;
export type AutomationEnable = z.infer<typeof AutomationEnable>;
export type AutomationRunRequest = z.infer<typeof AutomationRunRequest>;
export type AutomationDecision = z.infer<typeof AutomationDecision>;

export const AutomationRun = z.object({
  id, ruleId: id, projectId: id, revision, source: z.enum(['preview', 'manual', 'schedule', 'catchup', 'files']),
  status: z.enum(['succeeded', 'skipped', 'pending', 'rejected', 'stale', 'failed']),
  message: z.string(), at: timestamp, finishedAt: timestamp.nullable(), taskId: id.nullable(),
}).strict();
export type AutomationRun = z.infer<typeof AutomationRun>;
export const AutomationRunPage = z.object({ items: z.array(AutomationRun), nextCursor: id.nullable() }).strict();
export type AutomationRunPage = z.infer<typeof AutomationRunPage>;
