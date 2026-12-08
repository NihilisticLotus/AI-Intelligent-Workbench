import { useEffect, useRef, useState } from 'react';
import { FeatureKey, RoomWork, RoomReceipt } from '@aic/protocol';
import { api, roomWorkVersion, useApp, useRemoteAccess } from '../state/app';
import { useStore } from '../state/store';
import { newOpId } from '../lib/ids';
import { formatApiError } from './ui';
import { DeliveriesPanel } from './room-deliveries';

type Question=RoomWork['questions'][number];
const states={ready:'等待续办',running:'执行中',done:'已完成',question:'等待答复',blocked:'待核对后继续',unknown:'执行结果待核对',cancelled:'已停止',failed:'执行未完成'};

function QuestionCard({q,path,name,online,reload,focus}:{q:Question;path:string;name:string;online:boolean;reload:()=>void;focus:boolean}){
  const [value,setValue]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const form=useRef<HTMLFormElement>(null), submission=useRef<{value:string;id:string}|null>(null);
  useEffect(()=>{if(focus){form.current?.scrollIntoView({block:'center'});form.current?.focus({preventScroll:true});}},[focus]);
  const pending=q.state==='pending';
  return <form className="room-question" data-notice={'room_question:'+q.id} ref={form} tabIndex={-1} aria-label={name+'的请示'} onSubmit={async e=>{
    e.preventDefault();
    if(!online||busy||!value.trim()||!pending)return;
    if(submission.current?.value!==value)submission.current={value,id:newOpId()};
    setBusy(true);setError('');
    try{
      await api.request('POST',path+'/questions/'+encodeURIComponent(q.id)+'/answer',{parse:RoomReceipt,
        body:{requestId:submission.current.id,revision:q.revision,...(q.options.length?{optionId:value}:{text:value})}});
      setValue('');reload();
    }catch(e){setError(formatApiError(e));reload();}finally{setBusy(false);}
  }}>
    <strong>{name} · 业务请示</strong><p>{q.text}</p>
    {pending?<><label>{q.options.length?'选择答复':'你的答复'}
      {q.options.length?<select disabled={busy} value={value} onChange={e=>setValue(e.target.value)}>
        <option value="">请选择</option>{q.options.map(o=><option value={o.id} key={o.id}>{o.label}</option>)}</select>:
        <textarea maxLength={8000} value={value} disabled={busy} onChange={e=>setValue(e.target.value)}/>}</label>
      <button type="submit" className="btn sm primary" disabled={!online||busy||!value.trim()}>{busy?'正在提交…':'提交答复'}</button>
      {!online&&<small>正在同步问题，草稿已保留</small>}</>:
      <><p role="status">{name} · {q.state==='answered'?'已答复 · '+q.answer:'请示已关闭'}</p>
      {value&&<p>本页草稿 · {q.options.find(o=>o.id===value)?.label??value}</p>}</>}
    {error&&<p role="alert">{error}</p>}
  </form>;
}

export function TeamWorkPanel({root,roundId,name,questionId}:{root:string;roundId:string;name:(role:string)=>string;questionId?:string}){
  const path='/tasks/'+encodeURIComponent(root)+'/room/rounds/'+encodeURIComponent(roundId);
  const supportsDeliveries=useApp(s=>!!s.hello?.features[FeatureKey.RoomDeliveries]);
  const version=useStore(roomWorkVersion,n=>n),conn=useApp(s=>s.conn),remote=useRemoteAccess();
  const [snapshot,setSnapshot]=useState<RoomWork|null>(null),[error,setError]=useState(''),[sync,setSync]=useState(false);
  const [refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false);
  const [before,setBefore]=useState<number>();
  const retry=useRef<{key:string;id:string}|null>(null);
  const reload=()=>setRefresh(n=>n+1);
  useEffect(()=>{
    let live=true;
    if(conn!=='online')setSync(false);
    if(conn==='online')void api.request('GET',path+'/work',{parse:RoomWork,query:{before,questionId}}).then(data=>{
      if(live){setSnapshot(data);setError('');setSync(true);}
    }).catch(e=>{if(live){setSync(false);setError(formatApiError(e));}});
    return ()=>{live=false;};
  },[conn,path,version,refresh,before,questionId]);
  const latest=new Map(snapshot?.attempts.map(a=>[a.taskId,a]));
  return <section className="team-work" aria-label="岗位工作清单"><h3>岗位工作清单</h3>
    {snapshot?.stopping&&<p role="status">{snapshot.attempts.some(a=>a.state==='unknown')?'停止结果待核对':'正在停止，等待活动岗位收尾'}</p>}
    {[...latest.values()].map(a=><div className="room-work-row" key={a.taskId}>
      <strong>{name(a.roleId)}</strong> · {states[a.state]} {a.reason&&<span>{a.reason}</span>}
      {snapshot?.open&&!snapshot.stopping&&(a.state==='blocked'||a.state==='failed')&&!remote&&<button className="btn sm" disabled={!sync||busy} onClick={async()=>{
        const key=a.id+'/'+a.revision;
        if(retry.current?.key!==key)retry.current={key,id:newOpId()};
        setBusy(true);
        try{await api.request('POST',path+'/work/'+encodeURIComponent(a.taskId)+'/resume',{parse:RoomReceipt,body:{requestId:retry.current.id,attemptId:a.id,revision:a.revision}});reload();}
        catch(e){setError(formatApiError(e));}finally{setBusy(false);}
      }}>继续此任务</button>}
    </div>)}
    {supportsDeliveries&&snapshot?.hasDeliveries&&<DeliveriesPanel key={path} path={path} name={name} remote={remote} online={sync&&conn==='online'} version={version} onSelecting={setBusy} pending={snapshot.questions.filter(q=>q.state==='pending').map(q=>q.taskId)} canSelect={!snapshot.stopping}/>}
    {snapshot?.questions.map(q=><QuestionCard key={q.id} q={q} path={path} name={name(q.roleId)} online={sync&&conn==='online'} reload={reload} focus={questionId===q.id}/>)}
    {snapshot?.before!=null&&<button className="btn sm" onClick={()=>setBefore(snapshot.before!)}>查看更早的答复</button>}
    {before!==undefined&&<button className="btn sm" onClick={()=>setBefore(undefined)}>回到最近答复</button>}
    {error&&<p role="alert">{error} <button className="btn sm" onClick={reload}>重新读取</button></p>}
  </section>;
}
