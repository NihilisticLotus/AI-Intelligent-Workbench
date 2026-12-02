import { afterEach, describe, expect, it, vi } from 'vitest';
import { access, link, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { AccessConfirmRequest, WorkspaceReclaimList, WorkspaceReclaimPreview } from '@aic/protocol';
import { makeProject, testGate, WsClient, type ReqOpts, type TestGw } from './helpers';
import { LAN_ALIAS, LAN_SELECTION, startLanGateway } from './fixtures/lan-gateway';
import { MemorySecretStore } from '../src/secrets';

let server: TestGw | undefined;
afterEach(async () => { vi.restoreAllMocks(); await server?.stop(); server = undefined; });

async function setup(kind: 'copy'|'worktree' = 'worktree', nested = false, finish = true) {
  const t = server = await startLanGateway({secretStore:new MemorySecretStore()});
  const token = await t.pair(), project = await makeProject(t,token);
  const manager = t.gw.services.workspaces;
  await writeFile(path.join(project.path,'角色.txt'),'起始角色\n');
  await writeFile(path.join(project.path,'.gitignore'),'*.cache\n');
  if (nested) {
    await mkdir(path.join(project.path,'素材','分镜'),{recursive:true});
    await writeFile(path.join(project.path,'素材','分镜','角色.txt'),'交付的分镜');
  }
  if (kind === 'worktree') {
    await writeFile(path.join(project.path,'.gitattributes'),'*.txt text eol=lf\n');
    for (const args of [['init','-b','main'],['add','--all'],['commit','-m','起始版本']])
      await manager.git.checked(args,{cwd:project.path});
  }
  const create = async () => {
    const task = await t.api('POST','/tasks',{token,body:{projectId:project.id,prompt:'核对角色',agent:'fake',deferPrompt:true}});
    expect(task.status).toBe(201);
    return {id:task.json.id as string, root:task.json.workspace.path as string};
  };
  const {id,root} = await create();
  await writeFile(path.join(root,'角色.txt'),'已交付的角色\n');
  if (kind === 'copy') await manager.snapshot(id,'制作完成');
  const deliver = async () => {
    const merged = await t.api('POST','/tasks/'+id+'/merge',{token,body:{strategy:'squash',message:'交付角色'}});
    expect(merged.json.status).toBe(kind === 'copy' ? 'applied' : 'merged');
  };
  if (finish) await deliver();
  const url='/tasks/'+id+'/workspace/reclaim', list='/projects/'+project.id+'/workspace-reclaims';
  const preview = async (options:ReqOpts={token}) => WorkspaceReclaimPreview.parse((await t.api('GET',url,options)).json);
  const confirm = (revision:string|null,options:ReqOpts={token}) => t.api('POST',url,{...options,body:{revision}});
  return {t,token,project,manager,create,id,root,url,list,preview,confirm,deliver};
}

describe('工作副本安全回收',{timeout:60000},()=>{
  it('任务说明在落盘与记账之间时，回收预览等待一致的写入结果（ISSUE-0225）',async()=>{
    const f=await setup(), lock='artifacts:'+f.id;
    // 先等待刚创建任务时自动排队的说明发布完成。
    await f.manager.writeTaskArtifacts(f.id,new Map([['.aic/TASK.md','出发前的说明']]));
    const internals=f.manager as unknown as {guardedTransfer(...args:unknown[]):Promise<void>;pending:Map<string,Promise<unknown>>};
    const transfer=internals.guardedTransfer.bind(f.manager);
    const diskWritten=testGate(), allowReceipt=testGate();
    vi.spyOn(internals,'guardedTransfer').mockImplementation(async(...args)=>{
      await transfer(...args); diskWritten.open(); await allowReceipt.wait;
    });
    const writer=f.manager.writeTaskArtifacts(f.id,new Map([['.aic/TASK.md','制作人刚确认的新说明']]));
    await diskWritten.wait;
    const writerTail=internals.pending.get(lock);
    const result=f.manager.previewReclaim(f.id,'离线设备',f.t.gw.services.tasks.workspaceReclaimActive);
    try {
      // 旧读者直接进入核对，让它在旧收据窗口内读完；排在写者之后的读者只能在放行后读取。
      if (internals.pending.get(lock)===writerTail) await result;
    } finally { allowReceipt.open(); await writer; }
    expect(await result).toMatchObject({status:'ready',changedCount:0});
  });

  it('Git 交付能给受跟踪文件记下字节凭据，临时工件消失后仍可正常回收（ISSUE-0225）',async()=>{
    const f=await setup('worktree',false,false);
    await f.manager.writeTaskArtifacts(f.id,new Map([['.aic/TASK.md','交付核对']]));
    const source=path.join(f.t.dataDir,'临时素材.txt'), transient=path.join(f.root,'.aic','临时说明.txt');
    await writeFile(source,'仅作临时工件');
    await link(source,transient);
    await f.deliver();
    expect(await f.preview()).toMatchObject({status:'unavailable',revision:null});
    await rm(transient);
    expect(await f.preview()).toMatchObject({status:'ready',changedCount:0});
    expect(await readFile(source,'utf8')).toBe('仅作临时工件');
  });
  it('到期后交付副本里新写的忽略文件在旧自动清理入口仍然保留（ISSUE-0219）',async()=>{
    const f=await setup();
    const extra = path.join(f.root,'新草稿.cache');
    await writeFile(extra,'还没有交付');
    const result = await f.manager.cleanup(undefined,Date.now()+8*86400000);
    expect(result.removed).toEqual([]);
    expect(await readFile(extra,'utf8')).toBe('还没有交付');
    expect(f.manager.operation(f.id)?.removedAt).toBeNull();
  });

  it.each(['copy','worktree'] as const)('只回收指定的已交付 %s，保留独立副本、原项目和操作记录',async kind=>{
    const f=await setup(kind), other=await f.create();
    const candidates=WorkspaceReclaimList.parse((await f.t.api('GET',f.list,{token:f.token})).json);
    expect(candidates.items).toEqual(expect.arrayContaining([
      expect.objectContaining({taskId:f.id,kind,state:'finished'}),expect.objectContaining({taskId:other.id,state:'active'})]));
    const first=await f.preview();
    expect(first).toMatchObject({status:'ready',changedCount:0});
    const replies=await Promise.all([f.confirm(first.revision),f.confirm(first.revision)]);
    expect(replies.map(r=>r.status).sort()).toEqual([200,409]);
    expect((await f.confirm(first.revision)).json.message).toContain('已回收');
    expect(await f.preview()).toMatchObject({status:'unavailable',reason:expect.stringContaining('已回收')});
    expect(f.manager.operation(f.id)?.removedAt).toBeTypeOf('number');
    expect((await f.t.api('GET','/tasks/'+f.id,{token:f.token})).json.workspace.path).toBeNull();
    await expect(access(f.root)).rejects.toMatchObject({code:'ENOENT'});
    expect(await readFile(path.join(f.project.path,'角色.txt'),'utf8')).toBe('已交付的角色\n');
    await access(other.root);
  });

  it.each(['copy','worktree'] as const)('确认 %s 前重新检查未快照文件、空目录、会话占用与设备',async kind=>{
    const f=await setup(kind);
    const first = await f.preview();
    expect(first.status).toBe('ready');
    expect((await f.confirm(first.revision,{token:await f.t.pair('另一台设备')})).status).toBe(409);
    await writeFile(path.join(f.root,'未快照.cache'),'保留');
    await mkdir(path.join(f.root,'空镜头目录'));
    expect((await f.confirm(first.revision)).status).toBe(409);
    expect(await f.preview()).toMatchObject({status:'dirty',changedCount:2,revision:null});
    const alias=await f.create(), db=f.t.gw.services.db;
    db.run("UPDATE tasks SET workspace_path=? WHERE id=?",f.root,alias.id);
    expect(await f.preview()).toMatchObject({status:'busy',revision:null});
    db.run("UPDATE tasks SET status='merged' WHERE id=?",alias.id);
    db.run("INSERT INTO sessions(id,task_id,agent_id,status,started_at) VALUES(?,?,?,'active',1)",'占用会话',alias.id,'fake');
    expect(await f.preview()).toMatchObject({status:'busy',revision:null});
    db.run("UPDATE sessions SET status='ended' WHERE id='占用会话'");
    expect(await f.preview()).toMatchObject({status:'dirty'});
    expect(await readFile(path.join(f.root,'未快照.cache'),'utf8')).toBe('保留');
  });

  it('Git 暂存区、忽略标记、新提交和旧压缩合并无交付凭据时保留',async()=>{
    const f=await setup(),opts={cwd:f.root},git=f.manager.git;
    const file=path.join(f.root,'角色.txt');
    await writeFile(file,'已交付的角色\r\n');
    expect((await git.run(['diff','--quiet'],opts)).code).toBe(0);
    expect(await f.preview()).toMatchObject({status:'dirty',revision:null});
    await writeFile(file,'已交付的角色\n');
    await git.checked(['update-index','--assume-unchanged','角色.txt'],opts);
    await writeFile(file,'用户修改');
    expect(await f.preview()).toMatchObject({status:'dirty'});
    await git.checked(['update-index','--no-assume-unchanged','角色.txt'],opts);
    await git.checked(['add','--','角色.txt'],opts);
    await writeFile(file,'已交付的角色\n');
    expect(await f.preview()).toMatchObject({status:'dirty'});
    await git.checked(['reset','HEAD','--','角色.txt'],opts);
    await git.checked(['commit','--allow-empty','-m','用户后来的历史'],opts);
    expect(await f.preview()).toMatchObject({status:'dirty',revision:null});
    const record=f.manager.get(f.id)!; delete record.deliveredHead;
    f.t.gw.services.db.run('UPDATE workspace_records SET record_json=? WHERE task_id=?',JSON.stringify(record),f.id);
    expect(await f.preview()).toMatchObject({status:'unavailable',revision:null});
  });

  it('另登记无任务的项目根或子目录时保留副本（ISSUE-0224）',async()=>{
    const f=await setup();
    for (const source of [f.root,path.join(f.root,'项目说明')]) {
      if (source!==f.root) await mkdir(source);
      const created=await f.t.api('POST','/projects',{token:f.token,body:{name:'另一处制作项目',path:source}});
      expect(created.status).toBe(201);
      expect(await f.preview()).toMatchObject({status:'busy',revision:null,reason:expect.stringContaining('项目列表')});
      expect((await f.manager.cleanup(undefined,Date.now()+8*86400000)).removed).toEqual([]);
      await access(source);
      f.t.gw.services.db.run('DELETE FROM projects WHERE id=?',created.json.id);
    }
  });

  it('配对手机逐任务等电脑确认，确认期间的改动、过期或重放票据均保留副本',async()=>{
    const f=await setup();
    for (const [method,url] of [['GET',f.list],['GET',f.url],['POST',f.url]] as const) {
      expect((await f.t.api(method,url)).status).toBe(401);
      const invalidHeaders: Record<string,string>[] = [{origin:'https://outside.invalid'},{host:'outside.invalid'}];
      for (const headers of invalidHeaders)
        expect((await f.t.api(method,url,{token:f.token,headers})).status).toBe(403);
    }
    const ticket=(await f.preview()).revision;
    const clock=vi.spyOn(Date,'now').mockReturnValue(Date.now()+6*60_000);
    expect((await f.confirm(ticket)).status).toBe(409);
    clock.mockRestore();
    expect((await f.t.api('PUT','/access/lan',{token:f.token,body:LAN_SELECTION})).status).toBe(200);
    const desktop=await WsClient.connect(f.t.port,f.token);
    try {
      await desktop.call({op:'subscribe',data:{lastSeq:f.t.gw.services.events.lastSeq()}});
      const code=await f.t.api('POST','/pairing/local-code',{token:f.token});
      const pair=await f.t.api('POST','/pairing/complete',{loopback:LAN_ALIAS,body:{code:code.json.code,deviceName:'回收手机'}});
      const grant='/pairing/requests/'+pair.json.id;
      expect((await f.t.api('POST',grant+'/decision',{token:f.token,body:{allow:true}})).status).toBe(200);
      const phone=await f.t.api('GET',grant,{loopback:LAN_ALIAS});
      const options:ReqOpts={loopback:LAN_ALIAS,cookie:String(phone.headers['set-cookie']).split(';')[0]!,key:phone.json.key};
      expect(WorkspaceReclaimList.parse((await f.t.api('GET',f.list,options)).json).items.length).toBe(1);
      for (const edit of [true,false]) {
        const preview=await f.preview(options);
        const seq=f.t.gw.services.events.lastSeq(), request=f.confirm(preview.revision,options);
        const event=AccessConfirmRequest.parse((await desktop.waitEvent(e=>e.type==='access.confirm_requested' && e.seq>seq)).data);
        expect(event).toMatchObject({operation:'workspace.reclaim',objectId:f.id,deviceName:'回收手机'});
        const decision='/access/confirmations/'+event.id+'/decision';
        expect((await f.t.api('POST',decision,{...options,body:{allow:true}})).status).toBe(403);
        await access(f.root);
        const temporary=path.join(f.root,'等待电脑时.cache');
        if (edit) await writeFile(temporary,'另一方写入');
        expect((await f.t.api('POST',decision,{token:f.token,body:{allow:true}})).status).toBe(200);
        expect((await request).status).toBe(edit?409:200);
        expect(f.t.gw.services.accessAudit.list(undefined,100).items.find(item=>item.action==='workspace.reclaim'))
          .toMatchObject({objectId:f.id,result:edit?'failed':'ok'});
        if (edit) { expect(await readFile(temporary,'utf8')).toBe('另一方写入'); await rm(temporary); }
        expect((await f.confirm(preview.revision,options)).status).toBe(409);
      }
    } finally { await desktop.close(); }
  });

  it('临时搬移之后出现新文件时整份退回，重启也可从迁移登记恢复原位置',async()=>{
    const f=await setup(),first=await f.preview();
    const git=f.manager.git, real=git.checked.bind(git);
    const spy=vi.spyOn(git,'checked').mockImplementation(async(args,opts)=>{
      const result=await real(args,opts);
      if (args[0]==='worktree' && args[1]==='move' && args[2]===f.root)
        await writeFile(path.join(args[3]!,'抢写.cache'),'抢写时的内容');
      return result;
    });
    expect((await f.confirm(first.revision)).status).toBe(409);
    spy.mockRestore();
    expect(await readFile(path.join(f.root,'抢写.cache'),'utf8')).toBe('抢写时的内容');
    const record=f.manager.get(f.id)!, nonce=randomUUID();
    record.reclaimMove={nonce,digest:'模拟先落盘的预览摘要',phase:'moving'};
    f.t.gw.services.db.run('UPDATE workspace_records SET record_json=? WHERE task_id=?',JSON.stringify(record),f.id);
    await git.checked(['worktree','move',f.root,path.join(path.dirname(f.root),'reclaim_'+nonce)],{cwd:f.project.path});
    expect(await f.manager.recoverOperations()).toEqual([]);
    expect(f.manager.get(f.id)?.reclaimMove).toBeUndefined();
    expect(await readFile(path.join(f.root,'抢写.cache'),'utf8')).toBe('抢写时的内容');
  });

  it.each(['copy','worktree'] as const)('回收 %s 后中断只剩已核实的嵌套空目录时，重启完成原操作（ISSUE-0219）',async kind=>{
    const f=await setup(kind,true), record=f.manager.get(f.id)!, nonce=randomUUID();
    const parked=path.join(path.dirname(f.root),'reclaim_'+nonce);
    if (kind==='worktree') await f.manager.git.checked(['worktree','move',f.root,parked],{cwd:f.project.path});
    else await rename(f.root,parked);
    const dirs:string[]=[],files:string[]=[];
    async function scan(rel:string) {
      for (const entry of await readdir(path.join(parked,rel),{withFileTypes:true})) {
        const name=rel ? rel+'/'+entry.name : entry.name;
        if (entry.isDirectory()) { dirs.push(name); await scan(name); }
        else { expect(entry.isFile()).toBe(true); files.push(name); }
      }
    }
    await scan('');
    expect(dirs).toContain('素材/分镜');
    record.reclaimMove={nonce,digest:'执行中断的离线夹具',phase:'verified',directories:dirs};
    f.t.gw.services.db.run('UPDATE workspace_records SET record_json=? WHERE task_id=?',JSON.stringify(record),f.id);
    // 模拟系统已关闭文件句柄，尚未移除目录时退出。
    for (const name of files) await rm(path.join(parked,name));
    expect(await f.manager.recoverOperations()).toEqual([]);
    expect(f.manager.operation(f.id)?.removedAt).toBeTypeOf('number');
    await expect(access(parked)).rejects.toMatchObject({code:'ENOENT'});
    await expect(access(f.root)).rejects.toMatchObject({code:'ENOENT'});
    expect(await readFile(path.join(f.project.path,'素材','分镜','角色.txt'),'utf8')).toBe('交付的分镜');
  });

  it('文件或目录带 NTFS 备用流时保留全部文件与流',async()=>{
    const f=await setup('worktree',true);
    for (const relative of ['角色.txt','素材']) {
      const stream=path.join(f.root,relative)+':制作草稿';
      await writeFile(stream,'另存的草稿');
      const {revision}=await f.preview();
      expect((await f.confirm(revision)).status).toBe(409);
      expect(await readFile(stream,'utf8')).toBe('另存的草稿');
      expect(await readFile(path.join(f.root,'素材','分镜','角色.txt'),'utf8')).toBe('交付的分镜');
      await rm(stream);
    }
  });
});
