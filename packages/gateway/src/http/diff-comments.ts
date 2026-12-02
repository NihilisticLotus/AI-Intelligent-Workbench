// Diff 行级评审意见与「待你决定」聚合路由（全部走 /api/v1，受统一设备令牌与 Host/Origin 校验保护）。
import { Hono } from 'hono';
import { DiffCommentVersionQuery, CreateDiffCommentBody, PatchDiffCommentBody, ReviewSummaryRequest, SendDiffCommentsBody } from '@aic/protocol';
import type { Services } from '../services';
import { buildAttentionSummary, DiffComments } from '../diff-comments';
import { previewReviewSummary } from '../review-summary';
import { parseQuery, readBody, type Env } from './app';

export function diffCommentRoutes(s: Services) {
  const r = new Hono<Env>();
  const comments = new DiffComments(s);

  r.get('/attention', async (c) => c.json(await buildAttentionSummary(s)));

  r.get('/tasks/:id/diff-comments', async (c) =>
    c.json(await comments.list(c.req.param('id'), c.req.query('path') || undefined)),
  );
  r.get('/tasks/:id/diff-comments/:commentId/comparison', async c =>
    c.json(await comments.comparison(c.req.param('id'), c.req.param('commentId'))),
  );
  r.post('/tasks/:id/diff-comments', async (c) =>
    c.json(await comments.create(c.req.param('id'), await readBody(c, CreateDiffCommentBody)), 201),
  );
  r.patch('/tasks/:id/diff-comments/:commentId', async (c) =>
    c.json(await comments.patch(c.req.param('id'), c.req.param('commentId'), await readBody(c, PatchDiffCommentBody))),
  );
  r.delete('/tasks/:id/diff-comments/:commentId', (c) =>
    c.json(comments.remove(c.req.param('id'), c.req.param('commentId'), parseQuery(c, DiffCommentVersionQuery).expectedUpdatedAt)),
  );
  r.post('/tasks/:id/diff-comments/send', async (c) =>
    c.json(await comments.send(c.req.param('id'), await readBody(c, SendDiffCommentsBody)), 202),
  );
  r.post('/tasks/:id/diff-comments/preview', async c =>
    c.json(await previewReviewSummary(s, comments, c.req.param('id'), await readBody(c, ReviewSummaryRequest))),
  );

  return r;
}
