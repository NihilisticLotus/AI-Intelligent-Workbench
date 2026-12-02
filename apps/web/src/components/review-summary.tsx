import { useRef, useState } from 'react';
import { REVIEW_SUMMARY_MAX_ITEMS, ReviewSummaryPreview, type DiffComment } from '@aic/protocol';
import { platform } from '../platform';
import { api } from '../state/app';
import { Dialog, formatApiError } from './ui';

type Props = { taskId: string; comments: readonly DiffComment[]; onRefresh: () => void };

export function ReviewSummary(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="btn sm" onClick={() => setOpen(true)}>导出意见摘要</button>
    {open && <SummaryDialog key={props.taskId} {...props} close={() => setOpen(false)} />}
  </>;
}

function SummaryDialog({ taskId, comments, onRefresh, close }: Props & { close: () => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ key: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const output = useRef<HTMLTextAreaElement>(null);
  const selected = comments.filter(c => ids.includes(c.id));
  const items = selected.map(c => ({ id: c.id, updatedAt: c.updatedAt }));
  const key = JSON.stringify(selected.map(c => [c.id, c.updatedAt, c.outdated, c.filePath]));
  const text = preview?.key === key ? preview.text : null;

  async function generate() {
    setBusy(true); setError(''); setNotice(''); setPreview(null);
    try {
      const result = await api.request('POST', '/tasks/' + encodeURIComponent(taskId) + '/diff-comments/preview',
        { body: { items }, parse: ReviewSummaryPreview });
      setPreview({ key, text: result.text });
    } catch (e) { setError(formatApiError(e)); }
    finally { setBusy(false); }
  }

  async function copy() {
    if (!text) return;
    if (await platform.copyText(text)) { setNotice('已复制这份摘要。'); return; }
    output.current?.focus();
    output.current?.select();
    setNotice('已选中摘要，请使用系统的复制操作。');
  }

  return <Dialog title="导出意见摘要" onClose={close} className="review-summary-dialog"
    footer={<>
      <button type="button" className="btn" onClick={close}>关闭摘要</button>
      {text ? <button type="button" className="btn primary" onClick={() => void copy()}>复制摘要</button>
        : <button type="button" className="btn primary" disabled={busy || !items.length} onClick={() => void generate()}>{busy ? '正在生成…' : '预览摘要'}</button>}
    </>}>
    {!text ? <fieldset className="review-summary-options" disabled={busy}>
      <legend>选择要导出的意见（{items.length}/{REVIEW_SUMMARY_MAX_ITEMS}）</legend>
      {comments.map(c => {
        const first = c.side === 'old' ? c.oldLine : c.newLine;
        return <label key={c.id}><input type="checkbox" checked={ids.includes(c.id)}
          disabled={!ids.includes(c.id) && items.length >= REVIEW_SUMMARY_MAX_ITEMS}
          onChange={e => { setPreview(null); setError(''); setNotice(''); setIds(e.target.checked ? [...items.map(i => i.id), c.id] : ids.filter(id => id !== c.id)); }} />
          <span>{c.filePath} · {c.side === 'old' ? '原行' : '新行'} {first}{c.endLine ? ' 至 ' + c.endLine : ''}<small>{c.body.slice(0, 80)}</small></span>
        </label>;
      })}
    </fieldset> : <>
      <label>可复制的脱敏摘要<textarea ref={output} className="textarea" readOnly rows={10} value={text} /></label>
      <button type="button" className="btn sm" onClick={() => { setPreview(null); setNotice(''); }}>重新选择意见</button>
    </>}
    {error && <p role="alert">{error} <button type="button" className="btn sm" onClick={() => { setError(''); onRefresh(); }}>刷新意见</button></p>}
    {notice && text && <p role="status">{notice}</p>}
  </Dialog>;
}
