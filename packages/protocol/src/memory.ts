import { z } from 'zod';
import { SkillScanReport } from './skills';

const id = z.string().min(1).max(128);
export const MemoryCategory = z.enum(['project_rule', 'producer_pref', 'pitfall_tool', 'reusable_playbook']);
export type MemoryCategory = z.infer<typeof MemoryCategory>;
export const memoryLabels: Record<MemoryCategory, string> = {
  project_rule: '项目铁律', producer_pref: '制作人偏好', pitfall_tool: '踩坑与工具备忘', reusable_playbook: '可复用套路',
};
export const MemoryInput = z.object({
  category: MemoryCategory, title: z.string().trim().min(1).max(100), content: z.string().trim().min(1).max(5000),
}).strict();
export type MemoryInput = z.infer<typeof MemoryInput>;
export const MemoryEntry = MemoryInput.extend({
  id, projectId: id.nullable(), links: z.array(z.string()), hitCount: z.number(), lastUsedAt: z.number().nullable(),
  archivedAt: z.number().nullable(), updatedAt: z.number(), contentHash: z.string(),
});
export type MemoryEntry = z.infer<typeof MemoryEntry>;
export const MemoryRevision = z.object({ id, entryId: id, title: z.string(), action: z.string(), at: z.number(), canUndo: z.boolean() });
export const MemoryState = z.object({
  items: z.array(MemoryEntry), revisions: z.array(MemoryRevision), used: z.number(), limit: z.number(),
  markdown: z.string(), candidates: z.array(z.object({ id, reason: z.string() })),
});
export type MemoryState = z.infer<typeof MemoryState>;
export const MemoryTidyBody = z.object({ ids: z.array(id).min(1).max(200), action: z.enum(['archive','merge']) }).strict();
export const MemorySuggestion = MemoryInput.extend({ id });
export const ProposalRequest = z.object({ targetId: id.optional() }).strict();
export const SkillProposal = z.object({
  id, name: z.string(), targetId: id.nullable(), before: z.string(), markdown: z.string(), scan: SkillScanReport,
  status: z.enum(['draft','accepted']), taskId: id.nullable(),
});
export type SkillProposal = z.infer<typeof SkillProposal>;
export const TaskLearning = z.object({ complex: z.boolean(), suggestions: z.array(MemorySuggestion), proposals: z.array(SkillProposal) });
export type TaskLearning = z.infer<typeof TaskLearning>;
