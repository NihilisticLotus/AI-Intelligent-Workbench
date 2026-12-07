import { useState } from 'react';
import { FeatureKey, Role, Room, type RoomTurn, type Task } from '@aic/protocol';
import { api, putTask, roomQuestionTarget, useApp, useRemoteAccess } from '../state/app';
import { useStore } from '../state/store';
import { TeamWorkPanel } from './room-work';
import { navigate } from '../state/ui';
import { setPref } from '../state/prefs';
import { openChanges } from '../state/details';
import { taskStatusLabel } from '../lib/format';
import { Dialog, formatApiError } from './ui';
import { ApprovalCard } from './Chat';
import { Composer } from './Composer';
import { Feedback, learningRequest, useLearningAction, useLearningRead } from './learning-controls';
import type { ComponentProps, ReactNode } from 'react';
import { RoomRoundContent, useRoomHistory } from './room-history';
import './rooms.css';

export function CreateRoomButton({projectId}:{projectId:string}) {
  const [open,setOpen]=useState(false);
  const remote=useRemoteAccess();
  return <><button type="button" className="btn" disabled={!projectId || remote} onClick={()=>setOpen(true)}>新建讨论室</button>
    {open && <RoomForm projectId={projectId} close={()=>setOpen(false)}/>}</>;
}
function RoomForm({projectId,close}:{projectId:string;close:()=>void}) {
  const roles=useLearningRead(()=>learningRequest('GET','/roles',Role.array()),'room-roles');
  const [title,setTitle]=useState(''),[ids,setIds]=useState<string[]>([]),[lead,setLead]=useState(''),[permission,setPermission]=useState('ask');
  const action=useLearningAction(),available=roles.state?.filter(r=>r.enabled)??[];
  const leadId=ids.includes(lead)?lead:ids[0];
  return <Dialog title="新建讨论室" className="learning-form" onClose={close} initialFocus="#room-title" footer={<button className="btn primary"
    disabled={action.disabled||!title.trim()||ids.length<2} onClick={()=>action.run(async()=>{
      const room=await api.request('POST','/rooms',{parse:Room,body:{title,projectId,roleIds:ids,leadId,permission}});
      putTask(await api.task(room.taskId));close();navigate({page:'task',taskId:room.taskId});
    })}>创建讨论室</button>}>
    <label className="field">讨论室名称<input id="room-title" maxLength={100} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <fieldset><legend>参与岗位（选 2 至 5 个）</legend>{available.map(r=><label className="room-check" key={r.id}>
      <input type="checkbox" checked={ids.includes(r.id)} disabled={!ids.includes(r.id)&&ids.length>=5} onChange={e=>setIds(e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id))}/>{r.name}</label>)}
      {roles.state&&available.length<2&&<p>请先在「常驻岗位」中启用至少两个岗位。</p>}</fieldset>
    <label className="field">主理人<select value={leadId??''} onChange={e=>setLead(e.target.value)}>{ids.map(id=><option key={id} value={id}>{available.find(r=>r.id===id)?.name}</option>)}</select></label>
    <label className="field">本室权限上限<select value={permission} onChange={e=>setPermission(e.target.value)}><option value="ask">需审批</option><option value="readonly">只读</option></select></label>
    <Feedback error={action.error||roles.error}/>
  </Dialog>;
}

export function RoomView({children,...props}:ComponentProps<typeof Composer>&{children?:ReactNode}) {
  const id=props.task.id, path='/tasks/'+encodeURIComponent(id)+'/room';
  const history=useRoomHistory(id),page=history.page,room=page?.room;
  const {error,setError,refresh}=history;
  const [mode,setMode]=useState<RoomTurn['mode']>('lead'),[split,setSplit]=useState(false),[target,setTarget]=useState('');
  const remote=useRemoteAccess();
  const approvals=useApp(s=>s.approvals), tasks=useApp(s=>s.tasks);
  const supportsWork=useApp(s=>!!s.hello?.features[FeatureKey.RoomWork]);
  const focus=useStore(roomQuestionTarget,value=>value?.roomId===id?value:null);
  const selectedRound=focus?.roundId??page?.current?.workRound;
  const running=page?.current?.workOpen || page?.current?.state==='running' || ['running','waiting','queued'].includes(props.task.status);
  const name=(id:string)=>room?.members.find(r=>r.id===id)?.name??'岗位';
  const stateLabel={running:'进行中',done:'已完成',paused:'待制作人处理',cancelled:'已停止'};
  return <><div className="room-history" aria-label="讨论记录" onScroll={history.remember} ref={history.ref}>
    <h2>讨论室</h2><p>{room?.members.map(m=>m.id===room.leadId?m.name+'（主理人）':m.name).join(' · ')}</p>
    {page?.before!=null && <button className="btn sm" disabled={history.busy} onClick={()=>void history.read('before')}>加载更早讨论</button>}
    {page?.entries.map(entry=><article className="room-round" key={entry.round.id} data-history-seq={entry.seq}><header><h3>{entry.round.text}</h3><span>{stateLabel[entry.round.state]}</span></header>
      <RoomRoundContent entry={entry} path={path} render={round=><>
      {round.posts.map((p,i)=><section key={i}><strong>{name(p.roleId)} · {p.kind==='summary'?'汇总':p.kind==='question'?'请示制作人':'发言'}</strong><p>{p.text||'本次没有新结论'}</p>{p.files.length>0&&<small>{p.files.join('、')}</small>}</section>)}
      {round.children.length>0&&<details><summary>子任务进度 · {round.children.filter(c=>['review','merged'].includes(c.status)).length}/{round.children.length}</summary>
        {round.children.map(c=><div className="room-child-row" key={c.taskId}>
          <button className="btn ghost" onClick={()=>{setPref('workView','chat');navigate({page:'task',taskId:c.taskId});}}>{name(c.roleId)} · {taskStatusLabel({status:c.status} as Task)[0]} · {c.title}</button>
          <button type="button" className="btn sm" onClick={()=>{setPref('workView','chat');openChanges(c.taskId,'');navigate({page:'task',taskId:c.taskId});}}>查看改动</button>
        </div>)}</details>}
      {round.note&&<p role="status">{round.note}</p>}
      </>}/>
      {supportsWork&&entry.team&&selectedRound!==entry.round.id&&<button className="btn sm" onClick={()=>roomQuestionTarget.set(()=>({roomId:id,roundId:entry.round.id}))}>查看本轮工作</button>}
      </article>)}
    {supportsWork&&selectedRound&&<TeamWorkPanel key={selectedRound} root={id} roundId={selectedRound} name={name} questionId={focus?.questionId}/>}
    {page?.after!=null && <div className="history-tools"><button className="btn sm" disabled={history.busy} onClick={()=>void history.read('after')}>加载较新讨论</button><button className="btn sm" onClick={()=>void history.read('latest')}>回到最新讨论</button></div>}
    {Object.values(approvals).filter(a=>a.status==='pending'&&tasks[a.taskId]?.roomId===id).map(a=><ApprovalCard key={a.id} task={tasks[a.taskId]!} approval={a} resolvedInLog={null}/>)}
    {error&&<p role="alert">{error} <button className="btn" onClick={refresh}>重试</button></p>}
  </div>{page?.current?.state==='paused' && page.current.note && <div className="history-sync" role="status"><span>{page.current.note}</span>
    {page.after!==null && <button className="btn sm" onClick={()=>void history.read('latest')}>查看当前讨论</button>}</div>}
    <div className="room-options">{remote&&<p className="hint">发言规则和新一轮讨论请在电脑上设置。</p>}<label>发言规则 <select disabled={remote} value={mode} onChange={e=>setMode(e.target.value as RoomTurn['mode'])}>
    <option value="lead">主理人统筹</option><option value="mention">点名发言</option><option value="review">全员依次会审</option></select></label>
    {mode==='mention'&&<label>点名 <select disabled={remote} value={target||room?.leadId||''} onChange={e=>setTarget(e.target.value)}>{room?.members.map(m=><option value={m.id} key={m.id}>@{m.name}</option>)}</select></label>}
    {mode==='lead'&&<label><input type="checkbox" disabled={remote} checked={split} onChange={e=>setSplit(e.target.checked)}/> 主理人拆单</label>}
    {running&&<button className="btn" disabled={remote} onClick={()=>void api.request('POST',path+'/stop').then(refresh).catch(e=>setError(formatApiError(e)))}>停止讨论</button>}
  </div>{children}<Composer key={id} {...props} roomBlocked={!room||running||remote} sendRoom={async text=>{
    await api.request('POST',path,{query:{recent:1},parse:Room,body:{text,mode,split:mode==='lead'&&split,...(mode==='mention'?{targetId:target||room?.leadId}:{})}});
    roomQuestionTarget.set(target=>target?.roomId===id?null:target);
    await history.read('latest');refresh();
  }}/></>;
}
