import { z } from 'zod';

const id = z.string().min(1).max(160);
const text = z.string().trim().min(1).max(8000);
export const CreateRoom = z.object({
  projectId: id, title: z.string().trim().min(1).max(100),
  roleIds: z.array(id).min(2).max(5).refine(ids => new Set(ids).size === ids.length, '岗位不能重复'),
  leadId: id, permission: z.enum(['readonly','ask']).default('ask'),
}).strict().refine(room => room.roleIds.includes(room.leadId), '主理人必须是成员');
export type CreateRoom = z.infer<typeof CreateRoom>;
export const RoomTurn = z.object({
  text, mode: z.enum(['lead','mention','review']), targetId: id.optional(),
  split: z.boolean().default(false),
}).strict().refine(t => (!t.split || t.mode === 'lead') && (t.mode === 'mention') === !!t.targetId, '请选择对应的发言岗位和规则');
export type RoomTurn = z.infer<typeof RoomTurn>;
export const RoomReply = z.object({
  summary: z.string().trim().max(16000).optional(), question: text.optional(), progress: z.boolean().default(true),
  delegates: z.array(z.object({roleId:id, prompt:text}).strict()).max(7).default([]),
  parallel: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(160)).min(2).max(8).optional(),
}).strict().refine(r => r.summary !== undefined || !!r.question, '请返回结论或给制作人的具体问题');
export type RoomReply = z.infer<typeof RoomReply>;

const revision = z.number().int().positive();
const workCommand = z.object({requestId:id, revision}).strict();
export const RoomResume = workCommand.extend({attemptId:id}).strict();
export const AnswerQuestion = workCommand.extend({text:text.optional(), optionId:id.optional()}).strict()
  .refine(v=>Number(v.text!==undefined)+Number(v.optionId!==undefined)===1,'请选择一项或填写答复');
export type AnswerQuestion = z.infer<typeof AnswerQuestion>;
export type RoomResume = z.infer<typeof RoomResume>;
export const RoomReceipt = z.object({attemptId:id, requestId:id, answer:z.string().optional()});
export const RoomWorkQuery = z.object({before:z.coerce.number().int().positive().optional(),questionId:id.optional()}).strict();
export type RoomWorkQuery = z.infer<typeof RoomWorkQuery>;
export const RoomWork = z.object({
  open:z.boolean(),stopping:z.boolean(),before:z.number().int().positive().nullable(),
  attempts:z.array(z.object({id, taskId:id, roleId:id, stage:z.string(), revision,
    previousId:id.nullable(),state:z.enum(['ready','running','done','question','blocked','unknown','cancelled','failed']),reason:z.string()})),
  questions:z.array(z.object({id, taskId:id, roleId:id, attemptId:id, revision, text,
    options:z.array(z.object({id,label:z.string()})), state:z.enum(['pending','answered','closed']), answer:z.string().nullable()})),
});
export type RoomWork = z.infer<typeof RoomWork>;
export const Room = z.object({
  taskId:id, title:z.string(), leadId:id, members:z.array(z.object({id,name:z.string()})),
  rounds:z.array(z.object({id, text:z.string(), mode:z.enum(['lead','mention','review']),
    state:z.enum(['running','done','paused','cancelled']), note:z.string(),
    posts:z.array(z.object({taskId:id,roleId:id,text:z.string(),kind:z.enum(['reply','summary','question']),files:z.array(z.string())})),
    children:z.array(z.object({taskId:id,parentId:id,roleId:id,title:z.string(),status:z.string(),permission:z.string()})),
  })),
});
export type Room = z.infer<typeof Room>;
const roomRound = Room.shape.rounds.element;
const roomCursor = z.coerce.number().int().positive();
export const RoomHistoryQuery = z.object({before:roomCursor.optional(), after:roomCursor.optional(), anchor:roomCursor.optional()}).strict()
  .refine(q=>[q.before,q.after,q.anchor].filter(v=>v!==undefined).length<=1,'请只指定一个讨论位置');
export type RoomHistoryQuery = z.infer<typeof RoomHistoryQuery>;
export const RoomHistoryPage = z.object({
  current:z.object({seq:roomCursor,state:roomRound.shape.state,note:z.string(),workRound:id.optional(),workOpen:z.boolean().optional()}).nullable(),
  room:Room.omit({rounds:true}), entries:z.array(z.object({seq:roomCursor, round:roomRound, abbreviated:z.boolean(),team:z.boolean().optional()})),
  before:roomCursor.nullable(), after:roomCursor.nullable(),
});
export type RoomHistoryPage = z.infer<typeof RoomHistoryPage>;
const roomRevision = z.string().regex(/^[a-f0-9]{64}$/);
export const RoomSectionQuery = z.object({offset:z.coerce.number().int().nonnegative().default(0), revision:roomRevision.optional()}).strict()
  .refine(q=>q.offset===0 || q.revision!==undefined,'续读需要本轮的版本，请重新展开');
export const RoomSection = z.object({round:roomRound, nextOffset:z.number().int().positive().nullable(), revision:roomRevision});
export type RoomSection = z.infer<typeof RoomSection>;
export const SideQuestion = z.object({question:text, quote:z.string().trim().max(8000).default(''), file:z.string().trim().max(1000).optional()}).strict();
export const SideAnswer = z.object({id,question:text,quote:z.string(),file:z.string().nullable(),answer:z.string(),model:z.string()});
export type SideAnswer = z.infer<typeof SideAnswer>;
