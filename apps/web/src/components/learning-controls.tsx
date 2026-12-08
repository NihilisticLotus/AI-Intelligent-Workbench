import { useEffect,useRef,useState } from 'react';
import { api,useRemoteAccess } from '../state/app';
import { formatApiError } from './ui';
import type { z } from 'zod';

export const localNote='请在这台电脑上管理岗位、记忆和技能草稿';
export function learningRequest<T>(method:string,path:string,parse:z.ZodType<T>,body?:unknown) {
  return api.request(method,'/learning'+path,{body,parse});
}
export function useLearningRead<T>(load:()=>Promise<T>,key:string,version?:string|number) {
  const [result,set]=useState<{key:string;value:T}|null>(null),[error,setError]=useState(''),[revision,bump]=useState(0);
  useEffect(()=>{
    let live=true;
    setError('');
    void load().then(v=>{if(live)set({key,value:v});}).catch(e=>{if(live)setError(formatApiError(e));});
    return ()=>{live=false;};
  },[key,revision,version]);
  return {state:result?.key===key?result.value:null,error,reload:()=>bump(n=>n+1)};
}
export function useLearningAction() {
  const remote=useRemoteAccess(),lock=useRef(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function run(fn:()=>Promise<void>) {
    if(lock.current||remote)return;
    lock.current=true;setBusy(true);setError('');
    try {await fn();} catch(e){setError(formatApiError(e));} finally {lock.current=false;setBusy(false);}
  }
  return {disabled:busy||remote,run,error,remote};
}
export function Feedback({error,remote}:{error?:string;remote?:boolean}) {
  return <>{error&&<p role="alert" className="hint attn">{error}</p>}{remote&&<p className="hint">{localNote}</p>}</>;
}
export function downloadMarkdown(name:string,text:string) {
  const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
