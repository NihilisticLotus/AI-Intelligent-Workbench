import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { WorkspaceFileDiff, WorkspaceTurnChanges } from '@aic/protocol';
import { LatestTurnSummary, TableContents, UnavailableFileDiff } from './workspace-review';

it('最近完成轮明确列出改名和总量，截断清单没有回传或改写入口', () => {
  const summary: WorkspaceTurnChanges = {
    status: 'ready', messageId: 'm2', completedAt: 1, totalFiles: 3, added: 8, removed: 1, truncated: true,
    files: [{ path: 'audio.csv', oldPath: 'volume.csv', status: 'R', added: 7, removed: 1, binary: false, tooLarge: false, beforeSize: 10, afterSize: 20 }],
  };
  const html = renderToStaticMarkup(<LatestTurnSummary summary={summary} />);
  expect(html).toContain('本轮改动 · 3 个文件');
  expect(html).toContain('清单已截断，显示其中 1 个');
  expect(html).toContain('原路径：volume.csv');
  expect(html).toContain('audio.csv');
  expect(html).not.toContain('<button');
});

it('无对照基准与成功结束的空回合分别显示原因和空态', () => {
  const missing = renderToStaticMarkup(<LatestTurnSummary summary={{ status: 'unavailable', messageId: null, reason: '缺少起点快照' }} />);
  const empty = renderToStaticMarkup(<LatestTurnSummary summary={{ status: 'ready', messageId: 'm2', completedAt: 1, files: [], totalFiles: 0, added: 0, removed: 0, truncated: false }} />);
  expect(missing).toContain('缺少起点快照');
  expect(missing).not.toContain('没有文件改动');
  expect(empty).toContain('这一轮没有文件改动');
});

it('配表保留首行、空值和多行单元格，公式和标记按文字显示', () => {
  const html = renderToStaticMarkup(<TableContents preview={{
    status: 'ready', path: '配表.tsv', truncated: true,
    rows: [['=1+2', '', '<a href="link">中文</a>'], ['第二行\n同一格']],
  }} />);
  expect(html).toContain('aria-label="配表内容"');
  expect(html).toContain('<td>=1+2</td><td></td><td>&lt;a');
  expect(html).toContain('第二行\n同一格');
  expect(html).not.toContain('<a ');
  expect(html).toContain('预览已截断');
  expect(html).toContain('scope="row"');
});

it('不可预览文件向制作人显示服务端原因，空表不会冒充读取失败', () => {
  const unavailable = renderToStaticMarkup(<TableContents preview={{ status: 'unavailable', path: '配表.csv', reason: '文件超过预览上限' }} />);
  const empty = renderToStaticMarkup(<TableContents preview={{ status: 'ready', path: '配表.csv', rows: [], truncated: false }} />);
  expect(unavailable).toContain('文件超过预览上限');
  expect(unavailable).not.toContain('<table');
  expect(empty).toContain('配表为空');
});

it('受保护配表的差异显示隐藏原因，普通二进制和大文件仍能区分', () => {
  const diff: WorkspaceFileDiff = {
    file: { path: 'balance.csv', status: 'M', added: 1, removed: 1, binary: false, tooLarge: false, beforeSize: 32, afterSize: 64 },
    patch: null,
  };
  const reason = '配表含有受保护内容，已隐藏文本差异。';
  const protectedText = renderToStaticMarkup(<UnavailableFileDiff diff={{ ...diff, hiddenReason: reason }} />);
  expect(protectedText).toContain(reason);
  expect(protectedText).not.toContain('二进制');
  expect(renderToStaticMarkup(<UnavailableFileDiff diff={{ ...diff, file: { ...diff.file, binary: true } }} />)).toContain('二进制文件');
  expect(renderToStaticMarkup(<UnavailableFileDiff diff={{ ...diff, file: { ...diff.file, tooLarge: true } }} />)).toContain('文件过大');
});
