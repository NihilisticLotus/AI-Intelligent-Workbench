import { Hono } from 'hono';
import { API_BASE, BriefRead, HookEnabled, HookRevision, WebhookInput } from '@aic/protocol';
import { isLoopback } from '../auth';
import { awayBrief } from '../away-brief';
import type { Services } from '../services';
import { Errors } from '../util';
import { hookBodyLimit } from '../webhooks';
import { requireLocal } from './access-guard';
import { type Env, ipOf, readBody } from './app';

/** 只有这个 POST 使用钩子专属凭据，Host 校验在父应用，设备管理路由另行鉴权。 */
export function incomingHook(s:Services) {
  const r=new Hono<Env>();
  const path=API_BASE+'/hooks/:id';
  r.use(path,(c,next)=>s.httpRequests.track(next));
  r.post(path,async c=>{
    c.header('Cache-Control','no-store');
    const headers=c.req.raw.headers;
    if(c.get('lanConnection') || !isLoopback(ipOf(c)) || headers.has('origin') || headers.has('cookie') ||
      ['sec-fetch-site','sec-fetch-dest','sec-fetch-user'].some(k=>headers.has(k))) throw Errors.forbidden('此地址只接受本机工具的投递');
    if(Number(headers.get('content-length'))>hookBodyLimit) throw Errors.tooLarge('单次外部通知最多 64 KB');
    const reader=c.req.raw.body?.getReader();
    const chunks:Buffer[]=[];
    let length=0;
    const shutdown=s.httpRequests.signal;
    const cancel=()=>{void reader?.cancel().catch(()=>{});};
    if(reader) try {
      shutdown.addEventListener('abort',cancel,{once:true});
      for(;;) {
        const {done,value}=await reader.read();
        if(done) break;
        length+=value.byteLength;
        if(length>hookBodyLimit) throw Errors.tooLarge('单次外部通知最多 64 KB');
        chunks.push(Buffer.from(value));
      }
    } finally {shutdown.removeEventListener('abort',cancel);reader.releaseLock();}
    if(shutdown.aborted) throw Errors.conflict('工作台正在关闭，请稍后重投');
    const receipt=await s.webhooks.receive(c.req.param('id')!,Buffer.concat(chunks),headers);
    return c.json(receipt,receipt.status==='budget_blocked'?429:200);
  });
  return r;
}

export function webhookRoutes(s:Services) {
  const r=new Hono<Env>();
  const local='请在这台电脑上设置或测试外部通知';
  r.get('/projects/:id/webhooks',c=>c.json(s.webhooks.list(c.req.param('id'))));
  r.post('/webhooks',async c=>{
    requireLocal(c,local);
    return c.json(await s.webhooks.create(await readBody(c,WebhookInput)),201);
  });
  r.post('/webhooks/:id/rotate',async c=>{
    requireLocal(c,local);
    const {revision}=await readBody(c,HookRevision);
    return c.json(await s.webhooks.rotate(c.req.param('id'),revision));
  });
  r.post('/webhooks/:id/enabled',async c=>{
    requireLocal(c,local);
    const {revision,enabled}=await readBody(c,HookEnabled);
    return c.json(s.webhooks.enable(c.req.param('id'),revision,enabled));
  });
  r.post('/webhooks/:id/simulate',async c=>{
    requireLocal(c,local);
    const receipt=await s.webhooks.simulate(c.req.param('id'));
    return c.json(receipt);
  });
  r.get('/webhooks/:id/deliveries',c=>{
    const cursor=c.req.query('cursor');
    if(cursor!==undefined && (!/^\d+$/.test(cursor)||!Number.isSafeInteger(Number(cursor)))) throw Errors.badRequest('投递历史游标无效');
    return c.json(s.webhooks.history(c.req.param('id'),c.req.query('group')??null,cursor?Number(cursor):null));
  });
  r.get('/brief',async c=>c.json(await awayBrief(s,c.get('device').id)));
  r.post('/brief/read',async c=>{
    const {key,version}=await readBody(c,BriefRead);
    const device=c.get('device').id;
    const brief=await awayBrief(s,device);
    const entry=brief.find(e=>e.key===key && e.version===version);
    if(entry) s.db.run('INSERT OR IGNORE INTO brief_reads(device_id,project_id,item_key,version) SELECT ?,id,?,? FROM projects WHERE id=?',device,key,version,entry.projectId);
    return c.json({ok:true});
  });
  return r;
}
