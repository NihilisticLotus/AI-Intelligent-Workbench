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
      const question=await clean(body.question);
      const previous=this.list(taskId).slice(-6).map(q=>[q.question,q.answer]);
      // 索引在消息完成时已合并流式片段，侧聊只读取已确认的最近发言。
      const rows=s.db.all<{type:string;text:string}>(`SELECT e.type,f.text FROM events e JOIN session_search_fts f ON f.rowid=e.seq
        WHERE e.task_id=? AND e.replay=0 AND e.type IN ('message.user','message.done') ORDER BY e.seq DESC LIMIT 24`,taskId);
      let patch='';
      if (body.file) {
        const diff=await s.tasks.workspaceOperation(taskId,m=>m.fileDiff(taskId,body.file!));
        if (!diff.patch) throw Errors.badRequest('这个文件没有可引用的文本差异');
        patch=await clean(clipBytes(diff.patch,12000),body.file);
      }
      const reference=wrapProvenance('external_data','任务只读摘录',await clean(clipBytes(JSON.stringify({目标:task.prompt,近期对话:rows.reverse(),侧聊历史:previous,引用:quote,文件差异:patch}),32000)));
      let model:string,answer='';
      if (task.agent==='fake') {
        s.monitor.assertCanStartTurn('fake','manual',undefined,taskId);
        model='离线演示';
        const conn=await s.agents.get('fake')!.spawn({cwd:'.',model:null,effort:null,permission:'readonly',
          host:{requestPermission:async()=>({outcome:'cancelled'}),update:u=>{if (u.kind==='message') answer+=u.text;}}});
        try { await conn.prompt({text:'侧聊演示 '+JSON.stringify({question,quote:quote||body.file||task.title})},signal); }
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
      const entry=SideAnswer.parse({id:newId('side'),question,quote,file:body.file??null,answer:await clean(answer),model});
      s.db.run('INSERT INTO side_threads(id,task_id,entry) VALUES(?,?,?)',entry.id,taskId,JSON.stringify(entry));
      return entry;
    } catch (error) {
      if (error instanceof ModelTransportError) throw Errors.invalidState(error.message);
      throw error;
    } finally {this.busy.delete(taskId);}
  }
}
