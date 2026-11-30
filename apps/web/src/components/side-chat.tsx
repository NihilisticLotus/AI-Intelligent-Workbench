import { useEffect,useState } from 'react';
import { SideAnswer, type Task } from '@aic/protocol';
import { api } from '../state/app';
import { createStore, useStore } from '../state/store';
import { Dialog,formatApiError } from './ui';
import { useLearningRead } from './learning-controls';

export interface SideChatTaskState {
  question: string;
  quote: string;
  file: string;
  busy: boolean;
  error: string;
  revision: number;
}

const EMPTY_SIDE: SideChatTaskState = { question: '', quote: '', file: '', busy: false, error: '', revision: 0 };
const sideStore = createStore<Record<string, SideChatTaskState>>({});

export function getSideChatState(taskId: string): SideChatTaskState {
  return sideStore.get()[taskId] ?? EMPTY_SIDE;
}

export function setSideChatDraft(taskId: string, patch: Partial<Pick<SideChatTaskState, 'question' | 'quote' | 'file'>>) {
  patchSideState(taskId, patch);
}

function patchSideState(taskId: string, patch: Partial<SideChatTaskState> | ((prev: SideChatTaskState) => SideChatTaskState)) {
  sideStore.set((map) => {
    const prev = map[taskId] ?? EMPTY_SIDE;
    const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch };
    return { ...map, [taskId]: next };
  });
}

/** 按任务独立发送侧聊请求：切换任务或收起抽屉不丢在途问题、不串任务、不吞后台错误。 */
export async function submitSideChatQuestion(taskId: string): Promise<SideAnswer | null> {
  const cur = getSideChatState(taskId);
  if (cur.busy || !cur.question.trim()) return null;
  const { question, quote, file } = cur;
  patchSideState(taskId, { busy: true, error: '' });
  const path = '/tasks/' + encodeURIComponent(taskId) + '/side-chat';
  try {
    const answer = await api.request('POST', path, { parse: SideAnswer, body: { question, quote, ...(file ? { file } : {}) } });
    patchSideState(taskId, (prev) => ({
      ...prev,
      busy: false,
      error: '',
      question: '',
      quote: '',
      file: '',
      revision: prev.revision + 1,
    }));
    return answer;
  } catch (err) {
    patchSideState(taskId, (prev) => ({ ...prev, busy: false, error: formatApiError(err) }));
    return null;
  }
}

export function resetSideChatStore() {
  sideStore.set(() => ({}));
}

export function openSideChat(id:string,quote='') {
  window.dispatchEvent(new CustomEvent('aic-open-side',{detail:{id,quote}}));
}
export function SideChatButton({task}:{task:Task}) {
  const [open,setOpen]=useState(false);
  const state=useStore(sideStore,m=>m[task.id]??EMPTY_SIDE);
  useEffect(()=>{
    const show=(event:Event)=>{
      const detail=(event as CustomEvent<{id:string;quote:string}>).detail;
      if (detail.id===task.id){
        if (!getSideChatState(task.id).busy && detail.quote) patchSideState(task.id,{quote:detail.quote.slice(0,8000)});
        setOpen(true);
      }
    };
    const key=(e:KeyboardEvent)=>{
      if(e.ctrlKey&&e.key==='/'){
        e.preventDefault();
        const sel=window.getSelection()?.toString().slice(0,8000)??'';
        if (!getSideChatState(task.id).busy && sel) patchSideState(task.id,{quote:sel});
        setOpen(v=>!v);
      }
    };
    window.addEventListener('aic-open-side',show);window.addEventListener('keydown',key);
    return()=>{window.removeEventListener('aic-open-side',show);window.removeEventListener('keydown',key);};
  },[task.id]);
  return <><button type="button" className="btn" aria-label="侧聊" title="侧边聊天 Ctrl+/" aria-expanded={open} onClick={()=>openSideChat(task.id)}>{state.busy?'侧聊（回答中…）':'侧聊'}</button>
    {open&&<SideDrawer task={task} state={state} close={()=>setOpen(false)}/>}</>;
}
function SideDrawer({task,state,close}:{task:Task;state:SideChatTaskState;close:()=>void}) {
  const path='/tasks/'+encodeURIComponent(task.id)+'/side-chat';
  const data=useLearningRead(()=>api.request('GET',path,{parse:SideAnswer.array()}),`${path}#${state.revision}`);
  const files=useLearningRead(async()=>task.workspace?.state==='ready'?(await api.taskChanges(task.id)).files:[],task.id);
  return <Dialog title="侧边聊天" onClose={close} className="side-chat learning-form" initialFocus="#side-question">
    <p className="hint">{task.agent==='fake'?'离线演示 Agent':'使用设置中的交接摘要模型与额度'} · 只读引用</p>
    {data.state?.map(row=><article key={row.id} className="side-answer"><strong>{row.question}</strong>{row.quote&&<blockquote>{row.quote}</blockquote>}{row.file&&<small>{row.file}</small>}<p>{row.answer}</p>
      <button className="btn" onClick={()=>{
        if(window.dispatchEvent(new CustomEvent('aic-adopt-side',{cancelable:true,detail:{id:task.id,text:row.answer}}))) patchSideState(task.id,{error:'请等主输入框可编辑，并为这条回答留出足够字数'});
        else close();
      }}>采纳到主任务草稿</button></article>)}
    <form onSubmit={e=>{e.preventDefault();void submitSideChatQuestion(task.id);}}>
      {state.quote&&<blockquote>{state.quote} <button type="button" className="btn sm" disabled={state.busy} onClick={()=>patchSideState(task.id,{quote:''})}>移除引用</button></blockquote>}
      {!!files.state?.length&&<label className="field">引用改动文件<select disabled={state.busy} value={state.file} onChange={e=>patchSideState(task.id,{file:e.target.value})}><option value="">不引用文件</option>{files.state.map(f=><option key={f.path} value={f.path}>{f.path}</option>)}</select></label>}
      <label className="field">侧聊问题<textarea id="side-question" rows={3} disabled={state.busy} maxLength={8000} value={state.question} onChange={e=>patchSideState(task.id,{question:e.target.value})}/></label>
      {(state.error||data.error||files.error)&&<p role="alert">{state.error||data.error||files.error}</p>}
      <button className="btn primary" disabled={state.busy||!state.question.trim()}>{state.busy?'正在回答…':'发送侧聊问题'}</button>
    </form>
  </Dialog>;
}
