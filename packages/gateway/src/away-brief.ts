import type { AttentionItem, BriefItem } from '@aic/protocol';
import { collectAttention } from './diff-comments';
import { hidePaths, redactorFor } from './long-memory';
import type { Services } from './services';

type Entry = Omit<BriefItem,'read'>;

/** 决定状态来自原账本，阅读标记只属于请求的设备。 */
function briefEntries(s:Services) {
  const attention=collectAttention(s);
  const entries=new Map<string,Entry>();
  const add=(entry:Entry)=>{if(!entries.has(entry.key)) entries.set(entry.key,entry);};
  for(const item of attention.items) {
    const projectId=item.kind==='automation'?item.projectId:s.db.get<{id:string}>('SELECT project_id AS id FROM tasks WHERE id=?',item.taskId)?.id;
    if(!projectId) continue;
    add({key:item.id,version:'pending',projectId,title:item.taskTitle,summary:item.summary,at:item.createdAt,
      count:1,pending:true,target:{kind:'attention',item}});
  }
  const questions=s.db.all<{id:string;roundId:string;roomId:string;projectId:string;at:number;state:string;text:string;title:string}>(`
    SELECT q.id,a.round_id AS roundId,r.room_id AS roomId,t.project_id AS projectId,q.created_at AS at,q.state,q.text,t.title
    FROM room_questions q JOIN room_attempts a ON a.id=q.attempt_id JOIN team_rounds r ON r.round_id=a.round_id
    JOIN tasks t ON t.id=r.room_id WHERE q.state!='pending' ORDER BY q.created_at DESC,q.rowid DESC LIMIT 100`);
  for(const q of questions) {
    const key='room_question:'+q.id, title='岗位请示', summary=q.state==='answered'?'已答复，可查看原轮记录':'已结束，可查看原轮记录';
    const item:AttentionItem={id:key,kind:'room_question',taskId:q.roomId,roomId:q.roomId,roundId:q.roundId,questionId:q.id,
      approvalId:null,roleName:null,taskTitle:title,summary,createdAt:q.at};
    add({key,version:q.state,projectId:q.projectId,title:q.title,summary:q.text+' · '+summary,at:q.at,count:1,pending:false,target:{kind:'attention',item}});
  }
  const approvals=s.db.all<{id:string;taskId:string;projectId:string;status:string;at:number;title:string;detail:string}>(`
    SELECT a.id,a.task_id AS taskId,t.project_id AS projectId,a.status,t.title,json_extract(a.request_json,'$.title') AS detail,COALESCE(a.decided_at,a.created_at) AS at
    FROM approvals a JOIN tasks t ON t.id=a.task_id WHERE a.status!='pending' ORDER BY at DESC,a.rowid DESC LIMIT 100`);
  for(const a of approvals) {
    const key='approval:'+a.id, title='任务审批', summary='已结束，可查看任务记录';
    const item:AttentionItem={kind:'approval',id:key,taskId:a.taskId,roomId:null,approvalId:a.id,roleName:null,taskTitle:title,summary,createdAt:a.at};
    add({key,version:a.status,projectId:a.projectId,title:a.title,summary:(a.detail??title)+' · '+summary,at:a.at,count:1,pending:false,target:{kind:'attention',item}});
  }
  const runs=s.db.all<{id:string;ruleId:string;projectId:string;title:string;summary:string;at:number;status:string}>(`
    SELECT r.id,r.rule_id AS ruleId,r.project_id AS projectId,json_extract(a.input,'$.name') AS title,r.message AS summary,r.at,r.status
    FROM automation_runs r JOIN automation_rules a ON a.id=r.rule_id
    WHERE r.source IN ('files','schedule','catchup') OR r.decided_by IS NOT NULL OR r.status='stale' ORDER BY r.at DESC,r.rowid DESC LIMIT 100`);
  for(const r of runs) add({key:'automation:'+r.id,version:r.status,projectId:r.projectId,title:r.title,summary:r.summary,
    at:r.at,count:1,pending:r.status==='pending',target:{kind:'run',projectId:r.projectId,ruleId:r.ruleId,runId:r.id}});
  const groups=s.db.all<{groupId:string;latest:string;count:number;at:number;title:string;projectId:string;hookId:string;summary:string}>(`
    WITH batches AS (SELECT group_id,COUNT(*) AS n,MAX(rowid) AS latest,MAX(rowid) FILTER (WHERE is_terminal=1) AS terminal
      FROM webhook_deliveries GROUP BY group_id ORDER BY latest DESC LIMIT 100)
    SELECT d.group_id AS groupId,d.id AS latest,b.n AS count,d.at,w.name AS title,w.project_id AS projectId,w.id AS hookId,outcome.result AS summary
    FROM batches b JOIN webhook_deliveries d ON d.rowid=b.latest JOIN webhooks w ON w.id=d.hook_id
    JOIN webhook_deliveries outcome ON outcome.rowid=COALESCE(b.terminal,b.latest)`);
  for(const g of groups) add({key:'delivery:'+g.groupId,version:g.latest,projectId:g.projectId,title:g.title,summary:g.summary,at:g.at,
    count:g.count,pending:false,target:{kind:'delivery',projectId:g.projectId,hookId:g.hookId,groupId:g.groupId}});
  return entries;
}

export function markBriefRead(s:Services,device:string,key:string,version:string) {
  const entry=briefEntries(s).get(key);
  if(entry?.version!==version) return false;
  s.db.run('INSERT OR IGNORE INTO brief_reads(device_id,project_id,item_key,version) VALUES(?,?,?,?)',device,entry.projectId,key,version);
  return true;
}

export async function awayBrief(s:Services,device:string):Promise<BriefItem[]> {
  const projects=new Map(s.db.all<{id:string;name:string}>('SELECT id,name FROM projects').map(p=>[p.id,p.name]));
  const entries=[...briefEntries(s).values()].map(e=>({...e,projectName:projects.get(e.projectId)??'项目'}));
  const versions=JSON.stringify(entries.map(e=>[e.key,e.version]));
  const read=new Set(s.db.all<{item_key:string}>(`SELECT r.item_key FROM json_each(?) i JOIN brief_reads r
    ON r.device_id=? AND r.item_key=i.value->>0 AND r.version=i.value->>1`,versions,device).map(r=>r.item_key));
  const redact=await redactorFor(s.secrets,entries.map(e=>[e.projectName,e.title,e.summary,e.target.kind==='attention' && e.target.item.roleName].join('\n')).join('\n'));
  const clean=(text:string)=>hidePaths(redact.text(text)).slice(0,240);
  return entries.sort((a,b)=>Number(b.pending)-Number(a.pending)||b.at-a.at||a.key.localeCompare(b.key)).map(e=>{
    const item=e.target.kind==='attention'?e.target.item:null;
    const summary=clean(e.summary.replace(/^岗位需要制作人决定：/,''));
    const target=item?{kind:'attention' as const,item:{...item,taskTitle:clean(item.taskTitle),
      summary:clean(item.summary.replace(/^岗位需要制作人决定：/,'')).slice(0,200),roleName:item.roleName && clean(item.roleName)}}:e.target;
    return {...e,projectName:clean(e.projectName),title:clean(e.title),summary,target,read:read.has(e.key)};
  });
}
