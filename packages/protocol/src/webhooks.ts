import { z } from 'zod';
import { AttentionItem } from './diff-comments';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const WebhookInput = z.object({
  projectId: id, roleId: id.nullable(), name: z.string().trim().min(1).max(80), mergeBuilds: z.boolean(),
}).strict();
export type WebhookInput = z.infer<typeof WebhookInput>;
export const Webhook = WebhookInput.extend({ id, retired: z.boolean(), enabled: z.boolean(), url: z.string(), revision: z.number().int().positive() });
export type Webhook = z.infer<typeof Webhook>;
export const HookRevision = z.object({ revision: z.number().int().positive() }).strict();
export const HookEnabled = HookRevision.extend({ enabled: z.boolean() });
export const HookCredential = z.object({ hook: Webhook, secret: z.string() });
export const DeliveryReceipt = z.object({
  id, deliveryId: id, hookId: id, at: z.number(), status: z.enum(['accepted','budget_blocked']),
});
export type DeliveryReceipt = z.infer<typeof DeliveryReceipt>;
export const DeliveryRecord = DeliveryReceipt.extend({ displayId: z.string().optional(), result: z.string(), groupId: id, reference: z.string() });
export const BriefTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('attention'), item: AttentionItem }),
  z.object({ kind: z.literal('run'), projectId: id, ruleId: id, runId: id }),
  z.object({ kind: z.literal('delivery'), projectId: id, hookId: id, groupId: id }),
]);
export const BriefItem = z.object({
  key: z.string(), version: z.string(), projectId: id, projectName: z.string().optional(), title: z.string(), summary: z.string(),
  at: z.number(), count: z.number(), pending: z.boolean(), read: z.boolean(), target: BriefTarget,
});
export type BriefItem = z.infer<typeof BriefItem>;
export const BriefRead = z.object({ key: z.string().min(1).max(180), version: z.string().min(1).max(180) }).strict();
export const BriefReadResult = z.object({ok:z.literal(true),marked:z.boolean().optional()});
