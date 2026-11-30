import { useState } from 'react';
import { OkResult,SkillProposal,TaskLearning,type Task } from '@aic/protocol';
import { api } from '../state/app';
import { Dialog } from './ui';
import { Feedback,learningRequest,useLearningAction,useLearningRead } from './learning-controls';

export function ProposalDialog({proposal,onClose,onDone}:{proposal:SkillProposal;onClose:()=>void;onDone:()=>void}) {
  const action=useLearningAction();
  const save=(accept:boolean)=>action.run(async()=>{
    await learningRequest(accept?'POST':'DELETE','/proposals/'+encodeURIComponent(proposal.id)+(accept?'/accept':''),OkResult);
    onDone();onClose();
  });
  const old=proposal.before.split('\n');
  const lines=proposal.markdown.split('\n');
  let common=0;
  while(proposal.before && common<old.length && old[common]===lines[common])common++;
  return <Dialog className="learning-form" title="审核技能草稿" onClose={onClose} wide footer={<>
    <button className="btn" disabled={action.disabled} onClick={()=>save(false)}>丢弃草稿</button>
    <button className="btn primary" disabled={action.disabled||proposal.scan.riskLevel==='danger'||proposal.scan.hasScripts} onClick={()=>save(true)}>采纳进技能库</button></>}>
    <h3>{proposal.name}</h3><p>安全扫描 · {proposal.scan.riskLevel==='danger'?'高危，已拦截':proposal.scan.riskLevel==='warn'?'请核对提示':'通过'} · 已检查 {proposal.scan.scannedFiles} 个文件</p>
    {proposal.scan.findings.map((f,i)=><p key={i}>{f.file} 第 {f.line} 行 · {f.title}</p>)}
    <h4>{proposal.targetId?'修订差异':'新增正文'}</h4>
    <pre className="learning-diff">{common>0&&<span>{old.slice(0,common).join('\n')+'\n'}</span>}
      {proposal.before&&old.slice(common).map((l,i)=><del key={i}>{'− '+l+'\n'}</del>)}
      {lines.slice(common).map((l,i)=><ins key={i}>{'+ '+l+'\n'}</ins>)}</pre>
    <Feedback error={action.error} remote={action.remote}/>
  </Dialog>;
}
export function TaskLessonsPanel({task,version}:{task:Task;version:number}) {
  const path='/tasks/'+encodeURIComponent(task.id);
  const info=useLearningRead(()=>learningRequest('GET',path,TaskLearning),task.id+'/'+task.status+'/'+version);
  const action=useLearningAction(),[review,setReview]=useState<SkillProposal|null>(null);
  const [choose,setChoose]=useState(false),[target,setTarget]=useState('');
  const skills=useLearningRead(()=>choose?api.skills():Promise.resolve([]),String(choose));
  const draft=()=>action.run(async()=>{const p=await learningRequest('POST',path+'/proposals',SkillProposal,target?{targetId:target}:{});setChoose(false);setReview(p);info.reload();});
  return <div className="learning-task">
    {info.state?.complex && <span>发现可复用流程，是否整理成技能？ </span>}
    <button className="btn ghost sm" disabled={action.disabled} onClick={()=>setChoose(true)}>提炼为技能</button>
    {info.state?.proposals.map(p=><button key={p.id} className="btn sm" onClick={()=>setReview(p)}>审核草稿 · {p.name}</button>)}
    {info.state?.suggestions.map(s=><details key={s.id}><summary>顺手存入长期记忆 · {s.title}</summary><p>{s.content}</p>
      {[true,false].map(accept=><button key={String(accept)} className="btn sm" disabled={action.disabled} onClick={()=>action.run(async()=>{
        await learningRequest(accept?'POST':'DELETE','/suggestions/'+encodeURIComponent(s.id)+(accept?'/accept':''),OkResult);info.reload();
      })}>{accept?'追加到项目记忆':'忽略建议'}</button>)}</details>)}
    <Feedback remote={action.remote} error={info.error||action.error}/>
    {choose&&<Dialog className="learning-form" title="提炼为技能" onClose={()=>setChoose(false)} footer={<button className="btn primary" disabled={action.disabled} onClick={draft}>生成草稿</button>}>
      <label className="field">保存目标<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">新建技能</option>{skills.state?.map(s=><option key={s.id} value={s.id}>修订 · {s.name}</option>)}</select></label>
      <p className="hint">从本次任务记录整理成功步骤和踩坑点，生成草稿后可核对差异。</p><Feedback error={action.error||skills.error}/></Dialog>}
    {review&&<ProposalDialog proposal={review} onClose={()=>setReview(null)} onDone={info.reload}/>}
  </div>;
}
