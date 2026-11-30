import { Hono } from 'hono';
import { MemoryInput,MemoryTidyBody,ProposalRequest,RoleInput,RolePatch,TeamExportBody,TeamImportBody,TeamMarkdown } from '@aic/protocol';
import type { Services } from '../services';
import { redactorFor,safeInstructions } from '../long-memory';
import { listRoles,getRole,saveRole } from '../roles';
import { exportTeam,TeamImports } from '../team-template';
import { TaskLessons } from '../task-learning';
import { requireLocal } from './access-guard';
import { readBody,type Env } from './app';
import { Errors } from '../util';

export function learningRoutes(s:Services) {
  const r=new Hono<Env>();
  const memory=s.longMemory;
  const teams=new TeamImports(s);
  const lessons=new TaskLessons(memory,s.skills);
  r.use('*',async(c,next)=>{
    if (c.req.method!=='GET') requireLocal(c,'请在这台电脑上管理岗位、记忆和技能草稿');
    await next();
  });
  async function cleanRole(input:RoleInput) {
    const generationEffort=input.independent?.generation.effort;
    const raw=[...Object.values(input).filter(v=>typeof v==='string'),generationEffort].join('\n');
    safeInstructions(raw);
    const redact=await redactorFor(s.secrets,raw);
    if (/[\r\n]/.test(input.name)) throw Errors.badRequest('岗位名称必须在一行内');
    const independent=input.independent && generationEffort ? {...input.independent,
      generation:{...input.independent.generation,effort:redact.text(generationEffort)}} : input.independent;
    return RoleInput.parse({...input,independent,name:redact.text(input.name),persona:redact.text(input.persona),icon:redact.text(input.icon),
      model:input.model?redact.text(input.model):null,effort:input.effort?redact.text(input.effort):null});
  }
  r.get('/roles',c=>c.json(listRoles(s.db)));
  r.get('/roles/:id',c=>c.json(getRole(s.db,c.req.param('id'))));
  r.post('/roles',async c=>c.json(saveRole(s.db,await cleanRole(await readBody(c,RoleInput))),201));
  r.patch('/roles/:id',async c=>{
    const id=c.req.param('id'), patch=await readBody(c,RolePatch);
    const previous=getRole(s.db,id);
    const {id:roleId,...old}=previous;
    const next=await cleanRole(RoleInput.parse({...old,...patch}));
    if (JSON.stringify(getRole(s.db,roleId))!==JSON.stringify(previous)) throw Errors.conflict('岗位已经修改，请刷新');
    return c.json(saveRole(s.db,next,id));
  });
  r.delete('/roles/:id',c=>{getRole(s.db,c.req.param('id'));s.db.run('DELETE FROM roles WHERE id=?',c.req.param('id'));return c.json({ok:true});});
  r.post('/team/export',async c=>c.json(await exportTeam(s,(await readBody(c,TeamExportBody)).roleIds)));
  r.post('/team/preview',async c=>c.json(await teams.preview(c.get('device').id,(await readBody(c,TeamMarkdown)).markdown)));
  r.post('/team/import',async c=>{
    const {previewId,markdown}=await readBody(c,TeamImportBody);
    return c.json(await teams.confirm(c.get('device').id,previewId,markdown),201);
  });
  const scope=(key:string)=>key==='global'?null:key;
  r.get('/memory/:scope',c=>c.json(memory.state(scope(c.req.param('scope')))));
  r.post('/memory/:scope',async c=>c.json(await memory.write(scope(c.req.param('scope')),await readBody(c,MemoryInput)),201));
  r.patch('/memory/:scope/:id',async c=>c.json(await memory.write(scope(c.req.param('scope')),await readBody(c,MemoryInput),c.req.param('id'))));
  r.delete('/memory/:scope/:id',c=>{
    const id=c.req.param('id');
    if(memory.get(id).projectId!==scope(c.req.param('scope'))) throw Errors.notFound('记忆不属于当前区域');
    memory.archive(id,'删除'); return c.json({ok:true});
  });
  r.post('/memory/:scope/tidy',async c=>{
    const b=await readBody(c,MemoryTidyBody);await memory.tidy(scope(c.req.param('scope')),b.ids,b.action);return c.json({ok:true});
  });
  r.post('/memory/:scope/undo/:rev',async c=>{await memory.undo(scope(c.req.param('scope')),c.req.param('rev'));return c.json({ok:true});});
  r.get('/tasks/:id',c=>c.json(lessons.state(c.req.param('id'))));
  r.post('/tasks/:id/proposals',async c=>c.json(await lessons.propose({taskId:c.req.param('id')},(await readBody(c,ProposalRequest)).targetId),201));
  r.post('/playbooks/:id/proposals',async c=>c.json(await lessons.propose({memoryId:c.req.param('id')},(await readBody(c,ProposalRequest)).targetId),201));
  r.post('/suggestions/:id/accept',async c=>{await lessons.decideSuggestion(c.req.param('id'),true);return c.json({ok:true});});
  r.delete('/suggestions/:id',async c=>{await lessons.decideSuggestion(c.req.param('id'),false);return c.json({ok:true});});
  r.post('/proposals/:id/accept',async c=>{await lessons.decideProposal(c.req.param('id'),true);return c.json({ok:true});});
  r.delete('/proposals/:id',async c=>{await lessons.decideProposal(c.req.param('id'),false);return c.json({ok:true});});
  return r;
}
