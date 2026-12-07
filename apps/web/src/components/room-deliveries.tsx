import {useEffect,useState} from 'react';
import {RoomDeliveries,SelectedRoomDelivery} from '@aic/protocol';
import {api} from '../state/app';
import {formatApiError} from './ui';

const kinds={summary:'结论摘录',table:'配表改动',diff:'文件差异'};
type Job=RoomDeliveries['jobs'][number];
function deliveryStatus(job:Job){
  if(job.reviewed)return '已核对材料';
  if(!job.attemptId)return job.needs.length&&!job.inputs.length?'等待前置交付':'等待岗位交付';
  if(!job.current)return '交付材料不可读';
  if(!job.version)return '等待选用交付版本';
  return job.version===job.current?'已交付':'交付版本已变化';
}
function TaskLink({task,children}:{task:string;children:React.ReactNode}){
  return <a href={'#/t/'+encodeURIComponent(task)}>{children}</a>;
}
export function DeliveriesPanel({path,name,online,remote,version,canSelect,pending,onSelecting}:{path:string;name:(id:string)=>string;online:boolean;remote:boolean;version:number;canSelect:boolean;pending:string[];onSelecting:(busy:boolean)=>void}){
  const [data,setData]=useState<RoomDeliveries|null>(null),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
  const [saving,setSaving]=useState(false),[reading,setReading]=useState(false);
  useEffect(()=>{
    if(!online){
      setData(null);setReading(false);setError('');
      return;
    }
    let live=true;
    const timer=setTimeout(()=>{
      setReading(true);
      void api.request('GET',path+'/deliveries',{parse:RoomDeliveries}).then(result=>{
        if(live){setData(result);setError('');}
      }).catch(e=>{if(live){setData(null);setError(formatApiError(e));}}).finally(()=>{if(live)setReading(false);});
    },100);
    return ()=>{live=false;clearTimeout(timer);};
  },[path,online,version,refresh]);
  useEffect(()=>{
    const reload=()=>setRefresh(n=>n+1);
    window.addEventListener('focus',reload);return ()=>window.removeEventListener('focus',reload);
  },[]);
  async function select(job:Job){
    setSaving(true);onSelecting(true);
    try{await api.request('POST',path+'/deliveries/'+encodeURIComponent(job.key)+'/select',{
      parse:SelectedRoomDelivery,body:{attemptId:job.attemptId,previous:job.version,version:job.current}});
      setError('');
    }catch(e){setError(formatApiError(e));}finally{setSaving(false);onSelecting(false);setRefresh(n=>n+1);}
  }
  const jobs=data?.jobs??[];
  const label=(key:string)=>{const job=jobs.find(j=>j.key===key);return job?name(job.roleId)+' · '+job.title:key;};
  return <section className="room-deliveries" aria-label="交付与依据">
    <header><h4>交付与依据</h4><button className="btn sm" disabled={!online||reading} onClick={()=>setRefresh(n=>n+1)}>刷新依据</button></header>
    {!online&&<p role="status">连接恢复后可重新核对材料。</p>}
    {online&&!data&&!error&&<p role="status">正在核对交付依据…</p>}
    {error&&<p role="alert">{error}</p>}
    {jobs.map(job=><article key={job.key} className="room-delivery">
      <strong>{name(job.roleId)} · {job.title}</strong>
      {job.taskId&&pending.includes(job.taskId)&&jobs.some(j=>j.needs.includes(job.key))&&
        <p>此请示影响 {jobs.filter(j=>j.needs.includes(job.key)).map(j=>name(j.roleId)).join('、')}</p>}
      {job.needs.length>0&&<p>前置工作 · {job.needs.map(label).join('、')}</p>}
      <p>{deliveryStatus(job)}
        {job.outdated&&<strong> · 依据已更新或不可读</strong>}</p>
      <details onToggle={e=>{if(e.currentTarget.open)setRefresh(n=>n+1);}}>
        <summary>{job.needs.length?'查看依据':'查看交付'}</summary>
        {job.taskId&&<TaskLink task={job.taskId}>打开{name(job.roleId)}任务</TaskLink>}
        {online&&job.conclusion&&<p>当时的结论 · {job.conclusion}</p>}
        {job.inputs.map(input=>{
          const excerpt=job.excerpts.find(r=>r.key===input.key);
          return <div key={input.key}><TaskLink task={input.taskId}>{label(input.key)}</TaskLink>
            <p>{kinds[input.kind]} · 实收版本 <code title={input.version}>{input.version.slice(0,12)}</code></p>
            {online&&excerpt?<pre>{excerpt.text}</pre>:<p>当前无法打开这份原始材料。</p>}
          </div>;
        })}
        {job.attemptId&&<div><p>{job.file??kinds[job.kind]} · 选用版本 <code title={job.version??''}>{job.version?.slice(0,12)??'未选用'}</code></p>
          {online&&job.reason&&<p>{job.reason}</p>}
          {online&&job.current&&<>{job.version!==job.current&&<p>当前版本 <code title={job.current}>{job.current.slice(0,12)}</code></p>}
            {job.preview!==job.conclusion&&<pre>{job.preview}</pre>}</>}
          {canSelect&&!remote&&job.current&&job.current!==job.version&&<button className="btn sm" disabled={!online||reading||saving} onClick={()=>void select(job)}>选用当前版本</button>}
        </div>}
      </details>
    </article>)}
  </section>;
}
