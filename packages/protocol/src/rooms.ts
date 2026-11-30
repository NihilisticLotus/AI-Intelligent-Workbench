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
}).strict().refine(r => r.summary !== undefined || !!r.question, '请返回结论或给制作人的具体问题');
export type RoomReply = z.infer<typeof RoomReply>;
export const Room = z.object({
  taskId:id, title:z.string(), leadId:id, members:z.array(z.object({id,name:z.string()})),
  rounds:z.array(z.object({id, text:z.string(), mode:z.enum(['lead','mention','review']),
    state:z.enum(['running','done','paused','cancelled']), note:z.string(),
    posts:z.array(z.object({taskId:id,roleId:id,text:z.string(),kind:z.enum(['reply','summary','question']),files:z.array(z.string())})),
    children:z.array(z.object({taskId:id,parentId:id,roleId:id,title:z.string(),status:z.string(),permission:z.string()})),
  })),
});
export type Room = z.infer<typeof Room>;
export const SideQuestion = z.object({question:text, quote:z.string().trim().max(8000).default(''), file:z.string().trim().max(1000).optional()}).strict();
export const SideAnswer = z.object({id,question:text,quote:z.string(),file:z.string().nullable(),answer:z.string(),model:z.string()});
export type SideAnswer = z.infer<typeof SideAnswer>;
