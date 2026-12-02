import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { DIFF_COMMENT_MAX_LINES, type DiffComment, type DiffCommentComparison, type WorkspaceFileDiff } from '@aic/protocol';
import { parseWorkspaceDiff } from '../lib/workspace-diff';
import { reviewPageSize, reviewRows, selectReviewRange } from '../lib/review-lines';
import { api } from '../state/app';
import { readFileReviews, writeFileReview } from './file-review-marks';
import { ReviewDiff } from './review-diff';
import { ComparisonColumns, readQuoteComparison, ReviewQuoteComparison } from './review-quote';

afterEach(() => vi.restoreAllMocks());

const patch = '@@ -3,5 +3,6 @@\n 甲\n-旧乙\n-旧丙\n+新乙\n+新丙\n+新丁\n 保留\n 原末\n@@ -91 +92 @@\n-另段\n+新段\n';
const lines = parseWorkspaceDiff(patch);
const props = { canComment:true, saving:false, composer:null, anchorIndex:null, commentRows:new Set<number>(),
  renderComments:()=>null, select:()=>{} };

it('并排对齐同一改动组，两侧保留补丁下标，短侧留空', () => {
  const rows = reviewRows(lines,true);
  expect(rows.slice(2,5)).toEqual([{old:2,new:4,meta:null},{old:3,new:5,meta:null},{old:null,new:6,meta:null}]);
  expect(rows[5]).toEqual({old:7,new:7,meta:null});
  expect(rows[7]).toEqual({old:null,new:null,meta:9});
  expect(reviewRows(lines,false)).toHaveLength(lines.length);
});

it('双向选区按首行发出，跳过另一侧独有的行并拒绝跨侧、跨段和超限', () => {
  expect(selectReviewRange(lines,{index:7,side:'new'},{index:1,side:'new'})).toEqual({index:1,side:'new',endLine:7});
  expect(selectReviewRange(lines,{index:2,side:'old'},{index:7,side:'old'})).toEqual({index:2,side:'old',endLine:6});
  expect(selectReviewRange(lines,{index:2,side:'old'},{index:4,side:'new'})).toContain('同一侧');
  expect(selectReviewRange(lines,{index:7,side:'new'},{index:11,side:'new'})).toEqual(expect.any(String));
  expect(selectReviewRange(lines,{index:4,side:'new'},{index:4,side:'new'})).toEqual({index:4,side:'new'});
  const long = parseWorkspaceDiff('@@ -0,0 +1,101 @@\n' + '+x\n'.repeat(DIFF_COMMENT_MAX_LINES + 1));
  expect(selectReviewRange(long,{index:1,side:'new'},{index:DIFF_COMMENT_MAX_LINES,side:'new'})).toEqual({index:1,side:'new',endLine:DIFF_COMMENT_MAX_LINES});
  expect(selectReviewRange(long,{index:1,side:'new'},{index:DIFF_COMMENT_MAX_LINES + 1,side:'new'})).toContain('100');
});


it('首屏只渲染当前段，折叠上下文仍可找到带意见的行', () => {
  const many = parseWorkspaceDiff('@@ -1,4 +1,200 @@\n 第一行\n 中间复核行\n 最末行\n' + '+改动\n'.repeat(reviewPageSize) + '+稍后可见\n');
  const render = (commentRows: Set<number>) => renderToStaticMarkup(<ReviewDiff {...props} lines={many} commentRows={commentRows}/>);
  const initial = render(new Set());
  expect(initial).toContain('展开 1 行上下文');
  expect(initial).toContain('下一段');
  expect(initial).not.toContain('中间复核行');
  expect(initial).not.toContain('稍后可见');
  expect(render(new Set([2]))).toContain('中间复核行');
});

it('已阅操作通过统一客户端提交点选文件的完整补丁指纹', async () => {
  const request = vi.spyOn(api,'request').mockResolvedValue({});
  const body = { path:'配表.csv', patchHash:'a'.repeat(64), reviewed:true };
  await readFileReviews('t/a');
  await writeFileReview('t/a',body);
  expect(request.mock.calls.map(([method,path]) => [method,path])).toEqual([
    ['GET','/tasks/t%2Fa/changes/reviews'], ['PUT','/tasks/t%2Fa/changes/reviews'],
  ]);
  expect(request.mock.calls[1]?.[2]?.body).toEqual(body);
});

const comment: DiffComment = { id:'c', taskId:'t', side:'new', oldLine:null, newLine:1, lineKind:'add', lineText:'列表中的历史样例',
  filePath:'settings.txt', patchHash:'a', status:'draft', body:'请复核', sentAt:null, sentMessageId:null, createdAt:1, updatedAt:1 };
const diff: WorkspaceFileDiff = {file:{path:comment.filePath,status:'M',added:1,removed:1,tooLarge:false,binary:false,beforeSize:20,afterSize:20},
  patch:'工作副本原文', patchHash:'b'};

it('关闭对照时不请求摘录，读取按任务和意见寻址', async () => {
  const request = vi.spyOn(api,'request').mockResolvedValue({});
  const html = renderToStaticMarkup(<ReviewQuoteComparison comment={comment} diff={diff} label="新行 1" revision={0} refresh={()=>{}}/>);
  expect(html).toContain('对照引用与当前行');
  expect(html).not.toContain('列表中的历史样例');
  expect(html).not.toContain('工作副本原文');
  expect(request).not.toHaveBeenCalled();
  await readQuoteComparison('t/a','c b');
  expect(request.mock.calls[0]?.slice(0,2)).toEqual(['GET','/tasks/t%2Fa/diff-comments/c%20b/comparison']);
});

it('同版展示权威摘录，过期响应、受保护配置和无法复核的旧行不进入对照', () => {
  const value = { original:'当时 7', current:'当前 9', outdated:true,reason:null,patchHash:'b' };
  const render = (file:WorkspaceFileDiff, comparison:DiffCommentComparison) =>
    renderToStaticMarkup(<ComparisonColumns diff={file} value={comparison} label="新行 1" refresh={()=>{}}/>);
  expect(render(diff,value)).toContain('当时 7');
  expect(render(diff,value)).toContain('当前 9');
  expect(render({...diff,patchHash:'新版'},value)).not.toContain('当前 9');
  expect(render(diff,{...value,original:null,current:null,patchHash:null,reason:'当前内容受保护。'})).toContain('当前内容受保护');
  expect(render({...diff,reviewBlockedReason:'受保护文件'},value)).not.toContain('当时 7');
  expect(render({...diff,reviewBlockedReason:'受保护文件'},value)).not.toContain('当前 9');
  const hidden = render(diff,{...value,original:null,reason:'无法核对历史来源'});
  expect(hidden).toContain('原行内容已隐藏');
  expect(hidden).toContain('当前 9');
});
