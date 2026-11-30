import { z } from 'zod';
import { AgentKind, IndependentTaskOptions, PermissionLevel } from './index';
import { SkillScanReport } from './skills';

const id = z.string().min(1).max(128);
const ids = z.array(id).max(128);
export const RoleInput = z.object({
  name: z.string().trim().min(1).max(80), icon: z.string().trim().min(1).max(12).default('●'),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#63958a'),
  persona: z.string().trim().max(4000).default(''), agent: z.lazy(() => AgentKind).default('fake'),
  model: z.string().min(1).max(200).nullable().default(null), effort: id.nullable().default(null),
  independent: z.lazy(() => IndependentTaskOptions).nullable().default(null),
  permission: z.lazy(() => PermissionLevel).default('ask'), enabled: z.boolean().default(true),
  serverIds: ids.default([]), skillIds: ids.default([]),
}).strict();
export const RolePatch = z.object({
  name:RoleInput.shape.name,icon:RoleInput.shape.icon.unwrap(),color:RoleInput.shape.color.unwrap(),
  persona:RoleInput.shape.persona.unwrap(),agent:RoleInput.shape.agent.unwrap(),model:RoleInput.shape.model.unwrap(),
  effort:RoleInput.shape.effort.unwrap(),independent:RoleInput.shape.independent.unwrap(),permission:RoleInput.shape.permission.unwrap(),
  enabled:z.boolean(),serverIds:ids,skillIds:ids,
}).partial().strict();
export type RoleInput = z.infer<typeof RoleInput>;
export const Role = RoleInput.extend({ id });
export type Role = z.infer<typeof Role>;
export const TeamExportBody = z.object({ roleIds: ids.min(1) }).strict();
export const TeamMarkdown = z.object({ markdown: z.string().min(1).max(800_000) }).strict();
export const TeamRole = RoleInput.omit({ independent: true, serverIds: true, skillIds: true, enabled: true, permission: true }).extend({ skills: ids });
export const TeamPackage = z.object({
  version: z.literal(1), roles: z.array(TeamRole).min(1).max(80),
  skills: z.array(z.object({ key: id, name: z.string().min(1).max(80), markdown: z.string().min(1).max(262144) }).strict()).max(128),
}).strict();
export type TeamPackage = z.infer<typeof TeamPackage>;
export const TeamImportBody = TeamMarkdown.extend({ previewId: id });
export const TeamPreview = z.object({ team: TeamPackage, scan: SkillScanReport, previewId: id });
export type TeamPreview = z.infer<typeof TeamPreview>;
