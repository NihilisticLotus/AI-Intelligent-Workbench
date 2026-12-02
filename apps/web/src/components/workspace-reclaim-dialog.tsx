import { useEffect, useRef, useState } from 'react';
import { WorkspaceReclaimList, WorkspaceReclaimPreview, WorkspaceReclaimResult } from '@aic/protocol';
import { api, putTask, useApp, useRemoteAccess } from '../state/app';
import { setPref } from '../state/prefs';
import { navigate } from '../state/ui';
import { Dialog, formatApiError } from './ui';

const reclaimPath = (id: string) => '/tasks/' + encodeURIComponent(id) + '/workspace/reclaim';
const stateLabels = { finished: '任务已结束', active: '任务在用，保留', unavailable: '无法核实，保留' };
type Checked = { option: WorkspaceReclaimList['items'][number]; preview?: WorkspaceReclaimPreview; message?: string };

export function WorkspaceReclaimDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const name = useApp(s => s.projects.find(p => p.id === projectId)?.name);
  const remote = useRemoteAccess();
  const online = useApp(s => s.conn === 'online');
  const [version, setVersion] = useState(0);
  const [list, setList] = useState<WorkspaceReclaimList | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [checked, setChecked] = useState<Checked[] | null>(null);
  const [busy, setBusy] = useState<'preview' | 'execute' | null>(null);
  const [finished, setFinished] = useState(false);
  const [results, setResults] = useState<Record<string, string>>({});
  const alive = useRef(true), running = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let live = true;
    setList(null); setError('');
    void api.request('GET', '/projects/' + encodeURIComponent(projectId) + '/workspace-reclaims', { parse: WorkspaceReclaimList })
      .then(data => { if (live) setList(data); })
      .catch(e => { if (live) setError(formatApiError(e)); });
    return () => { live = false; };
  }, [projectId, version]);
  function reload() {
    setList(null); setSelected([]); setChecked(null); setFinished(false); setResults({}); setVersion(v => v + 1);
  }
  async function preview() {
    if (!list || running.current) return;
    running.current = true; setBusy('preview'); setError('');
    try {
      const rows: Checked[] = [];
      for (const option of list.items.filter(item => selected.includes(item.taskId))) {
        if (!alive.current) return;
        try {
          const value = await api.request('GET', reclaimPath(option.taskId), { parse: WorkspaceReclaimPreview });
          rows.push({ option, preview: value });
        } catch (e) { rows.push({ option, message: formatApiError(e) }); }
      }
      if (alive.current) setChecked(rows);
    } finally { running.current = false; if (alive.current) setBusy(null); }
  }
  const ready = checked?.filter(row => row.preview?.status === 'ready' && row.preview.revision) ?? [];
  async function execute() {
    if (!ready.length || finished || running.current) return;
    running.current = true; setBusy('execute');
    try {
      for (const row of ready) {
        if (!alive.current) return;
        const id = row.option.taskId;
        let message: string;
        try {
          await api.request('POST', reclaimPath(id), { body: { revision: row.preview!.revision }, parse: WorkspaceReclaimResult });
          message = '已回收，任务历史保留';
          // 独立刷新详情，成功回执不受随后读请求失败影响。
          void api.task(id).then(putTask).catch(() => {});
        } catch (e) { message = formatApiError(e) + ' 请刷新清单核对。'; }
        if (alive.current) setResults(old => ({ ...old, [id]: message }));
      }
      if (alive.current) setFinished(true);
    } finally { running.current = false; if (alive.current) setBusy(null); }
  }
  function openTask(id: string) {
    onClose(); setPref('workView', 'chat'); navigate({ page: 'task', taskId: id });
  }

  return <Dialog title="工作副本回收" className="reclaim-dialog" onClose={() => { if (busy !== 'execute') onClose(); }}
    footer={<>
      <button className="btn" type="button" disabled={!!busy} onClick={onClose}>关闭</button>
      {checked || error ? <button className="btn" type="button" disabled={!!busy} onClick={reload}>刷新清单</button> : null}
      {!checked && <button className="btn primary" type="button" disabled={!!busy || !online || !list || !selected.length} onClick={() => void preview()}>{busy ? '正在核对…' : '预览回收'}</button>}
      {!!ready.length && !finished && <button type="button" className="btn danger" disabled={!!busy || !online} onClick={() => void execute()}>{busy === 'execute' ? (remote ? '等待电脑确认或回执…' : '正在回收…') : '确认回收（' + ready.length + '）'}</button>}
    </>}>
    <p className="d-note">{name} · {checked ? '执行时逐个复核。回收后保留对话，无法再用这份副本撤销合并或应用。' : '选择已结束任务的副本，先核对文件和占用情况。'}</p>
    {remote && <p className="d-note">在手机上发起回收后，需要在电脑上逐项确认。</p>}
    {!online && <p role="status">等待工作台连接后可继续。</p>}
    {error && <p role="alert">{error}</p>}
    {!list && !error && <p role="status">正在读取项目副本…</p>}
    {list && !list.items.length && <p>这个项目没有保留的工作副本。</p>}
    {list && !checked && <ul className="reclaim-list">{list.items.map(item => <li key={item.taskId}>
      <label><input type="checkbox" disabled={!!busy || item.state !== 'finished'} checked={selected.includes(item.taskId)}
        onChange={e => {const on = e.target.checked; setSelected(ids => on ? [...ids, item.taskId] : ids.filter(id => id !== item.taskId));}} />
        <span><strong>{item.title}</strong><small>{item.kind === 'copy' ? '复制副本' : 'Git 工作树'} · {stateLabels[item.state]}</small></span>
      </label><button className="btn sm" type="button" disabled={!!busy} onClick={() => openTask(item.taskId)}>查看任务</button>
    </li>)}</ul>}
    {checked && <ul className="reclaim-list" aria-label="逐项核对结果">{checked.map(row => <li key={row.option.taskId}><div>
      <strong>{row.option.title}</strong><small>{results[row.option.taskId] ?? row.message ?? row.preview?.reason}</small>
      {!!row.preview?.changedCount && <small>检测到 {row.preview.changedCount} 项变化</small>}
    </div></li>)}</ul>}
    {finished && <p role="status">本次回收已结束，请查看逐项结果。</p>}
  </Dialog>;
}

export function WorkspaceReclaimEntry({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className="btn" onClick={() => setOpen(true)}>查看与回收工作副本</button>
    {open && <WorkspaceReclaimDialog key={projectId} projectId={projectId} onClose={() => setOpen(false)} />}</>;
}
