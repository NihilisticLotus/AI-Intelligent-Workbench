import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach,expect,it,vi } from 'vitest';
import { OkResult,type Hello,type SkillProposal } from '@aic/protocol';
import { RoleRosterButton } from './components/role-roster';
import { ProposalDialog } from './components/task-lessons';
import { LongMemoryPanel } from './components/long-memory-panel';
import { learningRequest,localNote } from './components/learning-controls';
import { api,appStore } from './state/app';
const initial=appStore.get();
afterEach(()=>{appStore.set(()=>initial);vi.restoreAllMocks();});
const proposal:SkillProposal={id:'p',targetId:'s',taskId:'t',name:'平衡检查',before:'原正文',markdown:'原正文\n检查概率',
  status:'draft',scan:{riskLevel:'safe',scannedAt:1,scannedFiles:1,hasScripts:false,scriptFiles:[],findings:[]}};
it('岗位入口与四分类记忆在项目详情展示，全局偏好使用独立标题',()=>{
  expect(renderToStaticMarkup(<RoleRosterButton/>)).toContain('岗位（班底）');
  const html=renderToStaticMarkup(<LongMemoryPanel projectId="p"/>);
  for(const label of ['项目铁律','制作人偏好','踩坑与工具备忘','可复用套路'])expect(html).toContain(label);
  expect(renderToStaticMarkup(<LongMemoryPanel/>)).toContain('<h2>制作人偏好</h2>');
});
it('提案显示新增行与完整包扫描结果，高危或远程设备不能采纳',()=>{
  const render=(p:SkillProposal)=>renderToStaticMarkup(<ProposalDialog proposal={p} onDone={()=>{}} onClose={()=>{}}/>);
  expect(render(proposal)).toContain('<ins>+ 检查概率');
  expect(render({...proposal,scan:{...proposal.scan,riskLevel:'danger'}})).toMatch(/<button[^>]*disabled[^>]*>采纳进技能库/);
  appStore.set(s=>({...s,hello:{lanConnection:true} as Hello}));
  expect(render(proposal)).toContain(localNote);expect(render(proposal)).toMatch(/<button[^>]*disabled[^>]*>丢弃草稿/);
});
it('采纳和丢弃使用已鉴权客户端并保持动作与资源身份',async()=>{
  const request=vi.spyOn(api,'request').mockResolvedValue({ok:true});
  await learningRequest('POST','/proposals/p/accept',OkResult);
  await learningRequest('DELETE','/proposals/p',OkResult);
  expect(request.mock.calls.map(call=>call.slice(0,2))).toEqual([['POST','/learning/proposals/p/accept'],['DELETE','/learning/proposals/p']]);
});
