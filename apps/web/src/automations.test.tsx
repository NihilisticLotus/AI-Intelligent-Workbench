import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { FeatureKey, PROTOCOL_VERSION, type AutomationRule, type Project, type Task } from '@aic/protocol';
import { appStore } from './state/app';
import { TaskView } from './components/TaskView';
import { AutomationsPage, AutomationRuleDetails } from './pages/automations-page';

const initial=appStore.get();
afterEach(()=>{appStore.set(()=>initial);});
const project:Project={id:'project',name:'关卡设计',path:'不应展示的宿主目录',isGit:true,defaultAgent:null,createdAt:1};
const room:Task={id:'room',roomId:'room',projectId:project.id,groupId:null,title:'制作会审',prompt:'会审',status:'review',
  permission:'ask',agent:'fake',model:null,effort:null,autoAllowLowRisk:false,autoMergeOnPass:false,lastActivityAt:1,createdAt:1,updatedAt:1};
function seed(remote:boolean) {
  appStore.set(s=>({...s,conn:'online',projects:[project],tasks:{[room.id]:room},
    hello:{server:'ai-console-gateway',version:'0.1.0',protocol:PROTOCOL_VERSION,machine:{id:'computer',name:'测试电脑',os:'windows'},
      lastSeq:0,device:{id:'device',name:'测试设备',kind:'browser',source:remote?'lan':'local'},
      features:{[FeatureKey.RoleLearning]:true,[FeatureKey.PageAutomations]:true},lanConnection:remote}}));
}
it('普通任务和讨论室的复盘候选均在当前任务展示一次，配对端保留只读边界',()=>{
  seed(false);
  expect(renderToStaticMarkup(<TaskView taskId={room.id}/>).match(/class="learning-task"/g)).toHaveLength(1);
  appStore.set(s=>({...s,tasks:{[room.id]:{...room,roomId:undefined}}}));
  expect(renderToStaticMarkup(<TaskView taskId={room.id}/>).match(/class="learning-task"/g)).toHaveLength(1);
  seed(true);
  expect(renderToStaticMarkup(<TaskView taskId={room.id}/>)).toMatch(/<button[^>]*disabled[^>]*>提炼为技能/);
});
it('自动化页选择项目时不显示宿主路径，配对手机可看记录但不能创建',()=>{
  seed(false);
  const desktop=renderToStaticMarkup(<AutomationsPage/>);
  expect(desktop).toContain('新建规则');
  expect(desktop).toContain('关卡设计');
  expect(desktop).not.toContain(project.path);
  seed(true);
  const mobile=renderToStaticMarkup(<AutomationsPage/>);
  expect(mobile).toContain('配对设备可查看规则与运行结果');
  expect(mobile).not.toContain('新建规则');
});
it('新规则试跑前锁住启用；任务回查只可取消，归档后只能读账本',()=>{
  seed(false);
  const rule:AutomationRule={id:'r',name:'制作会审回查',projectId:project.id,trigger:{kind:'once',at:1},action:{kind:'task_check',taskId:room.id},
    triage:'always',keepAwake:false,archived:false,reminder:false,enabled:false,previewed:false,revision:1,nextAt:null,createdAt:1,updatedAt:1};
  const render=(r:AutomationRule)=>renderToStaticMarkup(<AutomationRuleDetails rule={r} writable version="1" focus={null}
    edit={()=>{}} changed={()=>{}} onArchive={()=>{}}/>);
  expect(render(rule)).toMatch(/data-testid="automation-enable"[^>]*disabled/);
  expect(render({...rule,previewed:true})).not.toMatch(/data-testid="automation-enable"[^>]*disabled/);
  const reminder=render({...rule,reminder:true,enabled:true,previewed:true});
  expect(reminder).toContain('取消回查');
  expect(reminder).not.toContain('编辑规则');expect(reminder).not.toContain('立即运行一次');
  const archived=render({...rule,archived:true});
  expect(archived).toContain('运行记录');expect(archived).not.toContain('编辑规则');
});
