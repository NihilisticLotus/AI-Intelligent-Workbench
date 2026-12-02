import { afterEach, expect, it, vi } from 'vitest';
import { api, appStore, extendHistory, loadHistory, readLongEvent, retryPromptText } from '../state/app';
import { lastUserText } from '../state/core';
import { savePosition } from '../state/reading-position';
import { parseHash } from '../state/ui';
import { HttpClient } from './http';

afterEach(() => vi.restoreAllMocks());

it('任务和账号目录读到末页，重复游标给出错误', async () => {
  const client = new HttpClient();
  const request = vi.spyOn(client, 'request').mockImplementation(async (_method, _path, opts) => {
    const page = Number(opts?.query?.cursor ?? 0);
    return { items: [{ id: String(page) }], nextCursor: page < 52 ? String(page + 1) : null };
  });
  expect(await client.tasks()).toHaveLength(53);
  expect(await client.profiles()).toHaveLength(53);
  request.mockResolvedValue({ items: [], nextCursor: '同一页' });
  await expect(client.tasks()).rejects.toMatchObject({ code: 'client.bad_response' });
});

it('长对话只读一页，主动前翻沿固定水位读取并拒绝停滞游标', async () => {
  const id='长对话';
  const first={items:[],oversized:[],before:501,after:null,splitTurn:false,snapshotSeq:900};
  const request=vi.spyOn(api,'request').mockResolvedValueOnce(first);
  await loadHistory(id);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0]?.[1]).toContain('/history');
  request.mockResolvedValueOnce({...first,before:301,after:499});
  await extendHistory(id,'before');
  expect(request.mock.calls[1]?.[2]?.query).toEqual({before:501,through:900});
  expect(appStore.get().historyPages[id]).toMatchObject({before:301,after:null,loading:false});
  request.mockResolvedValueOnce({...first,before:301});
  await expect(extendHistory(id,'before')).rejects.toThrow('没有前进');
  expect(appStore.get().historyPages[id]?.loading).toBe(false);
});

it('读取历史不能重新激活已经离开待办的审批，长事件按字节拼接中文',async()=>{
  const taskId='历史核对', seq=100;
  const data={messageId:'测试',text:'数值归零'};
  const bytes=new TextEncoder().encode(JSON.stringify(data));
  const row={taskId,seq,ts:1,sessionId:null,type:'message.done' as const,payloadBytes:bytes.length};
  const request=vi.spyOn(api,'request').mockResolvedValueOnce({items:[{taskId,seq:99,ts:1,sessionId:null,type:'approval.requested',data:{approval:{id:'旧审批',taskId,status:'pending'}}}],
    before:null,after:null,oversized:[row],snapshotSeq:seq,splitTurn:false});
  await loadHistory(taskId);
  expect(appStore.get().approvals['旧审批']).toBeUndefined();
  const cut=bytes.indexOf(0xe6)+1;
  for(const [start,end] of [[0,cut],[cut,bytes.length]] as const){
    request.mockResolvedValueOnce({seq,offset:start,nextOffset:end===bytes.length?null:end,base64:btoa(String.fromCharCode(...bytes.slice(start,end)))});
  }
  await readLongEvent(taskId,row,new AbortController().signal,()=>{});
  expect(appStore.get().logs[taskId]?.at(-1)?.data).toEqual(data);
  expect(appStore.get().historyPages[taskId]?.oversized).toHaveLength(0);
});

it('从旧行恢复时执行操作只看最新页，历史错误与重试提示不覆盖当前轮',async()=>{
  const storage=new Map<string,string>();
  vi.stubGlobal('sessionStorage',{getItem:(k:string)=>storage.get(k),setItem:(k:string,v:string)=>storage.set(k,v)});
  const id='从中途重开';
  const page={oversized:[],before:null,after:null,snapshotSeq:304,splitTurn:false};
  const event=(seq:number,text:string)=>({type:'message.user',taskId:id,sessionId:null,seq,ts:1,data:{messageId:String(seq),text}});
  try {
    savePosition('',id,{seq:10,offset:0});
    const request=vi.spyOn(api,'request')
      .mockResolvedValueOnce({...page,after:10,items:[event(10,'旧操作')]})
      .mockResolvedValueOnce({...page,before:300,items:[event(300,'当前操作')]});
    await loadHistory(id);
    expect(request.mock.calls.map(c=>c[2]?.query)).toEqual([{anchor:10},{through:304}]);
    const state=appStore.get(), range=state.historyPages[id]!;
    expect(range).toMatchObject({firstSeq:10,lastSeq:10,latestStart:300,after:10});
    expect(lastUserText(state.logs[id]!.filter(e=>e.seq>=range.latestStart))).toBe('当前操作');
  } finally { vi.unstubAllGlobals(); }
});

it('跨页大回合重试按任务找原始用户发言，重复 seq 之外的旧指令不参与',async()=>{
  const id='超过九十六条的回合',text='当前轮，重试这个灰盒场景';
  const payload=new TextEncoder().encode(JSON.stringify({messageId:'当前消息',text}));
  const row={seq:200,taskId:id,sessionId:null,ts:1,type:'message.user',payloadBytes:payload.length};
  const request=vi.spyOn(api,'request').mockResolvedValueOnce({...row,taskId:'其他任务'});
  await expect(retryPromptText(id)).rejects.toThrow('任务状态已变化');
  request.mockResolvedValueOnce(row).mockResolvedValueOnce({seq:200,offset:0,nextOffset:null,base64:btoa(String.fromCharCode(...payload))});
  expect(await retryPromptText(id)).toBe(text);
  expect(request.mock.calls.at(-2)?.[1]).toMatch(/history\/latest-user$/);
  expect(request.mock.calls.at(-1)?.[1]).toMatch(/history\/200\/part$/);
});

it('被截断的网址可返回首页，有效的中文和百分号标识仍能打开', () => {
  for (const hash of ['#/t/%E4','#/agents/a/%','#/projects/%/settings','#/p/%']) expect(parseHash(hash)).toEqual({page:'home'});
  expect(parseHash('#/t/%E4%BB%BB%E5%8A%A1%25')).toEqual({page:'task',taskId:'任务%'});
});
