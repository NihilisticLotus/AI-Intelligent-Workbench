import { createHash } from 'node:crypto';
import type { Room, RoomHistoryPage, RoomHistoryQuery, RoomSection } from '@aic/protocol';
import type { Db } from './db';
import { Errors } from './util';

type Round = Room['rounds'][number];
type Row = Pick<Round,'id'|'text'|'mode'|'state'|'note'> & {posts:string};
const maxBytes=96*1024, maxRounds=8;

export function readRoomRound(db:Db,row:Row):Round {
  return {...row,posts:JSON.parse(row.posts),children:db.all(
    'SELECT t.id AS taskId,l.parent_id AS parentId,l.role_id AS roleId,t.title,t.status,t.permission_level AS permission FROM task_links l JOIN tasks t ON t.id=l.task_id WHERE round_id=? ORDER BY l.rowid',row.id)};
}

export function roomPage(db:Db,room:RoomHistoryPage['room'],query:RoomHistoryQuery):RoomHistoryPage {
  const {taskId}=room;
  if (query.anchor!==undefined && !db.get('SELECT 1 FROM room_rounds WHERE room_id=? AND rowid=?',taskId,query.anchor))
    throw Errors.notFound('原阅读位置已不存在，请回到最新讨论。');
  const forward=query.after!==undefined;
  const cursor=query.after??query.before??query.anchor;
  const test=forward?' > ?':query.anchor!==undefined?' <= ?':' < ?';
  const metas=db.all<Pick<Row,'id'|'text'|'mode'|'state'> & {seq:number;bytes:number}>(
    'SELECT rowid AS seq,id,substr(text,1,120) AS text,mode,state,octet_length(posts)+octet_length(text)+octet_length(note) AS bytes FROM room_rounds WHERE room_id=?'+
    (cursor!==undefined?' AND rowid'+test:'')+' ORDER BY rowid '+(forward?'ASC':'DESC')+' LIMIT ?',taskId,...(cursor!==undefined?[cursor]:[]),maxRounds);
  const entries:RoomHistoryPage['entries']=[];
  const current=db.get<NonNullable<RoomHistoryPage['current']>>(
    'SELECT rowid AS seq,state,substr(note,1,500) AS note FROM room_rounds WHERE room_id=? ORDER BY rowid DESC LIMIT 1',taskId)??null;
  let bytes=Buffer.byteLength(JSON.stringify({room,current}))+256;
  if(current){
    const team=db.get<{round_id:string;open:number}>('SELECT r.round_id,r.open FROM team_rounds r JOIN room_rounds rr ON rr.id=r.round_id WHERE rr.rowid=?',current.seq);
    if(team){current.workRound=team.round_id;current.workOpen=!!team.open;}
  }
  for (const meta of metas) {
    const summary:Round={id:meta.id,text:meta.text,mode:meta.mode,state:meta.state,note:'',posts:[],children:[]};
    let entry={seq:meta.seq,round:summary,abbreviated:true};
    if (meta.bytes<=maxBytes) {
      const row=db.get<Row>('SELECT id,text,mode,state,note,posts FROM room_rounds WHERE room_id=? AND id=?',taskId,meta.id)!;
      const full={seq:meta.seq,round:readRoomRound(db,row),abbreviated:false};
      const size=Buffer.byteLength(JSON.stringify(full))+1;
      if (bytes+size<=maxBytes) entry=full;
      else if (entries.length) break;
    }
    const size=Buffer.byteLength(JSON.stringify(entry))+1;
    if (bytes+size>maxBytes && entries.length) break;
    bytes+=size;
    entries.push(db.get('SELECT 1 FROM team_rounds WHERE round_id=?',meta.id)?{...entry,team:true}:entry);
  }
  if (!forward) entries.reverse();
  const first=entries[0]?.seq, last=entries.at(-1)?.seq;
  const before=first && db.get('SELECT 1 FROM room_rounds WHERE room_id=? AND rowid<? LIMIT 1',taskId,first) ? first:null;
  const after=last && db.get('SELECT 1 FROM room_rounds WHERE room_id=? AND rowid>? LIMIT 1',taskId,last) ? last:null;
  return {room,current,entries,before,after};
}

/** 每段最多 4000 个 Unicode 码点，跨段保留完整的代理对。 */
function* textParts(value:string) {
  let begin=0, count=0;
  for (let end=0;end<value.length;) {
    end+=value.codePointAt(end)!>0xffff?2:1;
    if (++count===4000) {yield value.slice(begin,end); begin=end; count=0;}
  }
  if (begin<value.length || !value.length) yield value.slice(begin);
}

function* roundParts(source:Round):Generator<Round> {
  const base={...source,note:'',posts:[],children:[]};
  for (const post of source.posts) {
    for (const text of textParts(post.text)) yield {...base,posts:[{...post,text,files:[]}]};
    for (const file of post.files) yield {...base,posts:[{...post,text:'',files:[file]}]};
  }
  for (let i=0;i<source.children.length;i+=12) yield {...base,children:source.children.slice(i,i+12)};
  if (source.note || (!source.posts.length && !source.children.length)) {
    for (const note of textParts(source.note)) yield {...base,note};
  }
}

/** 发言和子任务状态在续读期间仍会更新，同一轮内只允许拼接同一版本的片段。 */
export function roomSection(db:Db,taskId:string,id:string,offset:number,expectedRevision?:string):RoomSection {
  const stored=db.get<Row>('SELECT id,text,mode,state,note,posts FROM room_rounds WHERE room_id=? AND id=?',taskId,id);
  if (!stored) throw Errors.notFound('找不到本任务的讨论轮次');
  const source=readRoomRound(db,stored);
  const revision=createHash('sha256').update(JSON.stringify([taskId,id,stored.text,stored.mode,stored.state,stored.note,source.children]))
    .update(stored.posts).digest('hex');
  if (expectedRevision!==undefined && expectedRevision!==revision) throw Errors.conflict('本轮发言或子任务已更新，请重新展开本轮。');
  const parts=roundParts(source);
  let current=parts.next();
  for (let i=0;i<offset && !current.done;i++) current=parts.next();
  if (current.done) throw Errors.badRequest('此讨论分段不存在，请重新展开。');
  return {round:current.value,nextOffset:parts.next().done?null:offset+1,revision};
}
