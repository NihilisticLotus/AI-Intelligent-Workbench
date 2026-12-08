import { useState } from 'react';
import { BriefItem, BriefReadResult, FeatureKey } from '@aic/protocol';
import { api, attentionVersion, openAttentionItem, useApp } from '../state/app';
import { openAutomationRun, openDelivery } from '../state/automation-navigation';
import { isBriefQuiet, setBriefQuiet } from '../state/brief-notices';
import { useStore } from '../state/store';
import { useLearningRead } from './learning-controls';
import { dateLabel } from '../lib/automation-display';
import { toApiError } from '../api/http';

export function AwayBrief() {
  const device=useApp(s=>s.hello?.features[FeatureKey.WebhookBrief]?s.hello.device.id:'');
  return device?<Brief key={device} device={device}/>:null;
}
function Brief({device}:{device:string}) {
  const projects=useApp(s=>s.projects), conn=useApp(s=>s.conn);
  const refresh=useStore(attentionVersion,v=>v);
  const list=useLearningRead(()=>api.request('GET','/brief',{parse:BriefItem.array()}),device+conn,refresh);
  const [quiet,setQuiet]=useState(()=>isBriefQuiet(device));
  const [error,setError]=useState(''),[all,showAll]=useState(false);
  const entries=list.state??[];
  async function mark(item:BriefItem) {
    setError('');
    const result=await api.request('POST','/brief/read',{body:{key:item.key,version:item.version},parse:BriefReadResult});
    list.reload();
    if(result.marked===false) setError('这条简报已有更新，请查看最新记录。');
  }
  async function open(item:BriefItem) {
    setError('');
    try {
      await mark(item);
      const t=item.target;
      if(t.kind==='delivery') openDelivery(t.projectId,t.hookId,t.groupId);
      else if(t.kind==='run') openAutomationRun(t.projectId,t.ruleId,t.runId);
      else openAttentionItem(t.item);
    } catch(e){setError(toApiError(e).message);}
  }
  return <details className="away-brief" open><summary>无人值守简报 · {entries.filter(e=>e.pending).length} 项待决定</summary>
    <div className="au-buttons"><label><input type="checkbox" checked={quiet} onChange={e=>{setQuiet(e.target.checked);setBriefQuiet(device,e.target.checked);}}/>静默本设备的待办提醒</label>
      <button className="btn sm" onClick={list.reload}>刷新简报</button></div>
    {(error||list.error)&&<p role="alert">{error||list.error}</p>}
    {list.state && !entries.length && <p>尚无待办或后台运行结果。</p>}
    <ol className="au-runs">{(all?entries:entries.slice(0,8)).map(e=><li key={e.key} data-notice={e.key}>
      <strong>{e.title}</strong> · {e.projectName??projects.find(p=>p.id===e.projectId)?.name??'项目'} · {dateLabel(e.at)}
      <p>{e.pending?'待决定':'运行记录'} · {e.summary}{e.target.kind==='delivery'?' · '+e.count+' 笔投递':''} · {e.read?'本设备已读':'未读'}</p>
      <div className="au-buttons"><button className="btn sm" onClick={()=>void open(e)}>{e.pending?'前往处理':'查看记录'}</button>
        {!e.read&&<button className="btn sm" onClick={()=>void mark(e).catch(err=>setError(toApiError(err).message))}>标为已读</button>}</div></li>)}</ol>
    {entries.length>8&&<button className="btn sm" onClick={()=>showAll(!all)}>{all?'收起更多记录':'显示全部记录'}</button>}</details>;
}
