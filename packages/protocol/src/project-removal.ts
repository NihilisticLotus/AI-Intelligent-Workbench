import { z } from 'zod';

const count = z.number().int().nonnegative();
const revision = z.string().regex(/^[a-f0-9]{64}$/);
export const ProjectRemovalPreview = z.object({
  projectId:z.string(), name:z.string(), taskCount:count, ruleCount:count, enabledCount:count,
  pendingCount:count, runCount:count, revision,
}).strict();
export type ProjectRemovalPreview = z.infer<typeof ProjectRemovalPreview>;
export const ProjectRemovalQuery = z.object({ revision:revision.optional() }).strict();

/** 手机、本机确认框和电脑审批共用同一份范围说明。 */
export function projectRemovalImpact(scope: ProjectRemovalPreview) {
  return `永久删除 ${scope.ruleCount} 条自动化规则（其中 ${scope.enabledCount} 条已启用）和 ${scope.runCount} 笔运行记录，${scope.pendingCount} 项待审批动作将失效。`;
}
