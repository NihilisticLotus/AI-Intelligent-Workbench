import { expect, it } from 'vitest';
import {
  AttentionSummary,
  CreateDiffCommentBody,
  PatchDiffCommentBody,
  SendDiffCommentsBody,
} from './diff-comments';

it('CreateDiffCommentBody 按侧别校验行号并拒绝空白意见或额外字段', () => {
  expect(
    CreateDiffCommentBody.safeParse({
      filePath: 'src/jump.ts',
      side: 'new',
      oldLine: null,
      newLine: 12,
      lineKind: 'add',
      lineText: 'const gravity = 9.8;',
      body: '重力系数改高一点',
    }).success,
  ).toBe(true);

  expect(
    CreateDiffCommentBody.safeParse({
      filePath: 'src/jump.ts',
      side: 'new',
      oldLine: 10,
      newLine: null,
      lineKind: 'add',
      lineText: 'x',
      body: '缺少新行号',
    }).success,
  ).toBe(false);

  expect(
    CreateDiffCommentBody.safeParse({
      filePath: 'src/jump.ts',
      side: 'old',
      oldLine: 5,
      newLine: null,
      lineKind: 'remove',
      lineText: 'old',
      body: '   ',
    }).success,
  ).toBe(false);

  expect(
    CreateDiffCommentBody.safeParse({
      filePath: 'src/jump.ts',
      side: 'new',
      oldLine: null,
      newLine: 1,
      lineKind: 'add',
      lineText: 'a',
      body: 'ok',
      extra: true,
    }).success,
  ).toBe(false);
});

it('PatchDiffCommentBody、SendDiffCommentsBody 与 AttentionSummary 校验边界', () => {
  expect(PatchDiffCommentBody.safeParse({}).success).toBe(false);
  expect(PatchDiffCommentBody.safeParse({ status: 'resolved' }).success).toBe(true);
  expect(SendDiffCommentsBody.parse({}).includeOutdated).toBe(false);
  expect(
    AttentionSummary.parse({
      items: [
        {
          id: 'approval:a1',
          kind: 'approval',
          taskId: 't1',
          roomId: 'r1',
          approvalId: 'a1',
          roleName: '数值设计',
          taskTitle: '调整跳跃手感',
          summary: '允许写入 jump.txt',
          createdAt: 100,
        },
      ],
      approvalCount: 1,
      questionCount: 0,
    }).approvalCount,
  ).toBe(1);
});
