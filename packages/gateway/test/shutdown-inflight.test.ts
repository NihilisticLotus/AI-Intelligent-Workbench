import { expect, it, vi } from 'vitest';
import { createFakeAdapter } from '@aic/adapters';
import { makeProject, startGw, testGate, WsClient } from './helpers';

it.each([false,true])('在途 WS 交接结束后才关闭数据库（有强制截止：%s，ISSUE-0227）',async deadline=>{
  const fake=createFakeAdapter({speed:0});
  const target=vi.fn(fake.spawn.bind(fake));
  const t=await startGw({adapters:[fake,{...fake,id:'codex',spawn:target}]});
  const s=t.gw.services, entered=testGate(), release=testGate(), finished=testGate();
  const closeAttempt=testGate(), dbClose=s.db.close.bind(s.db);
  const order:string[]=[];
  vi.spyOn(s.db,'close').mockImplementation(()=>{order.push('关闭数据库');closeAttempt.open();dbClose();});
  const attachments=s.tasks.handoffs!.attachments.bind(s.tasks.handoffs!);
  vi.spyOn(s.tasks.handoffs!,'attachments').mockImplementation(async(...args)=>{
    entered.open();await release.wait;
    try {
      order.push('交接前置读取');
      s.db.get('SELECT 1');
      return await attachments(...args);
    } finally {finished.open();}
  });
  let ws:WsClient|undefined;
  try {
    const token=await t.pair(), project=await makeProject(t,token);
    const task=await s.tasks.create({projectId:project.id,agent:'fake',permission:'readonly',prompt:'交接时退出',deferPrompt:true});
    ws=await WsClient.connect(t.port,token);
    ws.send({op:'prompt',data:{taskId:task.id,text:'核对关卡',target:{agent:'codex'}}});
    await entered.wait;
    const closing=t.gw.close(deadline?{deadlineMs:1}:{});
    if(deadline) {
      // 操作仍在等磁盘读取，窗口关闭可以在既有期限内返回；保留库直到前置操作返回。
      await closing;
      expect(order).toEqual([]);
    } else {
      // 检查另一条路径：关库前必须等待普通退出中的发送预检。
      await Promise.race([closeAttempt.wait,new Promise(resolve=>setTimeout(resolve,4000))]);
    }
    release.open();await finished.wait;await closing;await closeAttempt.wait;
    expect(order).toEqual(['交接前置读取','关闭数据库']);
    expect(target).not.toHaveBeenCalled();
  } finally {release.open();await ws?.close();await t.stop();vi.restoreAllMocks();}
});

it('已回执的回合在浏览器断开后继续，强制关闭时保留数据库直到回合完成取消',async()=>{
  const fake=createFakeAdapter({speed:0}), entered=testGate(),cancelled=testGate(),finish=testGate();
  let signal:AbortSignal|undefined;
  const t=await startGw({adapters:[{...fake,async spawn(options){
    const connection=await fake.spawn(options);
    connection.prompt=async(_input,turnSignal)=>{
      signal=turnSignal;turnSignal.addEventListener('abort',()=>cancelled.open(),{once:true});
      entered.open();await finish.wait;return {stopReason:'cancelled'};
    };
    return connection;
  }}]});
  const s=t.gw.services, dbClose=vi.spyOn(s.db,'close');
  let ws:WsClient|undefined;
  try {
    const token=await t.pair(), project=await makeProject(t,token);
    const task=await s.tasks.create({projectId:project.id,agent:'fake',permission:'readonly',prompt:'已开始的回合',deferPrompt:true});
    ws=await WsClient.connect(t.port,token);
    expect((await ws.call({op:'prompt',data:{taskId:task.id,text:'继续核对'}})).ok).toBe(true);
    await entered.wait;await ws.close();
    expect(signal?.aborted).toBe(false);
    const close=t.gw.close({deadlineMs:1});
    await cancelled.wait;await close;
    expect(dbClose).not.toHaveBeenCalled();
    finish.open();await t.gw.close();
    expect(dbClose).toHaveBeenCalledTimes(1);
  } finally {finish.open();await ws?.close();await t.stop();vi.restoreAllMocks();}
});
