import { useEffect, useState } from 'react';
import { DeliveryReceipt, DeliveryRecord, HookCredential, Page, Role, Webhook } from '@aic/protocol';
import { api, attentionVersion, useApp } from '../state/app';
import { useStore } from '../state/store';
import { platform } from '../platform';
import { toast } from '../state/ui';
import { dateLabel } from '../lib/automation-display';
import { Dialog } from '../components/ui';
import { useLearningAction, useLearningRead } from '../components/learning-controls';

type Focus={hookId:string;groupId:string};
const path=(id:string)=>'/webhooks/'+encodeURIComponent(id);

export function WebhooksPanel({projectId,writable,focus}:{projectId:string;writable:boolean;focus:Focus|null}) {
  const refresh=useStore(attentionVersion,v=>v);
  const conn=useApp(s=>s.conn);
  const hooks=useLearningRead(()=>api.request('GET','/projects/'+encodeURIComponent(projectId)+'/webhooks',{parse:Webhook.array()}),projectId+conn,refresh);
  const roles=useLearningRead(()=>writable?api.request('GET','/learning/roles',{parse:Role.array()}):Promise.resolve([]),String(writable));
  const action=useLearningAction();
  const [selected,select]=useState(focus?.hookId??'');
  const [group,setGroup]=useState<string|null>(focus?.groupId??null);
  const [creating,create]=useState(false),[name,setName]=useState(''),[role,setRole]=useState(''),[merge,setMerge]=useState(false);
  const [credential,setCredential]=useState<{hookId:string;value:string}|null>(null);
  const [rotating,rotate]=useState<Webhook|null>(null),[showSecret,setShowSecret]=useState(false);
  const hook=hooks.state?.find(h=>h.id===selected)??(!selected?hooks.state?.[0]:undefined);
  useEffect(()=>{if(focus){select(focus.hookId);setGroup(focus.groupId);}},[focus]);
  async function copy(value:string) {
    toast(await platform.copyText(value)?'已复制':'浏览器未允许复制，请选中文本复制');
  }
  const disabled=!writable||action.disabled;
  return <section className="hook-panel"><div className="au-heading"><h2>外部通知</h2>
    {writable&&<button className="btn primary" onClick={()=>{create(true);setCredential(null);}}>新建本地钩子</button>}</div>
    {hooks.error&&<p role="alert">{hooks.error} <button className="btn sm" onClick={hooks.reload}>重试</button></p>}
    {action.error&&<p role="alert">{action.error}</p>}
    {hooks.state?.length===0&&<p className="hint">尚未设置本机构建通知。</p>}
    <div className="au-rule-list">{hooks.state?.map(h=><button key={h.id} className="au-rule" aria-pressed={hook?.id===h.id}
      onClick={()=>{select(h.id);setGroup(null);setCredential(null);}}><strong>{h.name}</strong><span>{h.retired?'所属岗位已移除':h.enabled?'已启用':'已停用'}</span></button>)}</div>
    {selected && hooks.state && !hook && <p role="status">此钩子已移除。</p>}
    {hook&&<><h3>{hook.name}</h3>
      {writable&&!hook.retired&&<><label>本机回调地址<input className="input" readOnly value={hook.url}/></label>
        <div className="au-buttons"><button className="btn sm" onClick={()=>void copy(hook.url)}>复制回调地址</button>
        <button className="btn sm" disabled={disabled} onClick={()=>rotate(hook)}>重置密钥</button>
        <button className="btn sm" disabled={disabled} onClick={()=>void action.run(async()=>{
          await api.request('POST',path(hook.id)+'/enabled',{body:{revision:hook.revision,enabled:!hook.enabled},parse:Webhook});hooks.reload();
        })}>{hook.enabled?'停用钩子':'启用钩子'}</button>
        <button className="btn primary sm" disabled={disabled||!hook.enabled} onClick={()=>void action.run(async()=>{
          const receipt=await api.request('POST',path(hook.id)+'/simulate',{parse:DeliveryReceipt});setGroup(null);hooks.reload();
          toast(receipt.status==='accepted'?'测试通知已受理':'已达额度，已记录本次投递');
        })}>发送模拟测试通知</button></div>
        <details><summary>打包机投递格式</summary><p>向回调地址发送 POST。使用 Bearer 密钥，或用密钥对原始正文计算 HMAC-SHA256，在 X-Hub-Signature-256 中填写 sha256= 加十六进制签名。</p>
        <p>JSON 的 deliveryId 标识一次投递，重试须保留正文。可填 buildKey 和 status（queued、running、success、failed、cancelled）。纯文本默认按正文去重。每分钟最多 30 次，单次最多 64 KB。</p></details></>}
      <DeliveryHistory key={hook.id+String(group)} hook={hook} group={group} clear={()=>setGroup(null)} version={refresh+conn}/>
    </>}
    {creating&&writable&&<Dialog title="新建本地钩子" onClose={()=>create(false)}><form className="au-form" onSubmit={e=>{
      e.preventDefault();void action.run(async()=>{
        const saved=await api.request('POST','/webhooks',{body:{projectId,name,roleId:role||null,mergeBuilds:merge},parse:HookCredential});
        select(saved.hook.id);setGroup(null);setCredential({hookId:saved.hook.id,value:saved.secret});setName('');create(false);hooks.reload();
      });
    }}><label>钩子名称<input className="input" required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label>所属岗位<select value={role} onChange={e=>setRole(e.target.value)}><option value="">仅关联项目</option>{roles.state?.filter(r=>r.enabled).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    {roles.error&&<p role="alert">{roles.error}</p>}
    <label><input type="checkbox" checked={merge} onChange={e=>setMerge(e.target.checked)}/>合并五分钟内同一构建键的进度</label>
    {action.error&&<p role="alert">{action.error}</p>}<button className="btn primary" disabled={disabled||!name.trim()}>创建钩子</button></form></Dialog>}
    {rotating&&writable&&<Dialog title="重置钩子密钥" onClose={()=>rotate(null)}><p>重置后，使用旧密钥的打包机将无法投递。</p>
      {action.error&&<p role="alert">{action.error}</p>}<button className="btn primary" disabled={disabled} onClick={()=>void action.run(async()=>{
        const saved=await api.request('POST',path(rotating.id)+'/rotate',{body:{revision:rotating.revision},parse:HookCredential});
        setCredential({hookId:saved.hook.id,value:saved.secret});rotate(null);hooks.reload();
      })}>确认重置</button></Dialog>}
    {credential&&writable&&<Dialog title="保存钩子密钥" onClose={()=>{setCredential(null);setShowSecret(false);}}><p>把密钥保存到打包机。关闭后可在此重置。</p>
      <input aria-label="新密钥" className="input" readOnly type={showSecret?'text':'password'} value={credential.value}/>
      <label><input type="checkbox" checked={showSecret} onChange={e=>setShowSecret(e.target.checked)}/>显示密钥以手动复制</label>
      <div className="au-buttons"><button className="btn" onClick={()=>void copy(credential.value)}>复制密钥</button>
        <button className="btn primary" onClick={()=>{setCredential(null);setShowSecret(false);}}>已保存</button></div></Dialog>}
  </section>;
}

function DeliveryHistory({hook,group,clear,version}:{hook:Webhook;group:string|null;clear:()=>void;version:string}) {
  const [pages,setPages]=useState<string[]>([]);
  const cursor=pages.at(-1)??null;
  const history=useLearningRead(()=>api.request('GET',path(hook.id)+'/deliveries',{query:{group,cursor},parse:Page(DeliveryRecord)}),
    [hook.id,group,cursor].join(':'),version);
  return <section data-notice={group?'delivery:'+group:'hook:'+hook.id}><div className="au-heading"><h3>投递历史</h3>{group&&<button className="btn sm" onClick={clear}>查看全部投递</button>}</div>
    {history.error&&<p role="alert">{history.error} <button onClick={history.reload}>重试</button></p>}
    {history.state?.items.length===0&&<p>暂无投递记录。</p>}
    <ol className="au-runs">{history.state?.items.map(d=><li key={d.id}><strong>{d.result}</strong> · {dateLabel(d.at)}
      <p>投递 ID　{d.displayId??d.deliveryId}</p><p>回执　{d.id}</p>
      {d.reference&&<details><summary>查看只读参考资料</summary><pre>{d.reference}</pre></details>}</li>)}</ol>
    <div className="au-buttons">{pages.length>0&&<button className="btn sm" onClick={()=>setPages(p=>p.slice(0,-1))}>上一页</button>}
      {history.state?.nextCursor&&<button className="btn sm" onClick={()=>setPages(p=>[...p,history.state!.nextCursor!])}>下一页</button>}</div>
  </section>;
}
