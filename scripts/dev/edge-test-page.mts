// B 批验收共享的 Edge DevTools 控制与等待。每次运行独立配置、截图与错误收集。
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function until<T>(read: () => Promise<T> | T, label: string) {
  const deadline = Date.now() + 30000;
  do { const result = await read(); if (result) return result; await delay(100); } while (Date.now() < deadline);
  throw Error('等待超时 ' + label);
}

export function edgePages(root:string) {
  const sockets: WebSocket[] = [];
  const errors: string[] = [];
  async function page(debug: string, width: number) {
    const tab = await (await fetch(debug + '/json/new?about:blank', {method:'PUT'})).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl); sockets.push(ws);
    await new Promise<void>((resolve,reject) => { ws.onopen=()=>resolve(); ws.onerror=()=>reject(Error('Edge 连接失败')); });
    let id = 0;
    const pending = new Map<number,{resolve:(v:any)=>void; reject:(e:Error)=>void}>();
    const requests: string[] = [];
    const methods=new Map<string,string>(), receipts:{method:string; path:string; status:number}[]=[];
    ws.onmessage = e => {
      const msg=JSON.parse(String(e.data)); const req=pending.get(msg.id);
      if(req){ pending.delete(msg.id); if(msg.error)req.reject(Error(msg.error.message)); else req.resolve(msg.result); }
      if(msg.method==='Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
      if(msg.method==='Network.requestWillBeSent'){
        requests.push(msg.params.request.url);methods.set(msg.params.requestId,msg.params.request.method);
      }
      if(msg.method==='Network.responseReceived'){
        receipts.push({method:methods.get(msg.params.requestId)??'',path:new URL(msg.params.response.url).pathname,status:msg.params.response.status});
        methods.delete(msg.params.requestId);
      }
    };
    const send=(method:string,params:object={})=>new Promise<any>((resolve,reject) => {pending.set(++id,{resolve,reject});ws.send(JSON.stringify({method,params,id}));});
    async function read(expression:string) {
      const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description); return r.result.value;
    }
    const view="(Array.from(document.querySelectorAll('dialog[open]')).at(-1) ?? document)";
    const button=(label:string)=>"Array.from("+view+".querySelectorAll('button')).find(b=>b.getClientRects().length&&!b.disabled&&(b.innerText.trim()==="+JSON.stringify(label)+"||b.getAttribute('aria-label')==="+JSON.stringify(label)+"))";
    const el=(selector:string)=>'document.querySelector('+JSON.stringify(selector)+')';
    const check=async(expression:string)=>{
      try { await until(()=>read('!!('+expression+')'),expression); }
      catch(error){
        const state=await read("({dialog:document.querySelector('dialog[open]')?.getAttribute('aria-label'),message:document.querySelector('dialog[open]')?.innerText.slice(-350)})");
        throw Error(String(error)+' '+JSON.stringify({state,api:receipts.filter(v=>v.path.startsWith('/api/v1/')).slice(-6)}));
      }
    };
    async function click(expr:string) {
      await send('Page.bringToFront');
      const point=await until(()=>read(`(async()=>{
        const node=${expr};if(!node || node.disabled)return;
        node.scrollIntoView({block:'center',behavior:'instant'});
        const box=()=>{const r=node.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};};
        const hit=p=>node.isConnected && node.contains(document.elementFromPoint(p.x,p.y));
        const animations=document.getAnimations().filter(a=>a.effect?.target?.contains(node) && Number.isFinite(a.effect.getComputedTiming().endTime));
        await Promise.all(animations.map(a=>a.finished.catch(()=>{})));
        const first=box();if(!hit(first))return;
        await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
        const end=box();if(!hit(end) || first.x!==end.x || first.y!==end.y || (${expr})!==node)return;
        window.aicTestClick=false;
        document.addEventListener('click',function witness(event){window.aicTestClick=event.isTrusted&&event.composedPath().includes(node);},{once:true,capture:true});
        return end;
      })()`),expr);
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
      for(const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
      if(!await read('window.aicTestClick')) throw Error('鼠标未命中预期控件 '+expr);
    }
    const press=(label:string)=>click(button(label));
    async function input(selector:string,value:string) {await click(el(selector));await send('Input.insertText',{text:value});}
    async function shot(name:string) {
      await send('Page.bringToFront');
      // 弹框淡入后再取证，避免第一帧文字透明、截图看不清所选任务。
      await read("Promise.all(Array.from(document.querySelectorAll('dialog[open]')).flatMap(d => d.getAnimations()).filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})))");
      const data=await send('Page.captureScreenshot',{format:'png'});
      writeFileSync(path.join(root,name+'.png'),Buffer.from(data.data,'base64'));
    }
    const visible=(text:string)=>check("document.body.innerText.includes("+JSON.stringify(text)+")");
    await send('Runtime.enable');await send('Page.enable');await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:900,deviceScaleFactor:1,mobile:width<600});
    return {send,read,button,el,check,click,press,input,shot,visible,requests,receipts};
  }
  return {page, errors, close:()=>sockets.forEach(ws=>ws.close())};
}
