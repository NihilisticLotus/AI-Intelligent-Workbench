import { useState } from 'react';
import { MemoryState,MemoryEntry,OkResult,SkillProposal,memoryLabels,type MemoryCategory,type MemoryInput } from '@aic/protocol';
import { Dialog } from './ui';
import { ProposalDialog } from './task-lessons';
import { downloadMarkdown,Feedback,learningRequest,useLearningAction,useLearningRead } from './learning-controls';

export function LongMemoryPanel({projectId}:{projectId?:string}) {
  const [category,setCategory]=useState<MemoryCategory>(projectId?'project_rule':'producer_pref');
  const global=category==='producer_pref';
  const path='/memory/'+encodeURIComponent(global?'global':projectId!);
  const data=useLearningRead(()=>learningRequest('GET',path,MemoryState),path);
  const [draft,setDraft]=useState<(MemoryInput&{id?:string})|null>(null);
  const [view,setView]=useState<''|'mirror'|'tidy'|'history'>('');
  const [selected,setSelected]=useState<string[]>([]);
  const [proposal,setProposal]=useState<SkillProposal|null>(null);
  const a=useLearningAction(), state=data.state;
  const control=(label:string,click:()=>void,disabled=false)=><button type="button" className="btn sm" onClick={click} disabled={disabled}>{label}</button>;
  const save=()=>a.run(async()=>{
    if(!draft)return;
    const {id,...input}=draft;
    await learningRequest(id?'PATCH':'POST',path+(id?'/'+encodeURIComponent(id):''),MemoryEntry,input);
    setDraft(null);data.reload();
  });
  const tidy=(action:'archive'|'merge')=>a.run(async()=>{
    await learningRequest('POST',path+'/tidy',OkResult,{ids:selected,action});setSelected([]);setView('');data.reload();
  });
  return <section className="set-sec learning-panel"><h2>{projectId?'长期记忆':'制作人偏好'}</h2>
    {projectId&&<div className="learning-tabs">{Object.entries(memoryLabels).map(([key,label])=><button className="btn sm" key={key} aria-pressed={key===category} onClick={()=>setCategory(key as MemoryCategory)}>{label}</button>)}</div>}
    {state&&<><label className="learning-cap">{global?'全局偏好':'项目核心区'} · {state.used} / {state.limit} 字<progress max={state.limit} value={state.used}/></label>
      <div className="learning-actions">{control('新增记忆',()=>setDraft({category,title:'',content:''}),a.disabled)}
        {control('Markdown 镜像',()=>setView('mirror'))}{control('修订历史',()=>setView('history'))}
        {state.used>state.limit*.8&&control('整理瘦身',()=>{setView('tidy');setSelected([]);},a.disabled)}</div>
      {state.items.filter(m=>m.category===category).map(m=><article className="learning-entry" key={m.id}>
        <strong>{m.title}</strong><p>{m.content.split(/(\[\[[^\]]+\]\])/).map((s,i)=>s.startsWith('[[')?<mark key={i}>{s}</mark>:s)}</p>
        <small>命中 {m.hitCount} 次 · {m.lastUsedAt?new Date(m.lastUsedAt).toLocaleDateString():'尚未引用'}</small>
        <div className="learning-actions">{control('编辑',()=>setDraft({id:m.id,category:m.category,title:m.title,content:m.content}),a.disabled)}
        {control('删除',()=>a.run(async()=>{await learningRequest('DELETE',path+'/'+encodeURIComponent(m.id),OkResult);data.reload();}),a.disabled)}
        {category==='reusable_playbook'&&control('转为技能草稿',()=>a.run(async()=>setProposal(await learningRequest('POST','/playbooks/'+encodeURIComponent(m.id)+'/proposals',SkillProposal,{}))),a.disabled)}</div>
      </article>)}
      {state.items.every(m=>m.category!==category)&&<p className="hint">还没有{memoryLabels[category]}。</p>}</>}
    <Feedback remote={a.remote} error={a.error||data.error}/>
    {draft&&<Dialog className="learning-form" title={draft.id?'编辑记忆':'新增记忆'} onClose={()=>setDraft(null)} footer={control('保存记忆',save,a.disabled||!draft.title.trim()||!draft.content.trim())}>
      <label className="field">词条名称<input maxLength={100} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
      <label className="field">记忆正文<textarea rows={6} value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})} placeholder="用 [[词条名称]] 关联其他记忆"/></label>
      <p className="hint">容量按 Unicode 字符计数，包含标题、正文、列表符号和换行。修改在下一次会话启动时生效。</p><Feedback error={a.error}/></Dialog>}
    {view&&state&&<Dialog className="learning-form" title={{mirror:'Markdown 镜像',tidy:'整理瘦身',history:'修订历史'}[view]} onClose={()=>setView('')} wide>
      {view==='mirror'&&<><pre className="learning-diff">{state.markdown||'暂无记忆'}</pre>{control('导出 Markdown',()=>downloadMarkdown(global?'producer.md':'memory.md',state.markdown))}</>}
      {view==='tidy'&&<>{state.candidates.map(c=><label className="learning-choice" key={c.id}><input type="checkbox" checked={selected.includes(c.id)} onChange={e=>setSelected(e.target.checked?[...selected,c.id]:selected.filter(x=>x!==c.id))}/>{state.items.find(m=>m.id===c.id)?.title} · {c.reason}</label>)}
        {control('归档所选',()=>tidy('archive'),a.disabled||!selected.length)} {control('合并所选',()=>tidy('merge'),a.disabled||selected.length<2)}</>}
      {view==='history'&&<>{!state.revisions.length&&<p>还没有修订记录。</p>}{state.revisions.map(r=><div className="learning-row" key={r.id}><span>{r.action} · {r.title}</span>
        {r.canUndo&&control('撤销',()=>a.run(async()=>{await learningRequest('POST',path+'/undo/'+r.id,OkResult);data.reload();}),a.disabled)}</div>)}</>}
      <Feedback error={a.error}/></Dialog>}
    {proposal&&<ProposalDialog proposal={proposal} onClose={()=>setProposal(null)} onDone={data.reload}/>}
  </section>;
}
