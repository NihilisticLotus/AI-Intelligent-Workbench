import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RoomHistoryPage, RoomSection, type Room } from '@aic/protocol';
import { api, useApp } from '../state/app';
import { captureReading, readPosition, restoreReading, savePosition } from '../state/reading-position';
import { formatApiError } from './ui';

type Entry=RoomHistoryPage['entries'][number];
export function useRoomHistory(id:string) {
  const device=useApp(s=>s.hello?.device.id??''),conn=useApp(s=>s.conn);
  const ref=useRef<HTMLDivElement>(null), position=useRef(readPosition(device,id+'/room'));
  const [page,setPage]=useState<RoomHistoryPage|null>(null), [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const readingPage=useRef(false),refreshing=useRef(false),lastConn=useRef(conn);
  const latest=useRef<RoomHistoryPage|null>(null), revision=useRef(0), mounted=useRef(false);
  const path='/tasks/'+encodeURIComponent(id)+'/room/history';
  const read=useCallback(async (mode:'refresh'|'before'|'after'|'latest')=>{
    if(mode==='refresh' && (readingPage.current || refreshing.current)) return;
    const old=latest.current;
    const anchor=!old && mode!=='latest' ? position.current?.seq : undefined;
    const side=mode==='before'||mode==='after'?mode:null;
    const cursor=side?old?.[side]:null;
    if (side && cursor==null) return;
    const start=++revision.current;
    readingPage.current=mode!=='refresh';refreshing.current=mode==='refresh';
    if(side && ref.current) position.current=captureReading(ref.current);
    if(mode==='latest'){position.current=null;savePosition(device,id+'/room',null);}
    if(mode!=='refresh') setBusy(true);
    try {
      let result:RoomHistoryPage;
      const query=side?{[side]:cursor}:anchor?{anchor}:{};
      try { result=await api.request('GET',path,{query,parse:RoomHistoryPage}); }
      catch(e){
        if(!anchor || !(e && typeof e==='object' && 'status' in e && e.status===404)) throw e;
        position.current=null;savePosition(device,id+'/room',null);
        result=await api.request('GET',path,{parse:RoomHistoryPage});
      }
      if (!mounted.current || start!==revision.current) return;
      if (old && mode!=='latest') {
        if(mode==='refresh' && old.after!==null){
          // 浏览旧页时保留阅读区间；最新轮次的状态仍用于下方的发言按钮。
          result={...old,room:result.room,current:result.current};
        } else if(side || result.entries.some(e=>old.entries.some(o=>o.seq===e.seq))) {
          const entries=new Map(old.entries.map(e=>[e.seq,e]));
          for(const entry of result.entries) entries.set(entry.seq,entry);
          result={...result,entries:[...entries.values()].sort((a,b)=>a.seq-b.seq),
            before:mode==='before'?result.before:old.before,after:mode==='before'?old.after:result.after};
        }
      }
      latest.current=result;setPage(result);setError('');
    } catch(e) {if(mounted.current&&start===revision.current)setError(formatApiError(e));}
    finally{if(mounted.current&&start===revision.current){readingPage.current=false;refreshing.current=false;setBusy(false);}}
  },[id,device,path]);
  useEffect(()=>{
    mounted.current=true;let live=true,timer:ReturnType<typeof setTimeout>;
    async function poll(){
      await read('refresh');
      if(live) timer=setTimeout(()=>void poll(),latest.current?.current?.state==='running'?550:4500);
    }
    void poll();
    return()=>{live=false;mounted.current=false;revision.current++;readingPage.current=false;refreshing.current=false;clearTimeout(timer);};
  },[read]);
  useEffect(()=>{
    if(lastConn.current!==conn && conn==='online') void read('refresh');
    lastConn.current=conn;
  },[conn,read]);
  useLayoutEffect(()=>{
    if(!page||!ref.current||ref.current.querySelector('.team-work :focus'))return;
    if(position.current) restoreReading(ref.current,position.current);
    else ref.current.scrollTop=ref.current.scrollHeight;
  },[page]);
  const remember=()=>{
    const el=ref.current;
    if(!el||!page)return;
    position.current=page.after===null && el.scrollHeight-el.scrollTop-el.clientHeight<48 ? null:captureReading(el);
    savePosition(device,id+'/room',position.current);
  };
  return {page,error,setError,busy,ref,remember,read,refresh:()=>void read('refresh')};
}

/** 已裁成小段的长会审，用户向后展开时保留先前已读的部分。 */
export function RoomRoundContent({entry,path,render}:{entry:Entry;path:string;render:(round:Room['rounds'][number])=>React.ReactNode}) {
  const [parts,setParts]=useState<RoomSection[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
  if(!entry.abbreviated) return <>{render(entry.round)}</>;
  const offset=parts.length?parts.at(-1)!.nextOffset:0;
  return <>{parts[0] && parts[0].round.text!==entry.round.text && <p>{parts[0].round.text}</p>}{parts.map((p,i)=><div key={i}>{render(p.round)}</div>)}
    {offset!==null&&<button className="btn sm" disabled={busy} onClick={async()=>{
      setBusy(true);try {
        const part=await api.request('GET',path+'/history/'+encodeURIComponent(entry.round.id)+'/section',{query:{offset,revision:parts[0]?.revision},parse:RoomSection});
        setParts(p=>[...p,part]);setError('');
      }catch(e){
        if(e && typeof e==='object' && 'status' in e && e.status===409){
          setParts([]);setError('本轮发言或子任务已更新，请重新展开本轮。');
        } else setError(formatApiError(e));
      }finally{setBusy(false);}
    }}>{busy?'正在读取…':parts.length?'展开下一段发言':'展开本轮'}</button>}
    {error&&<p role="alert">{error}</p>}</>;
}
