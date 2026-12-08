import { useCallback, useEffect, useRef, useState } from 'react';
import { FeatureKey, type AutomationRule, type AutomationRun } from '@aic/protocol';
import { automationApi } from '../api/automations';
import { toApiError } from '../api/http';
import { actions, dateLabel, runRequest, scheduleLabel, sources, statuses, upcomingRules } from '../lib/automation-display';
import { useApp, attentionVersion, useRemoteAccess } from '../state/app';
import { WebhooksPanel } from './webhooks-panel';
import { automationTarget, deliveryTarget } from '../state/automation-navigation';
import { useStore } from '../state/store';
import { setPref } from '../state/prefs';
import { toast } from '../state/ui';
import { Dialog } from '../components/ui';
import { AutomationEditor, NextTimes } from './automation-editor';
import './automations.css';

/** 更新中保留上一次结果，切换项目/规则交给带 key 的父组件清空整个视图。 */
function useListing<T>(read:()=>Promise<{items:T[];nextCursor:string|null}>, version:number|string) {
  const [data,setData]=useState<{read:typeof read;items:T[];nextCursor:string|null}|null>(null);
  const [failure,setFailure]=useState<{read:typeof read;message:string}|null>(null);
  const serial=useRef(0);
  const reload=useCallback(async()=>{
    const mine=++serial.current;
    try {
      const result=await read();
      if (mine===serial.current) {setData({read,...result});setFailure(null);}
    } catch(e) {if (mine===serial.current) setFailure({read,message:toApiError(e).message});}
  },[read]);
  useEffect(()=>{void reload();return ()=>{serial.current++;};},[reload,version]);
  return {items:data?.read===read?data.items:null, nextCursor:data?.read===read?data.nextCursor:null,
    error:failure?.read===read?failure.message:'',reload};
}

export function AutomationsPage() {
  const projects=useApp(s=>s.projects);
  const hasWebhooks=useApp(s=>!!s.hello?.features[FeatureKey.WebhookBrief]);
  const remote=useRemoteAccess();
  const conn=useApp(s=>s.conn);
  const target=useStore(automationTarget,s=>s);
  const delivery=useStore(deliveryTarget,s=>s);
  const [hookFocus,setHookFocus]=useState(delivery);
  const [external,setExternal]=useState(!!delivery);
  const [chosen,setChosen]=useState(delivery?.projectId??target?.projectId??'');
  useEffect(()=>{if(delivery){setChosen(delivery.projectId);setHookFocus(delivery);setExternal(true);deliveryTarget.set(()=>null);}},[delivery]);
  const [focus,setFocus]=useState(target);
  useEffect(()=>{
    if (!target) return;
    setChosen(target.projectId);setExternal(false);setFocus(target);
    automationTarget.set(current=>current===target?null:current);
  },[target]);
  const projectId=projects.find(p=>p.id===chosen)?.id ?? projects[0]?.id ?? '';
  return <main className="main">
    <header className="main-head"><h1>自动化</h1></header>
    <div className="content-scroll"><div className="page au-page">
      <div className="au-project"><label htmlFor="au-project">当前项目</label>
        <select id="au-project" data-testid="automation-project" value={projectId} disabled={!projects.length} onChange={e=>{
          setFocus(null);setChosen(e.target.value);
        }}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      {remote && <p className="au-notice">配对设备可查看规则与运行结果。请在电脑网页上试跑、启停和审批。</p>}
      {conn!=='online' && <p className="au-notice" role="status">正在等待工作台连接，自动同步后可继续操作。</p>}
      {hasWebhooks&&<div className="au-buttons au-tabs" role="group" aria-label="自动化类型"><button className="btn sm" aria-pressed={!external} onClick={()=>setExternal(false)}>定时与文件</button>
        <button className="btn sm" aria-pressed={external} onClick={()=>setExternal(true)}>外部通知（Webhook）</button></div>}
      {projectId && hasWebhooks && external ? <WebhooksPanel key={projectId} projectId={projectId} writable={!remote&&conn==='online'} focus={hookFocus?.projectId===projectId?hookFocus:null}/> : projectId ? <ProjectAutomations key={projectId} projectId={projectId} writable={!remote&&conn==='online'}
        focus={focus?.projectId===projectId?focus:null}/> : <div className="empty"><h3>还没有项目</h3><p>先在电脑的任务列表添加项目，就能为它安排巡检。</p></div>}
    </div></div>
  </main>;
}

function ProjectAutomations({projectId,writable,focus}:{projectId:string;writable:boolean;focus:{ruleId:string;runId:string}|null}) {
  const signal=useStore(attentionVersion,v=>v);
  const conn=useApp(s=>s.conn);
  const [archived,setArchived]=useState(false);
  const [chosen,setChosen]=useState('');
  const [editing,setEditing]=useState<'new'|'digest'|AutomationRule|null>(null);
  const [runFocus,setRunFocus]=useState<{runId:string}|null>(null);
  const focusedRule=runFocus?chosen:null;
  const read=useCallback(async()=>{
    const page=await automationApi.rules(projectId,archived);
    if(!focusedRule || archived || page.items.some(r=>r.id===focusedRule)) return page;
    // 简报里的运行可能在用户点击前刚刚归档，仍按原规则和运行 ID 定位。
    const history=await automationApi.rules(projectId,true);
    return history.items.some(r=>r.id===focusedRule)?history:page;
  },[projectId,archived,focusedRule]);
  const rules=useListing(read,signal+'-'+conn);
  const viewingArchive=archived || !!(runFocus && rules.items?.some(r=>r.id===chosen && r.archived));
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{if (focus) {setArchived(false);setChosen(focus.ruleId);setRunFocus(focus);}},[focus]);
  const items=rules.items?.filter(r=>r.archived===viewingArchive);
  const rule=items?.find(r=>r.id===chosen)??(chosen ? null : items?.[0]);
  const changed=()=>{setRefresh(v=>v+1);void rules.reload();};
  return <>
    <div className="au-heading"><h2>项目规则</h2>
      {writable && <div className="au-buttons"><button type="button" className="btn" onClick={()=>setEditing('digest')}>用每日复盘模板</button>
        <button type="button" className="btn primary" data-testid="automation-new" onClick={()=>setEditing('new')}>新建规则</button></div>}</div>
    <div className="au-buttons au-tabs" role="group" aria-label="规则状态">{[false,true].map(a=>
      <button type="button" className="btn sm" aria-pressed={a===viewingArchive} key={String(a)}
        onClick={()=>{setArchived(a);setChosen('');setRunFocus(null);}}>{a?'已归档':'当前规则'}</button>)}</div>
    {rules.error && <p className="au-error" role="alert">{rules.error} <button type="button" className="btn sm" onClick={()=>void rules.reload()}>重新读取</button></p>}
    {!items ? <p role="status">正在读取规则…</p> : items.length===0 ? <div className="empty"><h3>{viewingArchive?'没有已归档的规则':'这个项目还没有规则'}</h3>
      {!viewingArchive&&<p>可设置定时巡检，也可在策划表保存后检查项目。</p>}</div> : <>
      <div className="au-rule-list" role="group" aria-label="项目规则">
        {items.map(r=><button type="button" key={r.id} className="au-rule" aria-pressed={r.id===rule?.id} onClick={()=>{setChosen(r.id);setRunFocus(null);}}>
          <strong>{r.name}</strong><span>{scheduleLabel(r.trigger)}</span><span>{r.archived?'已归档':r.enabled?'已启用':r.previewed?'已暂停':'待试跑'}</span></button>)}
      </div>
      {!viewingArchive&&<ProjectAgenda rules={items} select={id=>{setChosen(id);setRunFocus(null);}}/>}
      {rule ? <AutomationRuleDetails key={rule.id} rule={rule} writable={writable&&!rules.error} version={signal+'-'+refresh+'-'+conn}
        focus={runFocus} edit={()=>setEditing(rule)} changed={changed} onArchive={()=>{setArchived(true);setRunFocus(null);}}/> : <p role="status">正在核对所选规则，请选择列表中的规则查看。</p>}
    </>}
    {editing && <AutomationEditor projectId={projectId} rule={typeof editing==='object'?editing:undefined} digest={editing==='digest'} online={writable}
      onClose={()=>setEditing(null)} onSaved={saved=>{setEditing(null);setArchived(false);setChosen(saved.id);setRunFocus(null);changed();toast('规则已保存，请先试跑');}}/>}
  </>;
}

function ProjectAgenda({rules,select}:{rules:AutomationRule[];select:(id:string)=>void}) {
  const scheduled=upcomingRules(rules);
  if (!scheduled.length) return null;
  return <details className="au-agenda"><summary>项目日程 · {scheduled.length} 条定时规则</summary>
    <ul>{scheduled.map(rule=><li key={rule.id}>
      <time dateTime={new Date(rule.nextAt).toISOString()}>{dateLabel(rule.nextAt)}</time>
      <button type="button" className="btn ghost sm" onClick={()=>select(rule.id)}>{rule.name}</button>
    </li>)}</ul></details>;
}

export function AutomationRuleDetails({rule,writable,focus,version,edit,changed,onArchive}:{rule:AutomationRule;writable:boolean;focus:{runId:string}|null;version:string;edit:()=>void;changed:()=>void;onArchive:()=>void}) {
  const device=useApp(s=>s.hello?.device.id??'');
  const tasks=useApp(s=>s.tasks);
  const [pages,setPages]=useState<string[]>([]);
  const cursor=pages.at(-1)??null;
  const read=useCallback(()=>automationApi.history(rule.id,cursor),[rule.id,cursor]);
  const history=useListing(read,version);
  const [specific,setSpecific]=useState<AutomationRun|null>(null);
  const [specificError,setSpecificError]=useState('');
  useEffect(()=>{
    setSpecific(null);setSpecificError('');
    if (!focus || cursor!==null) return;
    let live=true;
    automationApi.receipt(rule.id,focus.runId).then(receipt=>{
      if(live) setSpecific(receipt);
    },e=>{if(live)setSpecificError(toApiError(e).message);});
    return ()=>{live=false;};
  },[focus,cursor,rule.id,version]);
  const rows=history.items??[];
  const extra=cursor===null&&specific?.id===focus?.runId&&specific?.ruleId===rule.id ? specific:null;
  const receipts=extra&&!rows.some(r=>r.id===extra.id)?[extra,...rows]:rows;
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const [error,setError]=useState('');
  const [decision,setDecision]=useState<{run:AutomationRun;allow:boolean}|null>(null);
  const [archiveRevision,setArchiveRevision]=useState<number|null>(null);
  const rowRef=useRef<HTMLLIElement>(null);
  const targetId=focus && receipts.some(r=>r.id===focus.runId) ? focus.runId : null;
  useEffect(()=>{if (focus) setPages([]);},[focus]);
  useEffect(()=>{if (targetId) {rowRef.current?.scrollIntoView({block:'center'});rowRef.current?.focus({preventScroll:true});}},[targetId]);
  async function act(operation:()=>Promise<unknown>) {
    if(lock.current || !writable || rule.archived) return;
    lock.current=true;setBusy(true);setError('');
    try {await operation();} catch(e) {setError(toApiError(e).message);}
    finally {lock.current=false;setBusy(false);changed();}
  }
  async function run(mode:'preview'|'manual') {
    const request=runRequest(device,rule,mode);
    const receipt=await automationApi.run(rule,mode,request.id);
    request.received();toast(sources[receipt.source]+' · '+statuses[receipt.status]);
  }
  const zone='timeZone' in rule.trigger ? rule.trigger.timeZone : undefined;
  const relatedTask=rule.action.kind==='task_check' ? tasks[rule.action.taskId] : null;
  const readonly=!writable||busy;
  return <section className="au-details" aria-label="规则详情">
    <div className="au-heading"><h2>{rule.name}</h2><span className="au-state">{rule.archived?'已归档':rule.enabled?'已启用':rule.previewed?'已暂停':'待试跑'}</span></div>
    <dl className="au-summary"><div><dt>白名单动作</dt><dd>{actions[rule.action.kind]}{relatedTask && ' · '+relatedTask.title}</dd></div>
      <div><dt>触发方式</dt><dd>{scheduleLabel(rule.trigger)} {zone}</dd></div>
      <div><dt>下次运行</dt><dd>{rule.nextAt ? dateLabel(rule.nextAt,zone) : rule.enabled&&rule.trigger.kind==='files'?'等待文件变化':'尚未安排'}</dd></div>
      <div><dt>执行权限</dt><dd>{rule.action.kind==='memory_digest'?'每次写入建议前由电脑审批':'只读检查'}</dd></div>
      <div><dt>快速判断</dt><dd>{rule.triage==='always'?'每次处理':'仅有待处理事项时运行'}</dd></div>
      <div><dt>版本</dt><dd>第 {rule.revision} 版</dd></div>
    </dl>
    {!rule.archived&&<NextTimes trigger={rule.trigger} ruleId={rule.id} nextAt={rule.nextAt}/>}
    {writable&&!rule.archived&&<><div className="au-buttons">
      {rule.reminder ? rule.enabled&&<button type="button" className="btn" disabled={readonly} onClick={()=>void act(()=>automationApi.toggle(rule,false))}>取消回查</button> : <>
        <button type="button" className="btn" data-testid="automation-preview" disabled={readonly} onClick={()=>void act(()=>run('preview'))}>试跑</button>
        <button type="button" className="btn primary" role="switch" aria-checked={rule.enabled} data-testid={rule.enabled?'automation-pause':'automation-enable'}
          disabled={readonly || (!rule.enabled&&!rule.previewed)} onClick={()=>void act(()=>automationApi.toggle(rule,!rule.enabled))}>{rule.enabled?'暂停':'启用'}</button>
        <button type="button" className="btn" data-testid="automation-run" disabled={readonly||!rule.previewed} onClick={()=>void act(()=>run('manual'))}>立即运行一次</button>
        <button type="button" className="btn" disabled={readonly} onClick={edit}>编辑规则</button>
      </>}
      <button type="button" className="btn" disabled={readonly} onClick={()=>setArchiveRevision(rule.revision)}>归档规则</button>
    </div>{!rule.previewed&&<p className="hint">试跑只预览本版动作；核对记录后即可启用或手动运行。</p>}</>}
    {error && <p className="au-error" role="alert">{error}</p>}
    <div className="au-heading"><h3>运行记录</h3><button type="button" className="btn sm" onClick={()=>{changed();}}>刷新结果</button></div>
    <div data-testid="automation-runs">
      {history.error&&<p className="au-error" role="alert">{history.error}</p>}
      {specificError&&<p className="au-error" role="alert">{specificError}</p>}
      {history.items===null&&!receipts.length ? <p role="status">正在读取记录…</p> : !receipts.length ? <p className="hint">尚无运行记录。</p> :
      <ol className="au-runs">{receipts.map(r=><li data-notice={'automation:'+r.id} tabIndex={r.id===targetId?-1:undefined} ref={r.id===targetId?rowRef:undefined} key={r.id}>
        <div className="au-receipt"><strong>{sources[r.source]} · {statuses[r.status]}</strong><time dateTime={new Date(r.at).toISOString()}>{dateLabel(r.at)}</time></div>
        <p>{r.message}</p>
        {r.taskId&&<a href={'#/t/'+encodeURIComponent(r.taskId)} onClick={()=>setPref('workView','chat')}>打开任务</a>}
        {r.status==='pending'&&r.revision===rule.revision&&writable&&!rule.archived && <div className="au-buttons">
          <button type="button" disabled={readonly||!!history.error} className="btn primary" data-testid="automation-approve" onClick={()=>setDecision({run:r,allow:true})}>审批此动作</button>
          <button type="button" disabled={readonly||!!history.error} className="btn" data-testid="automation-reject" onClick={()=>setDecision({run:r,allow:false})}>拒绝此动作</button></div>}
      </li>)}</ol>}
      <div className="au-buttons">
        {pages.length>0&&<button type="button" className="btn sm" onClick={()=>setPages([])}>回到最新运行</button>}
        {pages.length>1&&<button type="button" className="btn sm" onClick={()=>setPages(p=>p.slice(0,-1))}>较新一页</button>}
        {history.nextCursor&&!pages.includes(history.nextCursor)&&<button type="button" className="btn sm"
          onClick={()=>{const next=history.nextCursor;if(next)setPages(p=>[...p,next]);}}>更早运行</button>}
      </div>
    </div>
    {archiveRevision!==null && <Dialog title="归档这条规则？" onClose={()=>setArchiveRevision(null)} footer={<>
      <button type="button" className="btn" onClick={()=>setArchiveRevision(null)}>取消</button>
      <button type="button" className="btn primary" disabled={readonly||rule.archived||archiveRevision!==rule.revision} onClick={()=>{
        setArchiveRevision(null);void act(async()=>{await automationApi.archive(rule,archiveRevision);onArchive();});
      }}>确认归档</button></>}>
      <p>「{rule.name}」将停止运行，待审批的动作会失效。可在「已归档」中查看旧账本。</p>
      {archiveRevision!==rule.revision&&<p role="alert">规则已在别处更新。请取消后重新核对新版本。</p>}
    </Dialog>}
    {decision && <Dialog title={decision.allow?'允许本次白名单动作？':'拒绝本次白名单动作？'} onClose={()=>setDecision(null)}
      footer={<><button type="button" className="btn" onClick={()=>setDecision(null)}>返回</button>
        <button type="button" className="btn primary" data-testid="automation-confirm-decision"
          disabled={readonly||decision.run.revision!==rule.revision||!receipts.some(r=>r.id===decision.run.id&&r.status==='pending')}
          onClick={()=>{const {run,allow}=decision;setDecision(null);void act(()=>automationApi.decide(run,allow));}}>{decision.allow?'允许这一次':'确认拒绝'}</button></>}>
      <p>{rule.name} · 第 {decision.run.revision} 版 · {dateLabel(decision.run.at)}</p>
      <p>{decision.run.message}</p><p className="hint">本次决定只适用于这一次运行。</p>
    </Dialog>}
  </section>;
}
