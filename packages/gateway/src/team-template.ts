import { CreateSkillBody, RoleInput, TeamMarkdown, TeamPackage } from '@aic/protocol';
import type { Services } from './services';
import { getRole, saveRole } from './roles';
import { hashText, redactorFor } from './long-memory';
import { scanSkillPackage } from './skills/scanner';
import { Errors, newId } from './util';

const header = '# 制作班底\n\n团队模板 v1';

/** 围栏长度随正文调整，技能中的代码块和标题可以原样往返。 */
function section(kind: string, name: string, config: object, body: string) {
  let fenceLength = 3;
  for (const match of body.matchAll(/^~+/gm)) fenceLength = Math.max(fenceLength, match[0].length + 1);
  const fence = '~'.repeat(fenceLength);
  const heading = name.replace(/[\r\n]+/g, ' ');
  const metadata = heading === name ? config : { ...config, name };
  return '## '+kind+' · '+heading+'\n\n配置 '+JSON.stringify(metadata)+'\n\n'+fence+'markdown\n'+body+'\n'+fence;
}

function renderTeam(team: TeamPackage) {
  const roles = team.roles.map(({name, persona, ...config}) => section('岗位', name, config, persona));
  const skills = team.skills.map(skill => section('技能', skill.name, {key: skill.key}, skill.markdown));
  return [header, ...roles, ...skills].join('\n\n')+'\n';
}

/** 在 JSON 编码前或解码后处理字段。模板内的技能编号只用于引用，始终在本次模板重新编号。 */
async function cleanTeam(s: Services, team: TeamPackage): Promise<TeamPackage> {
  const fields = team.roles.flatMap(r => [r.name, r.persona, r.icon, r.model, r.effort]);
  const redact = await redactorFor(s.secrets, [...fields, ...team.skills.flatMap(sk => [sk.name, sk.markdown])].join('\n'));
  const keys = new Map(team.skills.map((sk, i) => [sk.key, 'skill-'+(i+1)]));
  if (keys.size !== team.skills.length || team.roles.some(r => r.skills.some(key => !keys.has(key)))) {
    throw Errors.badRequest('技能编号重复或岗位引用了缺失的技能');
  }
  return {
    version: 1,
    roles: team.roles.map(r => ({ ...r, name: redact.text(r.name), icon: redact.text(r.icon), persona: redact.text(r.persona),
      model: r.model && redact.text(r.model), effort: r.effort && redact.text(r.effort), skills: r.skills.map(key => keys.get(key)!) })),
    skills: team.skills.map(sk => ({key: keys.get(sk.key)!, name: redact.text(sk.name), markdown: redact.text(sk.markdown)})),
  };
}

export async function exportTeam(s: Services, ids: string[]) {
  const roles = [...new Set(ids)].map(id => getRole(s.db, id));
  const skillIds = [...new Set(roles.flatMap(role => role.skillIds))];
  if (roles.length > 80 || skillIds.length > 128) throw Errors.tooLarge('每份团队模板最多包含 80 个岗位和 128 项技能，请分批导出');
  const skills = skillIds.map(id => s.skills.verifiedSkill(id));
  const team = await cleanTeam(s, {
    version: 1,
    roles: roles.map(r => {
      const model = r.independent ? s.db.get<{remote_model_id:string}>('SELECT remote_model_id FROM independent_models WHERE id=?',r.independent.selection.modelId)?.remote_model_id : r.model;
      return {name:r.name,icon:r.icon,color:r.color,agent:r.agent,model:model??null,effort:r.independent?.generation.effort??r.effort,persona:r.persona,skills:r.skillIds};
    }),
    skills: skills.map(sk => ({key: sk.id, name: sk.name, markdown: sk.markdown})),
  });
  const markdown = renderTeam(team);
  if (!TeamMarkdown.safeParse({markdown}).success || Buffer.byteLength(JSON.stringify({markdown})) > 950000) throw Errors.tooLarge('团队模板过大，请分批导出岗位');
  return {markdown};
}

export async function previewTeam(s: Services, text: string) {
  const heading = /^# 制作班底\r?\n\r?\n团队模板 v1/.exec(text);
  if (!heading) throw Errors.badRequest('请选择工作台导出的团队模板 v1');
  let rest = text.trimEnd().slice(heading[0].length);
  const roles = [], skills = [];
  while (rest) {
    const match = /^\r?\n\r?\n## (岗位|技能) · ([^\r\n]+)\r?\n\r?\n配置 ([^\r\n]+)\r?\n\r?\n(~{3,})markdown\r?\n/.exec(rest);
    if (!match) throw Errors.badRequest('团队模板段落格式不正确');
    rest = rest.slice(match[0].length);
    const end = new RegExp('(?:^|\\r?\\n)'+match[4]+'(?=\\r?\\n|$)').exec(rest);
    if (!end) throw Errors.badRequest('模板正文围栏不完整');
    const body = rest.slice(0, end.index);
    rest = rest.slice(end.index+end[0].length);
    let config;
    try { config = JSON.parse(match[3]!); } catch { throw Errors.badRequest('模板配置格式不正确'); }
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw Errors.badRequest('模板配置必须是对象');
    if (match[1] === '岗位') roles.push({...config, name: match[2], persona: body});
    else skills.push({...config, name: config.name ?? match[2], markdown: body});
  }
  const parsed = TeamPackage.safeParse({roles, skills, version:1});
  if (!parsed.success) throw Errors.badRequest('模板包含未知配置或字段超限');
  const team = await cleanTeam(s, parsed.data);
  const scan = scanSkillPackage([{path:'team.md',content:renderTeam(team)},
    ...team.roles.map((r,i) => ({path:'roles/'+i+'.md',content:Object.values(r).join('\n')})),
    ...team.skills.map((sk,i) => ({path:'skills/'+i+'/SKILL.md',content:sk.name+'\n'+sk.markdown}))]);
  return {team, scan};
}

function saveTeam(s: Services, team: TeamPackage) {
  return s.db.tx(() => {
    const skills = new Map(team.skills.map(sk => [sk.key, s.skills.create(CreateSkillBody.parse({name:sk.name, markdown:sk.markdown})).id]));
    return team.roles.map(({skills:bindings,...role}) => saveRole(s.db, RoleInput.parse({...role,
      skillIds:bindings.map(key=>skills.get(key)),serverIds:[],permission:'ask',enabled:role.agent!=='independent'})));
  });
}

/** 只保存摘要。本机设备只能确认它刚核对过的预览，每份预览只生效一次。 */
export class TeamImports {
  private pending = new Map<string, {device: string; source: string; team: string; expires: number}>();
  constructor(private readonly services: Services) {}

  async preview(device: string, markdown: string) {
    const result = await previewTeam(this.services, markdown);
    const previewId = newId('team');
    const now = Date.now();
    for (const [id,entry] of this.pending) if (entry.expires <= now) this.pending.delete(id);
    if (this.pending.size >= 128) this.pending.delete(this.pending.keys().next().value!);
    if (result.scan.riskLevel !== 'danger') {
      this.pending.set(previewId,{device,source:hashText(markdown),team:hashText(JSON.stringify(result.team)),expires:now+15*60000});
    }
    return {...result,previewId};
  }

  async confirm(device: string, previewId: string, markdown: string) {
    const expected = this.pending.get(previewId);
    const stale = () => Errors.conflict('模板或预览状态已变更，请重新预览并确认');
    if (!expected || expected.device!==device || expected.expires<=Date.now() || expected.source!==hashText(markdown)) throw stale();
    const {team, scan} = await previewTeam(this.services, markdown);
    if (scan.riskLevel==='danger') throw Errors.badRequest('模板含高危内容，无法导入');
    if (expected.team!==hashText(JSON.stringify(team)) || expected.expires<=Date.now() || this.pending.get(previewId)!==expected) throw stale();
    const roles = saveTeam(this.services, team);
    this.pending.delete(previewId);
    return roles;
  }
}
