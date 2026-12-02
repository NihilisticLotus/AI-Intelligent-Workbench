import './history.css';
import { useEffect, useRef, useState } from 'react';
import type { HistoryOversizedEvent } from '@aic/protocol';
import { readLongEvent, recheckApprovals, useApp } from '../state/app';
import { formatApiError } from './ui';

export function HistorySyncNotice() {
  const conn=useApp(s=>s.conn), sync=useApp(s=>s.approvalSync);
  if (conn==='online' && sync==='ready') return null;
  return <div className="history-sync" role="status">{conn!=='online' ? '正在等待同步，连接恢复后核对审批。' :
    sync==='error' ? <>审批状态读取失败。 <button className="btn sm" onClick={()=>void recheckApprovals()}>重新核对审批</button></> : '正在核对待审批状态…'}</div>;
}

export function LongEventButton({taskId,row}:{taskId:string;row:HistoryOversizedEvent}) {
  const [count,setCount]=useState<number|null>(null), [error,setError]=useState('');
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  const read=async()=>{
    const active=new AbortController();controller.current=active;setError('');setCount(0);
    try { await readLongEvent(taskId,row,active.signal,setCount); }
    catch(e){if (!active.signal.aborted) setError(formatApiError(e));}
    finally{if (!active.signal.aborted) setCount(null);}
  };
  return <div className="history-tools" data-history-seq={row.seq}><span>长记录 · {Math.ceil(row.payloadBytes/1024)} KiB</span>
    {count===null ? <button type="button" className="btn sm" onClick={()=>void read()}>读取长记录</button> :
      <><span role="status">已读取 {Math.round(100*count/row.payloadBytes)}%</span>
      <button className="btn sm" onClick={()=>{controller.current?.abort();setCount(null);}}>取消读取</button></>}
    {error&&<span role="alert">{error}</span>}</div>;
}
