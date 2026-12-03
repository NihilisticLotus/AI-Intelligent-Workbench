import { useCallback, useEffect, useRef, useState } from 'react';
import type { AutomationRule } from '@aic/protocol';
import { automationApi } from '../api/automations';
import { toApiError } from '../api/http';
import { dateLabel, runRequest } from '../lib/automation-display';
import { attentionVersion, useApp, useRemoteAccess } from '../state/app';
import { useStore } from '../state/store';
import { toast } from '../state/ui';
import { Dialog } from './ui';

export function TaskReminder({taskId}:{taskId:string}) {
  const [rules,setRules]=useState<AutomationRule[]>([]);
  const [now,setNow]=useState(Date.now);
  const [open,setOpen]=useState(false);
  const [minutes,setMinutes]=useState('30');
  const [error,setError]=useState('');
  const [readError,setReadError]=useState('');
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const serial=useRef(0);
  const remote=useRemoteAccess();
  const conn=useApp(s=>s.conn);
  const device=useApp(s=>s.hello?.device.id??'');
  const signal=useStore(attentionVersion,s=>s);
  const reload=useCallback(async()=>{
    const mine=++serial.current;
    try {
      const result=await automationApi.reminders(taskId);
      if(mine===serial.current){setRules(result.items.filter(r=>r.enabled));setReadError('');setNow(Date.now());}
    } catch(e) {if(mine===serial.current)setReadError(toApiError(e).message);}
  },[taskId]);
  useEffect(()=>{void reload();return ()=>{serial.current++;};},[reload,signal,conn]);
  useEffect(()=>{
    if(!rules.length)return;
    const timer=window.setInterval(()=>setNow(Date.now()),10000);
    return ()=>window.clearInterval(timer);
  },[rules.length]);
  const writable=!remote&&conn==='online'&&!busy;
  async function change(rule?:AutomationRule) {
    if(!writable||lock.current)return;
    const delay=Number(minutes);
    if(!rule && (!Number.isInteger(delay)||delay<1||delay>10080)){setError('回查时间须为 1 到 10080 分钟。');return;}
    lock.current=true;setBusy(true);setError('');
    try {
      if(rule) {await automationApi.toggle(rule,false);toast('已取消这次回查');}
      else {
        const request=runRequest(device,{id:taskId,revision:delay},'reminder');
        await automationApi.remind(taskId,delay,request.id);request.received();
        setOpen(false);toast('已安排回查');
      }
    } catch(e) {setError(toApiError(e).message);}
    finally {lock.current=false;setBusy(false);void reload();}
  }
  if(remote&&!rules.length&&!readError)return null;
  return <div className="au-reminder">
    {!remote && <button type="button" className="btn ghost sm" data-testid="reminder-open" disabled={!writable}
      onClick={()=>{setOpen(true);setError('');}}>稍后回查</button>}
    {rules.map(rule=>{
      if(rule.trigger.kind!=='once')return null;
      const remaining=Math.max(0,Math.ceil((rule.trigger.at-now)/60000));
      return <span key={rule.id} title={dateLabel(rule.trigger.at)}>{remaining ? remaining+' 分钟后回查' : '回查到时，等待结果'}
        {!remote && <button type="button" className="btn ghost sm" data-testid="reminder-cancel" disabled={!writable||!!readError}
          aria-label={'取消 '+dateLabel(rule.trigger.at)+' 的回查'} onClick={()=>void change(rule)}>取消回查</button>}</span>;
    })}
    {readError&&<span role="alert">{readError} <button type="button" className="btn sm" onClick={()=>void reload()}>重读回查</button></span>}
    {error&&!open&&<span role="alert">{error}</span>}
    {open&&<Dialog title="稍后回查这项任务" onClose={()=>{if(!busy)setOpen(false);}} initialFocus="#au-delay"
      footer={<><button type="button" className="btn" disabled={busy} onClick={()=>setOpen(false)}>返回</button>
        <button type="submit" className="btn primary" form="au-remind-form" data-testid="reminder-submit" disabled={!writable}>安排回查</button></>}>
      <form id="au-remind-form" className="au-form" onSubmit={e=>{e.preventDefault();void change();}}>
        <label>多少分钟后回查<input required type="number" id="au-delay" min={1} max={10080} value={minutes} onChange={e=>setMinutes(e.target.value)}/></label>
        <p className="hint">到时读取任务状态，结果保存在自动化的运行记录中。</p>
        {error&&<p role="alert" className="au-error">{error}</p>}
      </form>
    </Dialog>}
  </div>;
}
