import { useEffect,useState } from 'react';
import { SideAnswer, type Task } from '@aic/protocol';
import { api } from '../state/app';
import { Dialog,formatApiError } from './ui';
import { useLearningRead } from './learning-controls';

export function openSideChat(id:string,quote='') {
  window.dispatchEvent(new CustomEvent('aic-open-side',{detail:{id,quote}}));
}
export function SideChatButton({task}:{task:Task}) {
  const [open,setOpen]=useState(false),[quote,setQuote]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{
    const show=(event:Event)=>{
      const detail=(event as CustomEvent<{id:string;quote:string}>).detail;
      if (detail.id===task.id){if (!busy) setQuote(detail.quote.slice(0,8000));setOpen(true);}
    };
    const key=(e:KeyboardEvent)=>{if(e.ctrlKey&&e.key==='/'){e.preventDefault();if (!busy) setQuote(window.getSelection()?.toString().slice(0,8000)??'');setOpen(v=>!v);}};
    window.addEventListener('aic-open-side',show);window.addEventListener('keydown',key);
    return()=>{window.removeEventListener('aic-open-side',show);window.removeEventListener('keydown',key);};
  },[task.id,busy]);
  return <><button type="button" className="btn" title="侧边聊天 Ctrl+/" aria-expanded={open} onClick={()=>openSideChat(task.id)}>侧聊</button>
    {(open||busy)&&<SideDrawer open={open} busy={busy} setBusy={setBusy} task={task} quote={quote} clear={()=>setQuote('')} close={()=>setOpen(false)}/>}</>;
}
function SideDrawer({task,quote,clear,close,open,busy,setBusy}:{task:Task;quote:string;clear:()=>void;close:()=>void;open:boolean;busy:boolean;setBusy:(busy:boolean)=>void}) {
  const path='/tasks/'+encodeURIComponent(task.id)+'/side-chat';
  const data=useLearningRead(()=>api.request('GET',path,{parse:SideAnswer.array()}),path);
  const files=useLearningRead(async()=>task.workspace?.state==='ready'?(await api.taskChanges(task.id)).files:[],task.id);
  const [question,setQuestion]=useState(''),[file,setFile]=useState(''),[error,setError]=useState('');
  if (!open) return null;
  return <Dialog title="侧边聊天" onClose={close} className="side-chat learning-form" initialFocus="#side-question">
    <p className="hint">{task.agent==='fake'?'离线演示 Agent':'使用设置中的交接摘要模型与额度'} · 只读引用</p>
    {data.state?.map(row=><article key={row.id} className="side-answer"><strong>{row.question}</strong>{row.quote&&<blockquote>{row.quote}</blockquote>}{row.file&&<small>{row.file}</small>}<p>{row.answer}</p>
      <button className="btn" onClick={()=>{
        if(window.dispatchEvent(new CustomEvent('aic-adopt-side',{cancelable:true,detail:{id:task.id,text:row.answer}}))) setError('请等主输入框可编辑，并为这条回答留出足够字数');
        else close();
      }}>采纳到主任务草稿</button></article>)}
    <form onSubmit={async e=>{e.preventDefault();if(busy||!question.trim())return;setBusy(true);setError('');
      try {await api.request('POST',path,{parse:SideAnswer,body:{question,quote,...(file?{file}:{})}});setQuestion('');clear();setFile('');data.reload();}
      catch(err){setError(formatApiError(err));}finally{setBusy(false);}
    }}>
      {quote&&<blockquote>{quote} <button type="button" className="btn sm" disabled={busy} onClick={clear}>移除引用</button></blockquote>}
      {!!files.state?.length&&<label className="field">引用改动文件<select disabled={busy} value={file} onChange={e=>setFile(e.target.value)}><option value="">不引用文件</option>{files.state.map(f=><option key={f.path} value={f.path}>{f.path}</option>)}</select></label>}
      <label className="field">侧聊问题<textarea id="side-question" rows={3} disabled={busy} maxLength={8000} value={question} onChange={e=>setQuestion(e.target.value)}/></label>
      {(error||data.error||files.error)&&<p role="alert">{error||data.error||files.error}</p>}
      <button className="btn primary" disabled={busy||!question.trim()}>{busy?'正在回答…':'发送侧聊问题'}</button>
    </form>
  </Dialog>;
}
