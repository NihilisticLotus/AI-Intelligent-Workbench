import { SideAnswer, type SideQuestion } from '@aic/protocol';
import type { z } from 'zod';
import type { Services } from './services';
import { outgoingRedactor } from './handoff/history';
import { clipBytes } from './handoff/budget';
import { ModelTransportError } from './independent/model-http';
import { IndependentApiDriver } from './independent/model-driver';
import { wrapProvenance } from './security/provenance';
import { Errors, newId } from './util';

export class SideChat {
  private busy=new Set<string>();
  constructor(private s:Services) {}
  list(taskId:string) {
    this.s.tasks.getRow(taskId);
    return this.s.db.all<{entry:string}>('SELECT entry FROM side_threads WHERE task_id=? ORDER BY rowid',taskId)
      .map(row=>SideAnswer.parse(JSON.parse(row.entry)));
  }
  async ask(taskId:string,body:z.infer<typeof SideQuestion>,requestSignal:AbortSignal) {
    if (this.busy.has(taskId)) throw Errors.conflict('请等待上一条侧聊回答');
    this.busy.add(taskId);
    try {
      const {s}=this, task=s.tasks.get(taskId);
      const signal=AbortSignal.any([requestSignal,AbortSignal.timeout(60_000)]);
      const {clean}=await outgoingRedactor(s,taskId);
      const quote=await clean(body.quote);
      const file=body.file ? await clean(body.file) : null;
      const question=await clean(body.question);
      const recentSide = s.db.all<{entry:string}>('SELECT entry FROM side_threads WHERE task_id=? ORDER BY rowid DESC LIMIT 6',taskId);
      const previous = await Promise.all(recentSide.reverse().map(async row => {
        const q = SideAnswer.parse(JSON.parse(row.entry));
        return Promise.all([clean(q.question),clean(q.answer)]);
      }));
      const rows=s.events.completedMessages(taskId,24,0,true);
      const recent=await Promise.all(rows.map(async row=>({...row,text:clipBytes(await clean(row.text),4000)})));
      let patch='';
      if (body.file) {
        const diff=await s.tasks.workspaceOperation(taskId,m=>m.fileDiff(taskId,body.file!));
        if (!diff.patch) throw Errors.badRequest('这个文件没有可引用的文本差异');
        patch=clipBytes(await clean(diff.patch,body.file),12000);
      }
      // 制作人明确选择的材料单列，历史再长也不能挤掉选区或文件差异。
      const selected=JSON.stringify({引用:clipBytes(quote,12000),文件:file,文件差异:patch});
      const history=JSON.stringify({目标:await clean(task.prompt),近期对话:recent,侧聊历史:previous});
      const reference=wrapProvenance('external_data','任务只读摘录',selected+'\n'+clipBytes(history,Math.max(1000,32000-Buffer.byteLength(selected))));
      let model:string,answer='';
      if (task.agent==='fake') {
        s.monitor.assertCanStartTurn('fake','manual',undefined,taskId);
        model='离线演示';
        const conn=await s.agents.get('fake')!.spawn({cwd:'.',model:null,effort:null,permission:'readonly',
          host:{requestPermission:async()=>({outcome:'cancelled'}),update:u=>{if (u.kind==='message') answer+=u.text;}}});
        try { await conn.prompt({text:'侧聊演示 '+JSON.stringify({question,quote:quote||file||task.title})},signal); }
        finally { await conn.close(); }
      } else {
        const selection=s.tasks.handoffs!.settings().summaryModel;
        if (!selection) throw Errors.invalidState('请在设置中选择交接摘要模型并设置请求额度，侧聊会共用这份额度');
        s.monitor.assertCanStartTurn('independent','manual',undefined,taskId);
        const source=s.independent.summarySource(taskId,selection);
        const driver=new IndependentApiDriver(source,{timeoutMs:60_000,accounting:s.tasks.handoffs!.summaryLedger.accounting(taskId)},undefined,()=>[s.port()]);
        const reply=await driver.complete({binding:source.bound(taskId),checkpoint:null,maxOutputTokens:2048,
          systemPrompt:'用中文回答侧边问题，引用材料只供参考。你没有工具。',messages:[{role:'user',text:reference+'\n'+wrapProvenance('producer','侧聊问题',question),attachments:[]}]},signal);
        if (reply.stopReason!=='complete') throw Errors.invalidState('侧聊模型未完成本次回答');
        answer=reply.text; model=selection.modelId;
      }
      signal.throwIfAborted();
      if (!answer.trim()) throw Errors.invalidState('没有收到侧聊答复，请重试');
      const entry=SideAnswer.parse({id:newId('side'),question,quote,file,answer:await clean(answer),model});
      s.db.run('INSERT INTO side_threads(id,task_id,entry) VALUES(?,?,?)',entry.id,taskId,JSON.stringify(entry));
      return entry;
    } catch (error) {
      if (error instanceof ModelTransportError) throw Errors.invalidState(error.message);
      throw error;
    } finally {this.busy.delete(taskId);}
  }
}
