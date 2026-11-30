import { CreateSkillBody, RoleInput, TeamMarkdown, TeamPackage, TeamPreview } from '@aic/protocol';
import type { Services } from './services';
import { getRole,saveRole } from './roles';
import { redactorFor } from './long-memory';
import { scanSkillPackage } from './skills/scanner';
import { Errors } from './util';

/** 每节的围栏长度随正文调整，技能中的代码块和二级标题可以原样往返。 */
function section(kind:string,name:string,config:object,body:string) {
  let fenceLength = 3;
  for (const match of body.matchAll(/^~+/gm)) fenceLength = Math.max(fenceLength, match[0].length + 1);
  const fence = '~'.repeat(fenceLength);
  const heading = name.replace(/[\r\n]+/g, ' ');
  const metadata = heading === name ? config : { ...config, name };
  return '## '+kind+' · '+heading+'\n\n配置 '+JSON.stringify(metadata)+'\n\n'+fence+'markdown\n'+body+'\n'+fence;
}
export async function exportTeam(s:Services,ids:string[]) {
  const roles = [...new Set(ids)].map(id => getRole(s.db, id));
  const skillIds = [...new Set(roles.flatMap(role => role.skillIds))];
  if (roles.length > 80 || skillIds.length > 128) {
    throw Errors.tooLarge('每份团队模板最多包含 80 个岗位和 128 项技能，请分批导出');
  }
  const skills = skillIds.map(id => s.skills.verifiedSkill(id));
  const keys=new Map(skills.map((sk,i)=>[sk.id,'skill-'+(i+1)]));
  const parts=['# 制作班底','团队模板 v1'];
  for (const r of roles) {
    const model=r.independent?s.db.get<{remote_model_id:string}>('SELECT remote_model_id FROM independent_models WHERE id=?',r.independent.selection.modelId)?.remote_model_id:r.model;
    parts.push(section('岗位',r.name,{icon:r.icon,color:r.color,agent:r.agent,model:model??null,
      effort:r.effort??r.independent?.generation.effort??null,skills:r.skillIds.map(id=>keys.get(id))},r.persona));
  }
  for (const sk of skills) parts.push(section('技能',sk.name,{key:keys.get(sk.id)},sk.markdown));
  const raw=parts.join('\n\n')+'\n';
  const redactor=await redactorFor(s.secrets,raw);
  const markdown=redactor.text(raw);
  if (!TeamMarkdown.safeParse({markdown}).success || Buffer.byteLength(JSON.stringify({markdown}))>950000) throw Errors.tooLarge('团队模板过大，请分批导出岗位');
  return {markdown};
}
export async function previewTeam(s:Services,text:string):Promise<TeamPreview> {
  const redact=await redactorFor(s.secrets,text);
  const raw=redact.text(text).replace(/\r\n/g,'\n').trimEnd();
  const header='# 制作班底\n\n团队模板 v1';
  if (!raw.startsWith(header)) throw Errors.badRequest('请选择工作台导出的团队模板 v1');
  let rest=raw.slice(header.length);
  const roles=[], skills=[];
  while (rest) {
    const m=/^\n\n## (岗位|技能) · ([^\n]+)\n\n配置 ([^\n]+)\n\n(~{3,})markdown\n/.exec(rest);
    if (!m) throw Errors.badRequest('团队模板段落格式不正确');
    rest=rest.slice(m[0].length);
    const end=new RegExp('(?:^|\\n)'+m[4]+'(?=\\n|$)').exec(rest);
    if (!end) throw Errors.badRequest('模板正文围栏不完整');
    const body=rest.slice(0,end.index);
    rest=rest.slice(end.index+end[0].length);
    let config;
    try {config=JSON.parse(m[3]!);} catch {throw Errors.badRequest('模板配置格式不正确');}
    if (m[1]==='岗位') roles.push({...config,name:m[2],persona:body});
    else skills.push({...config,name:config?.name ?? m[2],markdown:body});
  }
  const result=TeamPackage.safeParse({roles,skills,version:1});
  if (!result.success) throw Errors.badRequest('模板包含未知配置或字段超限');
  const keys=new Set(result.data.skills.map(sk=>sk.key));
  if (keys.size!==skills.length || result.data.roles.some(r=>r.skills.some(k=>!keys.has(k)))) throw Errors.badRequest('技能编号重复或岗位引用了缺失的技能');
  const scan=scanSkillPackage([{path:'team.md',content:raw},...result.data.roles.map((r,i)=>({path:'roles/'+i+'.md',content:Object.values(r).join('\n')})),
    ...result.data.skills.map((sk,i)=>({path:'skills/'+i+'/SKILL.md',content:sk.name+'\n'+sk.markdown}))]);
  return {team:result.data,scan};
}
export async function importTeam(s:Services,text:string) {
  const {team,scan}=await previewTeam(s,text);
  if (scan.riskLevel==='danger') throw Errors.badRequest('模板含高危内容，无法导入');
  return s.db.tx(()=>{
    const skills=new Map<string,string>();
    try {
      for (const sk of team.skills) skills.set(sk.key,s.skills.create(CreateSkillBody.parse({name:sk.name,markdown:sk.markdown})).id);
      return team.roles.map(({skills:bindings,...r})=>saveRole(s.db,RoleInput.parse({...r,skillIds:bindings.map(k=>skills.get(k)),serverIds:[],
        permission:'ask',enabled:r.agent!=='independent'})));
    } catch(error) {
      for (const id of skills.values()) s.skills.delete(id);
      throw error;
    }
  });
}
