// Diff 行级评审意见与跨岗位「待你决定」聚合协议（借鉴 stablyai/orca @ 95a979a34d0d65be4a8237f9f090f337cf2bf886，MIT 许可思路，按 AI Console 协议原生定义）。
import { z } from 'zod';

const id = z.string().min(1).max(64);
const ts = z.number().int().nonnegative();
const lineNo = z.number().int().positive();
export const DIFF_COMMENT_MAX_LINES = 100;

export const DiffCommentSide = z.enum(['new', 'old']);
export type DiffCommentSide = z.infer<typeof DiffCommentSide>;

export const DiffCommentLineKind = z.enum(['add', 'remove', 'context']);
export type DiffCommentLineKind = z.infer<typeof DiffCommentLineKind>;

export const DiffCommentStatus = z.enum(['draft', 'sent', 'resolved']);
export type DiffCommentStatus = z.infer<typeof DiffCommentStatus>;

const anchor = z.object({
  side: DiffCommentSide,
  oldLine: lineNo.nullable(),
  newLine: lineNo.nullable(),
  /** 同侧区间末行；旧单行意见省略。 */
  endLine: lineNo.optional(),
  lineKind: DiffCommentLineKind,
});
function validRange(v: z.infer<typeof anchor>): boolean {
  const start = v.side === 'new' ? v.newLine : v.oldLine;
  return v.endLine === undefined || (start !== null && v.endLine > start && v.endLine - start < DIFF_COMMENT_MAX_LINES);
}
const rangeError = '请选择同一侧的连续行，最多 ' + DIFF_COMMENT_MAX_LINES + ' 行';

export const DiffComment = z.object({
  id,
  taskId: id,
  filePath: z.string().min(1).max(1000),
  ...anchor.shape,
  lineText: z.string().max(4000),
  patchHash: z.string().min(1).max(128),
  body: z.string().trim().min(1).max(4000),
  status: DiffCommentStatus,
  sentAt: ts.nullable(),
  sentMessageId: id.nullable(),
  createdAt: ts,
  updatedAt: ts,
  /** 相对于当前工作副本实际差异是否已过时（文件再次改动或原行内容/位置变化）。 */
  outdated: z.boolean().optional(),
  outdatedReason: z.string().nullable().optional(),
}).refine(validRange, rangeError);
export type DiffComment = z.infer<typeof DiffComment>;

export const DiffCommentList = z.object({
  items: z.array(DiffComment),
});
export type DiffCommentList = z.infer<typeof DiffCommentList>;

/** 仅在制作人展开单条意见时读取；公开范围无法核实时隐藏对应摘录。 */
export const DiffCommentComparison = z.object({
  original: z.string().max(4000).nullable(),
  current: z.string().max(4000).nullable(),
  reason: z.string().nullable(),
  outdated: z.boolean(),
  patchHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});
export type DiffCommentComparison = z.infer<typeof DiffCommentComparison>;

export const CreateDiffCommentBody = z.object({
  filePath: z.string().trim().min(1).max(1000),
  ...anchor.shape,
  lineText: z.string().max(4000).optional(),
  patchHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  body: z.string().trim().min(1, '请填写修改意见').max(4000),
}).strict().refine(
  (v) => (v.side === 'new' ? v.newLine !== null : v.oldLine !== null),
  '请指定有效的改动行号',
).refine(validRange, rangeError).refine(
  v => v.endLine === undefined || v.patchHash !== undefined,
  '多行意见需要当前差异版本，请刷新后重新选行',
);
export type CreateDiffCommentBody = z.infer<typeof CreateDiffCommentBody>;

export const DiffCommentVersionQuery = z.object({ expectedUpdatedAt: z.coerce.number().int().nonnegative().optional() });

export const PatchDiffCommentBody = z.object({
  expectedUpdatedAt: ts.optional(),
  body: z.string().trim().min(1).max(4000).optional(),
  status: z.enum(['draft', 'resolved']).optional(),
}).strict().refine(
  (v) => v.body !== undefined || v.status !== undefined,
  '请提供要修改的意见内容或状态',
);
export type PatchDiffCommentBody = z.infer<typeof PatchDiffCommentBody>;

export const SendDiffCommentsBody = z.object({
  commentIds: z.array(id).min(1).max(50).refine(ids => new Set(ids).size === ids.length, '请勿重复选择同一条意见').optional(),
  expectedVersions: z.record(id, ts).optional(),
  includeOutdated: z.boolean().default(false),
  note: z.string().trim().max(4000).optional(),
}).strict();
export type SendDiffCommentsBody = z.infer<typeof SendDiffCommentsBody>;

export const SendDiffCommentsResult = z.object({
  taskId: id,
  messageId: id,
  sentIds: z.array(id),
  skippedOutdatedIds: z.array(id),
});
export type SendDiffCommentsResult = z.infer<typeof SendDiffCommentsResult>;

/** 预览所选意见时绑定制作人看到的版本，返回值可直接预览和复制。 */
export const REVIEW_SUMMARY_MAX_ITEMS = 50;
export const REVIEW_SUMMARY_MAX_BYTES = 64 * 1024;
export const ReviewSummaryRequest = z.object({
  items: z.array(z.object({ id, updatedAt: ts }).strict()).min(1).max(REVIEW_SUMMARY_MAX_ITEMS)
    .refine(items => new Set(items.map(item => item.id)).size === items.length, '请勿重复选择同一条意见'),
}).strict();
export type ReviewSummaryRequest = z.infer<typeof ReviewSummaryRequest>;
export const ReviewSummaryPreview = z.object({ text: z.string().min(1).max(REVIEW_SUMMARY_MAX_BYTES) }).strict();
export type ReviewSummaryPreview = z.infer<typeof ReviewSummaryPreview>;

const attentionFields = z.object({
  id: z.string().min(1).max(160),
  roomId: id.nullable(),
  approvalId: id.nullable(),
  questionId: id.optional(),
  roundId: id.optional(),
  roleName: z.string().nullable(),
  taskTitle: z.string(),
  summary: z.string(),
  createdAt: ts,
});
export const AttentionItem = z.union([
  attentionFields.extend({ kind: z.enum(['approval', 'room_question']), taskId: id }),
  attentionFields.extend({ kind: z.literal('automation'), taskId: z.null(), projectId: id, ruleId: id, runId: id }),
]);
export type AttentionItem = z.infer<typeof AttentionItem>;

export const AttentionSummary = z.object({
  items: z.array(AttentionItem),
  approvalCount: z.number().int().nonnegative(),
  questionCount: z.number().int().nonnegative(),
});
export type AttentionSummary = z.infer<typeof AttentionSummary>;
