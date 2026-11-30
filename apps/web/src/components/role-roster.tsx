import { useState } from 'react';
import { Role, RoleInput,TeamMarkdown,TeamPreview,OkResult,type IndependentTaskOptions } from '@aic/protocol';
import { api,createTask,useApp } from '../state/app';
import { navigate,toast } from '../state/ui';
import { Dialog,confirmDialog,openDialog } from './ui';
import { IndependentTaskConfig } from './independent-task-config';
import { downloadMarkdown,Feedback,learningRequest,useLearningAction,useLearningRead } from './learning-controls';
import { Icon } from './Icon';

const rolesPath='/roles';
export function RoleRosterButton() {
  return <button type="button" className="sb-item" aria-label="岗位（班底）" onClick={()=>openDialog(close=><Roster onClose={close}/>)}><Icon name="bot"/><span className="sb-label">岗位（班底）</span></button>;
}
function Roster({onClose}:{onClose:()=>void}) {
  const data=useLearningRead(()=>learningRequest('GET',rolesPath,Role.array()),'roles');
  const [editor,setEditor]=useState<Role|'new'|null>(null),[assign,setAssign]=useState<Role|null>(null),[team,setTeam]=useState(false);
  const a=useLearningAction(),projects=useApp(s=>s.projects);
  const [project,setProject]=useState(projects[0]?.id??''),[prompt,setPrompt]=useState('');
  return <Dialog className="learning-drawer" title="岗位（班底）" onClose={onClose}>
    <div className="learning-actions"><button className="btn primary" disabled={a.disabled} onClick={()=>setEditor('new')}>新建岗位</button>
      <button className="btn" disabled={a.disabled} onClick={()=>setTeam(true)}>团队模板</button></div>
    {data.state?.length===0&&<p className="hint">创建岗位后，可以沿用它的职责、模型和工具配置派发任务。</p>}
    {data.state?.map(r=><div className="learning-row" key={r.id}><button className="btn ghost" disabled={!r.enabled||a.disabled} onClick={()=>{setAssign(r);setPrompt('');}}>
      <span style={{color:r.color}}>{r.icon}</span> {r.name}{!r.enabled?'（已停用）':''}</button>
      <button className="btn sm" aria-label={'编辑'+r.name} onClick={()=>setEditor(r)}>编辑</button></div>)}
    <Feedback remote={a.remote} error={data.error||a.error}/>
    {editor&&<RoleEditor role={editor==='new'?null:editor} onClose={()=>setEditor(null)} onDone={()=>{setEditor(null);data.reload();}}/>}
    {team&&<TeamDialog roles={data.state??[]} onClose={()=>setTeam(false)} onDone={data.reload}/>}
    {assign&&<Dialog className="learning-form" title={'派发给'+assign.name} onClose={()=>setAssign(null)} footer={<button className="btn primary" disabled={a.disabled||!project||!prompt.trim()} onClick={()=>a.run(async()=>{
      const t=await createTask({roleId:assign.id,projectId:project,groupId:null,prompt,agent:assign.agent,permission:assign.permission,model:assign.model,effort:assign.effort});
      onClose();navigate({page:'task',taskId:t.id});
    })}>开始任务</button>}>
      <label className="field">项目<select value={project} onChange={e=>setProject(e.target.value)}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {!projects.length&&<p>请先在工作台添加项目。</p>}
      <label className="field">任务要求<textarea rows={5} value={prompt} onChange={e=>setPrompt(e.target.value)}/></label><Feedback error={a.error}/>
    </Dialog>}
  </Dialog>;
}
function RoleEditor({role,onClose,onDone}:{role:Role|null;onClose:()=>void;onDone:()=>void}) {
  const [f,set]=useState<RoleInput>(()=>role?RoleInput.parse(Object.fromEntries(Object.entries(role).filter(([k])=>k!=='id'))):RoleInput.parse({name:'新岗位'}));
  const [independent,setIndependent]=useState<IndependentTaskOptions|null>(f.independent);
  const agents=useApp(s=>s.agents),a=useLearningAction();
  const catalogs=useLearningRead(()=>Promise.all([api.mcpServers(),api.skills()]),'bindings');
  const bind=(key:'serverIds'|'skillIds',id:string,enabled:boolean)=>set({...f,[key]:enabled?[...f[key],id]:f[key].filter(v=>v!==id)});
  return <Dialog className="learning-form" title={role?'编辑岗位':'新建岗位'} onClose={onClose} footer={<>
    {role&&<button className="btn" disabled={a.disabled} onClick={()=>a.run(async()=>{
      if(!await confirmDialog({title:'删除岗位',body:'已派发的任务会保留。',ok:'删除',danger:true}))return;
      await learningRequest('DELETE',rolesPath+'/'+encodeURIComponent(role.id),OkResult);onDone();
    })}>删除岗位</button>}
    <button className="btn primary" disabled={a.disabled||!f.name.trim()||(f.enabled&&f.agent==='independent'&&!independent)} onClick={()=>a.run(async()=>{
      const cfg={...f,model:f.agent==='independent'?null:f.model,effort:f.agent==='independent'?null:f.effort,independent:f.agent==='independent'?independent:null};
      await learningRequest(role?'PATCH':'POST',rolesPath+(role?'/'+encodeURIComponent(role.id):''),Role,cfg);onDone();
    })}>保存岗位</button></>}>
    <fieldset className="learning-fields" disabled={a.disabled}>
      <label className="field">岗位名称<input value={f.name} maxLength={80} onChange={e=>set({...f,name:e.target.value})}/></label>
      <div className="learning-columns"><label className="field">图标<input value={f.icon} maxLength={12} onChange={e=>set({...f,icon:e.target.value})}/></label>
      <label className="field">标识颜色<input type="color" value={f.color} onChange={e=>set({...f,color:e.target.value})}/></label></div>
      <label className="field">岗位职责<textarea rows={3} value={f.persona} onChange={e=>set({...f,persona:e.target.value})}/></label>
      <label className="field">默认 Agent<select value={f.agent} onChange={e=>set({...f,agent:e.target.value as Role['agent'],model:null,effort:null,permission:'ask'})}>
        {agents.map(v=><option key={v.kind} value={v.kind}>{v.displayName}</option>)}
        {!agents.some(v=>v.kind===f.agent)&&<option value={f.agent}>{f.agent}</option>}</select></label>
      {f.agent==='independent'?<IndependentTaskConfig initialOptions={f.independent??undefined} onChange={setIndependent}/>:<div className="learning-columns">
        <label className="field">默认模型<input placeholder="沿用 Agent 默认值" value={f.model??''} onChange={e=>set({...f,model:e.target.value||null})}/></label>
        <label className="field">思考强度<input placeholder="沿用 Agent 默认值" value={f.effort??''} onChange={e=>set({...f,effort:e.target.value||null})}/></label></div>}
      <label className="field">默认权限<select value={f.permission} onChange={e=>set({...f,permission:e.target.value as Role['permission']})}>
        <option value="ask">需审批</option><option value="readonly">只读</option>{(f.agent==='fake'||f.agent==='independent')&&<><option value="workspace">工作副本内放行</option><option value="full">完全放行</option></>}</select></label>
      {(['serverIds','skillIds'] as const).map((key,i)=><fieldset key={key}><legend>{i?'绑定技能':'绑定 MCP 服务'}</legend>
        {!catalogs.state?.[i]?.length&&<small>暂无可选项</small>}
        {catalogs.state?.[i]?.map(item=><label key={item.id} className="learning-choice"><input type="checkbox" checked={f[key].includes(item.id)} onChange={e=>bind(key,item.id,e.target.checked)}/>{item.name}</label>)}</fieldset>)}
      <label className="learning-choice"><input type="checkbox" checked={f.enabled} onChange={e=>set({...f,enabled:e.target.checked})}/>启用岗位</label>
    </fieldset><Feedback error={a.error||catalogs.error} remote={a.remote}/></Dialog>;
}
function TeamDialog({roles,onClose,onDone}:{roles:Role[];onClose:()=>void;onDone:()=>void}) {
  const a=useLearningAction(),[ids,setIds]=useState(roles.map(r=>r.id)),[markdown,setMarkdown]=useState(''),[preview,setPreview]=useState<TeamPreview|null>(null);
  const update=(text:string)=>{setMarkdown(text);setPreview(null);};
  return <Dialog className="learning-form" title="团队模板（team.md）" onClose={onClose}>
    <h3>导出岗位</h3>{roles.map(r=><label className="learning-choice" key={r.id}><input type="checkbox" checked={ids.includes(r.id)} onChange={e=>setIds(e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id))}/>{r.name}</label>)}
    <button className="btn" disabled={a.disabled||!ids.length} onClick={()=>a.run(async()=>{const v=await learningRequest('POST','/team/export',TeamMarkdown,{roleIds:ids});update(v.markdown);downloadMarkdown('team.md',v.markdown);})}>导出 team.md</button>
    <h3>导入班底</h3><label className="field">选择模板文件<input type="file" accept=".md,text/markdown" disabled={a.disabled} onChange={e=>{
      const file=e.target.files?.[0];if(file)void a.run(async()=>{if(file.size>1000000)throw Error('模板超过大小上限');update(await file.text());});
    }}/></label>
    <label className="field">模板正文<textarea disabled={a.disabled} rows={5} value={markdown} onChange={e=>update(e.target.value)}/></label>
    <button className="btn" disabled={a.disabled||!markdown} onClick={()=>a.run(async()=>setPreview(await learningRequest('POST','/team/preview',TeamPreview,{markdown})))}>预览并扫描</button>
    {preview&&<section><h4>导入预览</h4><ul>{preview.team.roles.map((r,i)=><li key={i}>{r.name}{r.model&&' · '+r.model}{r.effort&&' · '+r.effort} · {r.skills.length ? r.skills.map(key=>preview.team.skills.find(sk=>sk.key===key)?.name).join('、') : '未绑定技能'}</li>)}</ul>
      {preview.team.skills.length>0&&<details><summary>查看将导入的技能正文</summary>{preview.team.skills.map(sk=><section key={sk.key}><h4>{sk.name}</h4><pre className="learning-diff">{sk.markdown}</pre></section>)}</details>}
      <p>共 {preview.team.skills.length} 项技能，外部 MCP 默认关闭。独立 Agent 岗位需重新绑定本机模型后启用。</p>
      <p>安全扫描 · {preview.scan.riskLevel==='safe'?'通过':preview.scan.riskLevel==='danger'?'高危，已拦截':'请核对提示'}</p>
      {preview.scan.findings.map((f,i)=><p key={i}>{f.title}</p>)}
      <button className="btn primary" disabled={a.disabled||preview.scan.riskLevel==='danger'} onClick={()=>a.run(async()=>{
        const result=await learningRequest('POST','/team/import',Role.array(),{markdown,previewId:preview.previewId});toast('已导入 '+result.length+' 个岗位');onDone();onClose();
      })}>确认导入</button></section>}<Feedback error={a.error} remote={a.remote}/></Dialog>;
}
