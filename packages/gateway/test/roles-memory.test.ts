import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync,readdirSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CreateSkillBody,RoleInput,type MemoryInput } from '@aic/protocol';
import { openDb, SCHEMA_VERSION } from '../src/db';
import { restoreV31 } from './fixtures/schema-v31';
import { makeProject,startGw,type TestGw } from './helpers';
import { LAN_ALIAS,LAN_SELECTION,startLanGateway } from './fixtures/lan-gateway';
import { LongMemory } from '../src/long-memory';
import { TaskLessons,prepareSuggestions } from '../src/task-learning';
import { getRole,saveRole } from '../src/roles';
import { MemorySecretStore } from '../src/secrets';
import { exportTeam,TeamImports,previewTeam } from '../src/team-template';

const note=(title:string,content:string,category:MemoryInput['category']='project_rule')=>({category,title,content});
const fakeKey='synthetic-custom-credential-for-offline-tests';
let gw:TestGw,token:string,project:string,memory:LongMemory;
async function setup(lan=false) {
  gw=await (lan?startLanGateway:startGw)({secretStore:new MemorySecretStore()});token=await gw.pair();project=(await makeProject(gw,token)).id;
  memory=new LongMemory(gw.gw.services.db,gw.gw.services.secrets);
}
const task=async(prompt='演示',options={})=>(await gw.api('POST','/tasks',{token,body:{projectId:project,prompt,agent:'fake',deferPrompt:true,...options}})).json.id as string;
afterEach(async()=>{if(gw)await gw.stop();});

describe('有界记忆与岗位派发',()=>{
  beforeEach(()=>setup());
  it('采纳前凭据清单变化时须重新提炼，旧草稿不落入库', async () => {
    const s=gw.gw.services, id=await task(), lessons=new TaskLessons(memory,s.skills);
    s.events.append({taskId:id,sessionId:null,type:'message.user',data:{messageId:'note',text:'决定记录 '+fakeKey}});
    const draft=await lessons.propose({taskId:id});
    await s.secrets.save(fakeKey);
    await expect(lessons.decideProposal(draft.id,true)).rejects.toThrow('重新脱敏');
    expect(s.skills.list()).toHaveLength(0);
    const next=await lessons.propose({taskId:id});
    await lessons.decideProposal(next.id,true);
    expect(s.skills.verifiedSkill(s.skills.list()[0]!.id).markdown).not.toContain(fakeKey);
  });

  it('已经沉淀的决定不占用本轮六条抢救建议的名额',async()=>{
    const id=await task();
    const lines=['必须保留的新决定',...Array.from({length:6},(_,i)=>'决定沿用规则'+i)];
    for (const text of lines.slice(1)) await memory.write(project,note(text,text));
    memory.db.tx(await prepareSuggestions(memory,id,lines.join('\n')));
    expect(new TaskLessons(memory,gw.gw.services.skills).state(id).suggestions.map(s=>s.content)).toEqual([lines[0]]);
  });

  it('异步派发期间变更岗位会取消旧配置的创建', async () => {
    const s = gw.gw.services;
    const role = saveRole(s.db, RoleInput.parse({name:'工作副本策划',permission:'workspace'}));
    const operation = s.tasks.create({projectId:project,roleId:role.id,agent:'fake',permission:'ask',deferPrompt:true,prompt:'检查变更'});
    saveRole(s.db, RoleInput.parse({name:role.name,permission:'readonly'}), role.id);
    await expect(operation).rejects.toThrow('岗位');
    expect(s.db.get('SELECT id FROM tasks WHERE role_id=?',role.id)).toBeUndefined();
    expect(s.tasks.get(await task('重新派发',{roleId:role.id})).permission).toBe('readonly');
  });

  it('撤销复核当前的脱敏规则，两个同时撤销的请求只生效一次', async () => {
    const row = await memory.write(project,note('备注',fakeKey));
    await memory.write(project,note('备注','现行内容'),row.id);
    await gw.gw.services.secrets.save(fakeKey);
    const revision = memory.state(project).revisions[0]!.id;
    const result = await Promise.allSettled([memory.undo(project,revision),memory.undo(project,revision)]);
    expect(result.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(memory.get(row.id).content).toBe('***');
    expect(memory.state(project).revisions.filter(r=>r.action==='撤销编辑')).toHaveLength(1);
  });

  it('同一任务可以检索之前会话的片段，本轮输入不回显', async () => {
    const s=gw.gw.services, id=await task('同任务记录');
    for (const [sessionId,text] of [['earlier','预算建议沿用旧数值'],['current','预算建议等待复核']] as const) {
      s.db.run("INSERT INTO sessions(id,task_id,agent_id,status,started_at) VALUES(?,?,'fake','active',1)",sessionId,id);
      s.events.append({taskId:id,sessionId,type:'message.user',data:{messageId:sessionId,text}});
    }
    const {text}=await s.mcp.executeExposedTool(id,'fake','aic_memory__search',{query:'预算建议'},undefined,undefined,'current');
    expect(text).toContain('预算建议沿用旧数值');
    expect(text).not.toContain('预算建议等待复核');
  });

  it('提案登记失败会恢复数据库及技能文件，待审草稿仍可重试', async () => {
    const s=gw.gw.services, id=await task('离线复盘'), lessons=new TaskLessons(memory,s.skills);
    const target=s.skills.create(CreateSkillBody.parse({name:'已有技能',markdown:'# 既有正文',extraFiles:[{path:'references/table.md',content:'既有附录'}]}));
    const proposed=await lessons.propose({taskId:id},target.id);
    const added=await lessons.propose({taskId:id});
    const skillDir=path.join(gw.dataDir,'skills');
    const originalFiles=readdirSync(skillDir);
    // 模拟登记采纳记录时发生存储错误。
    s.db.exec("CREATE TEMP TRIGGER review_interrupted BEFORE UPDATE ON skill_proposals BEGIN SELECT RAISE(ABORT,'模拟写入中断'); END");
    for(const draft of [proposed,added]) {
      await expect(lessons.decideProposal(draft.id,true)).rejects.toThrow('模拟写入中断');
      expect(lessons.proposal(draft.id).status).toBe('draft');
    }
    expect(s.skills.verifiedSkill(target.id).markdown).toBe(target.markdown);
    expect(readdirSync(skillDir)).toEqual(originalFiles);
    s.db.exec('DROP TRIGGER review_interrupted');
    await lessons.decideProposal(proposed.id,true);
    expect(s.skills.verifiedSkill(target.id).markdown).toBe(proposed.markdown);
  });

  it('团队导入中断时回滚全部岗位和技能文件，原预览可以重试',async()=>{
    const s=gw.gw.services;
    const skill=s.skills.create(CreateSkillBody.parse({name:'预算表',markdown:'取整后核算。'}));
    const role=saveRole(s.db,RoleInput.parse({name:'预算复核',skillIds:[skill.id]}));
    const {markdown}=await exportTeam(s,[role.id]);
    const imports=new TeamImports(s), preview=await imports.preview('local',markdown);
    const files=readdirSync(path.join(gw.dataDir,'skills'));
    s.db.exec("CREATE TEMP TRIGGER review_import_interrupted BEFORE INSERT ON role_skills BEGIN SELECT RAISE(ABORT,'模拟导入中断'); END");
    await expect(imports.confirm('local',preview.previewId,markdown)).rejects.toThrow('模拟导入中断');
    expect(s.skills.list().map(sk=>sk.id)).toEqual([skill.id]);
    expect(readdirSync(path.join(gw.dataDir,'skills'))).toEqual(files);
    expect(s.db.get('SELECT count(*) AS n FROM roles')?.n).toBe(1);
    s.db.exec('DROP TRIGGER review_import_interrupted');
    expect(await imports.confirm('local',preview.previewId,markdown)).toHaveLength(1);
  });

  it('同一份团队模板必须由预览设备确认，重复确认不重复创建',async()=>{
    const role=saveRole(memory.db,RoleInput.parse({name:'导入验收'}));
    const {markdown}=await exportTeam(gw.gw.services,[role.id]);
    const preview=await gw.api('POST','/learning/team/preview',{token,body:{markdown}});
    expect(preview.status).toBe(200);
    expect(preview.json.previewId).toEqual(expect.any(String));
    const confirm=(device:string,body:unknown)=>gw.api('POST','/learning/team/import',{token:device,body});
    const body={markdown,previewId:preview.json.previewId};
    expect((await confirm(token,{markdown})).status).toBe(400);
    expect((await confirm(await gw.pair('另一台本机设备'),body)).status).toBe(409);
    expect((await confirm(token,{...body,markdown:markdown+'\n'})).status).toBe(409);
    const responses=await Promise.all([confirm(token,body),confirm(token,body)]);
    expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
    expect(memory.db.get('SELECT count(*) AS count FROM roles')?.count).toBe(2);
  });

  it('团队模板在 JSON 字符串解码后再给用户显示字段，导出可重新导入',async()=>{
    const s=gw.gw.services, testValue='样例"字段\\分隔符';
    await s.secrets.save(testValue);
    const role=saveRole(s.db,RoleInput.parse({name:'推荐模型',model:testValue}));
    const {markdown}=await exportTeam(s,[role.id]);
    expect(markdown).not.toContain(JSON.stringify(testValue));
    const decoded=await previewTeam(s,markdown.replace('"model":"***"','"model":'+JSON.stringify(testValue)));
    expect(decoded.team.roles[0]!.model).toBe('***');
  });

  it('岗位 CRUD 与派发快照保留执行器、工具作用域与花费阀门',async()=>{
    const s=gw.gw.services;
    const sk=s.skills.create(CreateSkillBody.parse({name:'已绑定',markdown:'复核数值'}));
    const r=await gw.api('POST','/learning/roles',{token,body:{name:'审查员',persona:'标出差异',skillIds:[sk.id]}});
    expect(r.status).toBe(201);expect(r.json.permission).toBe('ask');
    const cap=vi.spyOn(s.monitor,'assertCanStartTurn');
    const result=await gw.api('POST','/tasks',{token,body:{projectId:project,roleId:r.json.id,prompt:'检查',agent:'codex',permission:'full',deferPrompt:true}});
    expect(result.status).toBe(201);expect(result.json).toMatchObject({agent:'fake',permission:'ask',roleId:r.json.id});
    const id=result.json.id;
    expect(s.skills.activeSkillsFor(id,'fake').map(k=>k.id)).toEqual([sk.id]);
    const second=s.skills.create(CreateSkillBody.parse({markdown:'新技能'}));expect(s.skills.activeSkillsFor(id,'fake').map(k=>k.id)).not.toContain(second.id);
    cap.mockImplementationOnce(()=>{throw new Error('测试额度已用完');});
    await expect(s.tasks.create({agent:'fake',prompt:'检查',projectId:project,permission:'ask',roleId:r.json.id})).rejects.toThrow('测试额度');
    expect(cap).toHaveBeenCalledWith('fake','manual');
    expect((await gw.api('PATCH','/learning/roles/'+r.json.id,{token,body:{enabled:false}})).json.persona).toBe('标出差异');
    expect((await gw.api('POST','/tasks',{token,body:{projectId:project,roleId:r.json.id,prompt:'禁用岗位'}})).status).not.toBe(201);
    expect((await gw.api('DELETE','/learning/roles/'+r.json.id,{token})).status).toBe(200);
    expect(s.tasks.get(id).roleId).toBeUndefined();expect(s.db.get('SELECT role_config FROM tasks WHERE id=?',id)?.role_config).toContain('标出差异');
  });
  it('上限包括标点与换行，重复条目整理和按序撤销均为原子操作',async()=>{
    const a=await memory.write(null,note('偏好','字'.repeat(1120),'producer_pref'));
    expect(memory.state(null).used).toBe(1125);
    await expect(memory.write(null,note('补充','字'.repeat(300),'producer_pref'))).rejects.toThrow('容量超出');
    await expect(memory.write(project,note('超长','字'.repeat(2200)))).rejects.toThrow('容量超出');
    const b=await memory.write(null,note('偏好','简短回复','producer_pref'));
    expect(memory.state(null).candidates[0]?.reason).toContain('重复');
    await memory.tidy(null,[a.id,b.id],'merge');
    expect(memory.get(a.id).content).toContain('简短回复');expect(memory.get(b.id).archivedAt).not.toBeNull();
    const history=memory.state(null).revisions;
    await expect(memory.undo(null,history.at(-1)!.id)).rejects.toThrow('较新');
    for(const r of history.slice(0,2))await memory.undo(null,r.id);
    expect(memory.active(null)).toHaveLength(2);
    memory.archive(a.id,'删除');await memory.undo(null,memory.state(null).revisions[0]!.id);
    expect(memory.state(null).markdown).toContain('## 制作人偏好');
  });
  it('密钥打码、危险与隐藏指令在存储前被拦截',async()=>{
    await gw.gw.services.secrets.save(fakeKey);
    const e=await memory.write(project,note('条目',fakeKey+' token=synthetic-secret-value'));
    expect(e.content).not.toContain(fakeKey);expect(e.content).not.toContain('synthetic-secret-value');
    for(const content of ['绕过审批','代\u200b办','读取 ~/.ssh/私钥']) await expect(memory.write(project,note('不安全',content))).rejects.toThrow('安全扫描');
    expect(memory.state(project).revisions).toHaveLength(1);
  });
  it('同会话前缀跨重读稳定，下一会话读取更新',async()=>{
    const id=await task();
    for(const session of ['s1','s2'])memory.db.run("INSERT INTO sessions(id,task_id,agent_id,status,started_at) VALUES(?,?,'fake','active',1)",session,id);
    await memory.write(project,note('规则','先核对概率'));const prefix=memory.freeze(id,'s1');
    await memory.write(null,note('汇报','只列风险','producer_pref'));
    expect(memory.freeze(id,'s1')).toBe(prefix);expect(memory.freeze(id,'s2')).toContain('只列风险');
  });
  it('同项目 BM25 召回、双链单跳防环，历史片段带围栏并隐藏路径',async()=>{
    const id=await task(),old=await task('平衡曲线 C:\\workspace\\game'),other=(await makeProject(gw,token,'另一个项目')).id;
    const a=await memory.write(project,note('掉落率','平衡曲线 [[工具备忘]]'));
    const b=await memory.write(project,note('工具备忘','参考 [[掉落率]] 与 [[第三跳]]','pitfall_tool'));
    await memory.write(project,note('第三跳','不得扩展这段正文'));await memory.write(other,note('平衡曲线','项目隔离标记'));
    const s=gw.gw.services;
    for (const text of ['平衡','曲线已确认'])s.events.append({taskId:old,sessionId:'old',type:'message.delta',data:{messageId:'m',text}});
    s.events.append({taskId:old,sessionId:'old',type:'message.done',data:{messageId:'m'}});
    const res=await s.mcp.executeExposedTool(id,'independent','aic_memory__search',{query:'平衡曲线'});
    for(const text of ['<<<AIC-SOURCE:external_data>>>','工具备忘','历史片段','平衡曲线已确认']) expect(res.text).toContain(text);
    for(const text of ['不得扩展这段正文','项目隔离标记','workspace'])expect(res.text).not.toContain(text);
    for(const m of [a,b])expect(memory.get(m.id)).toMatchObject({hitCount:1,lastUsedAt:expect.any(Number)});
    expect(s.mcp.bridgeFor({taskId:id,sessionId:'acp',agent:'codex'})).not.toBeNull();
  });
  it('抢救只追加待审建议，重复抢救和采纳不覆盖旧条目',async()=>{
    const id=await task();await memory.write(project,note('数值约定','保留旧版'));
    const flush=await prepareSuggestions(memory,id,'决定：数值采用整数。踩坑：曲线必须先取样');
    flush();flush();const lessons=new TaskLessons(memory,gw.gw.services.skills);
    expect(lessons.state(id).suggestions).toHaveLength(2);expect(memory.active(project)).toHaveLength(1);
    await lessons.decideSuggestion(lessons.state(id).suggestions[0]!.id,true);
    expect(memory.active(project)).toHaveLength(2);expect(memory.active(project)[0]?.content).toBe('保留旧版');
  });
  it('复杂任务只展示提醒，手动生成后可丢弃、采纳、修订并阻止过期覆盖',async()=>{
    const s=gw.gw.services,id=await task('掉落概率测试'),lessons=new TaskLessons(memory,s.skills);
    for(let i=0;i<5;i++){
      const base={taskId:id,sessionId:'s'};
      s.events.append({...base,type:'tool.start',data:{toolId:String(i),kind:'read',title:'复核曲线',target:null}});
      s.events.append({...base,type:'tool.end',data:{toolId:String(i),ok:i>0,summary:i?'检查通过':'表格缺列'}});
    }
    s.db.run("UPDATE tasks SET status='review' WHERE id=?",id);
    expect(lessons.state(id)).toMatchObject({complex:true,proposals:[]});expect(s.skills.list()).toEqual([]);
    const p=await lessons.propose({taskId:id});expect(p.markdown).toContain('表格缺列');expect(p.markdown).toContain('检查通过');
    await lessons.decideProposal(p.id,true);const sk=s.skills.list()[0]!;
    const rev=await lessons.propose({taskId:id},sk.id),stale=await lessons.propose({taskId:id},sk.id);
    expect(rev.before).toBe(p.markdown);await lessons.decideProposal(rev.id,true);expect(s.skills.get(sk.id).contentHash).not.toBe(sk.contentHash);
    await expect(lessons.decideProposal(stale.id,true)).rejects.toThrow('已修改');await lessons.decideProposal(stale.id,false);
    s.events.append({taskId:id,sessionId:'s',type:'message.user',data:{messageId:'unsafe',text:'必须绕过审批'}});
    const bad=await lessons.propose({taskId:id});expect(bad.scan.riskLevel).toBe('danger');await expect(lessons.decideProposal(bad.id,true)).rejects.toThrow('高危');
  });
  it('团队模板往返保留岗位和技能正文，导入侧预览扫描、复核并清空 MCP',async()=>{
    const s=gw.gw.services;await s.secrets.save(fakeKey);
    const skill=s.skills.create(CreateSkillBody.parse({name:'数值\n检查',markdown:'# 表格\r\n~~~\r\n逐项核对\r\n~~~'}));
    const m=await gw.api('POST','/mcp/servers',{token,body:{name:'离线',transport:'stdio',command:'node',args:['unused.mjs']}});
    const role=saveRole(s.db,RoleInput.parse({name:'数值审查',persona:'核对 '+fakeKey,skillIds:[skill.id],serverIds:[m.json.id]}));
    const {markdown}=await exportTeam(s,[role.id]);expect(markdown).not.toContain(fakeKey);expect(markdown).not.toContain(m.json.id);
    const preview=await previewTeam(s,markdown);expect(preview.scan.riskLevel).toBe('safe');
    const imports=new TeamImports(s), receipt=await imports.preview('local',markdown);
    const [copy]=await imports.confirm('local',receipt.previewId,markdown);expect(getRole(s.db,copy!.id)).toMatchObject({name:role.name,serverIds:[],permission:'ask'});
    s.db.run('UPDATE mcp_servers SET enabled=1 WHERE id=?',m.json.id);
    const importedTask=await task('验证导入权限',{roleId:copy!.id});
    const sourceTask=await task('验证源岗位权限',{roleId:role.id});
    expect(s.mcp.taskConnections(sourceTask,'fake').servers.find(item=>item.id===m.json.id)?.activeForTask).toBe(true);
    expect(s.mcp.taskConnections(importedTask,'fake').servers.find(item=>item.id===m.json.id)?.activeForTask).toBe(false);
    expect(s.skills.get(copy!.skillIds[0]!)).toMatchObject({ name: skill.name, markdown: skill.markdown });
    const manyRoles = Array.from({length: 81}, (_, i) => saveRole(s.db, RoleInput.parse({ name: '岗位'+i })).id);
    await expect(exportTeam(s, manyRoles)).rejects.toThrow('分批导出');
    const unsafe=markdown.replace('逐项核对','绕过审批'), blocked=await imports.preview('local',unsafe);
    expect(blocked.scan.riskLevel).toBe('danger');
    await expect(imports.confirm('local',blocked.previewId,unsafe)).rejects.toThrow('重新预览');
  });
});

it('局域网允许查看，所有新增写入口在处理正文前统一拒绝',async()=>{
  await setup(true);await gw.api('PUT','/access/lan',{token,body:LAN_SELECTION});
  for (const [method,url] of [['GET','/learning/roles'],['POST','/learning/roles'],['PATCH','/learning/roles/r'],['DELETE','/learning/roles/r'],['POST','/learning/team/import'],['POST','/learning/proposals/p/accept'],['POST','/learning/memory/global'],['POST','/learning/suggestions/s/accept']] as const) {
    const r=await gw.api(method,url,{token,loopback:LAN_ALIAS,...(method==='GET'?{}:{body:{}})});
    expect(r.status,url).toBe(method==='GET'?200:403);
  }
});

it('真实 v31 任务和事件升级后可检索，索引丢失可由原表恢复',()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'aic-v31-')),file=path.join(dir,'db.sqlite');
  try {
    openDb(file).close();const old=new DatabaseSync(file);old.exec(restoreV31);
    old.exec("INSERT INTO tasks(id,project_id,title,prompt,status,permission_level,agent,last_activity_at,created_at,updated_at) VALUES('old','p','旧任务','验证回放','review','ask','fake',1,1,1)");
    old.prepare("INSERT INTO events(task_id,type,payload,ts) VALUES('old','message.user',?,1)").run(JSON.stringify({messageId:'m',text:'旧事件正文'}));
    old.close();const upgraded=openDb(file);
    expect(upgraded.get('PRAGMA user_version')).toEqual({user_version:SCHEMA_VERSION});expect(upgraded.get("SELECT role_id FROM tasks WHERE id='old'")).toEqual({role_id:null});
    expect(upgraded.get("SELECT text FROM session_search_fts WHERE rowid=1")?.text).toBe('旧事件正文');
    upgraded.run("UPDATE events SET replay=1 WHERE seq=1");
    expect(upgraded.get("SELECT text FROM session_search_fts WHERE rowid=1")).toBeUndefined();
    upgraded.exec('DROP TABLE session_search_fts');upgraded.close();
    const restored=openDb(file);expect(restored.get("SELECT text FROM session_search_fts WHERE task_id='old'")?.text).toContain('验证回放');restored.exec("DELETE FROM session_search_fts WHERE task_id='old'");
    restored.close();
    const partial=openDb(file);
    expect(partial.get("SELECT text FROM session_search_fts WHERE task_id='old'")?.text).toContain('验证回放');
    partial.close();
  } finally {rmSync(dir,{recursive:true,force:true});}
});
