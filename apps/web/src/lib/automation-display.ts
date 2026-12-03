import type { AutomationRule, AutomationRuleInput, AutomationRun } from '@aic/protocol';
import { newOpId } from './ids';

export const triggers = { once: '单次', daily: '每天', weekdays: '工作日', weekly: '每周', monthly: '每月', interval: '固定间隔', files: '文件变化' } as const;
export const actions = { project_report: '项目巡检', task_check: '回查任务状态', memory_digest: '每日复盘与记忆整理' } as const;
export const sources: Record<AutomationRun['source'], string> = {
  preview: '试跑', manual: '手动运行', schedule: '定时', catchup: '休眠补跑', files: '文件变化',
};
export const statuses: Record<AutomationRun['status'], string> = {
  succeeded: '已完成', pending: '等待电脑审批', skipped: '已跳过', rejected: '已拒绝', stale: '已失效', failed: '失败',
};
export const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export function dateLabel(at: number, timeZone?: string) {
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(at);
}
export function scheduleLabel(trigger: AutomationRuleInput['trigger']) {
  switch (trigger.kind) {
    case 'once': return '单次 · ' + dateLabel(trigger.at);
    case 'interval': return '每 ' + trigger.minutes + ' 分钟';
    case 'files': return (trigger.folder === '.' ? '项目根目录' : trigger.folder) + ' · ' + (trigger.extensions.length ? trigger.extensions.join('、') : '全部支持的文件') + '变更';
    case 'weekly': return '每周' + trigger.weekdays.map(d => dayNames[d]).join('、') + ' ' + trigger.time;
    case 'monthly': return '每月' + (trigger.day === 'last' ? '最后一天' : trigger.day + ' 日') + ' ' + trigger.time;
    default: return triggers[trigger.kind] + ' ' + trigger.time;
  }
}

/** 日历只排列服务端已登记的下一次运行，暂停规则与文件监听在规则列表里查看。 */
export function upcomingRules(rules:AutomationRule[]) {
  return rules.filter((rule):rule is AutomationRule & {nextAt:number} =>
    rule.enabled && !rule.archived && rule.nextAt!==null && rule.trigger.kind!=='files'
  ).sort((a,b)=>a.nextAt-b.nextAt || a.id.localeCompare(b.id));
}

/** 未收到回执时，保留同一设备、规则版本与操作的请求号，重试可取回原结果。 */
const outstanding = new Map<string,string>();
export function runRequest(device: string, rule: { id: string; revision: number }, mode: 'preview'|'manual'|'reminder') {
  const key = 'automation-op/' + JSON.stringify([device, rule.id, rule.revision, mode]);
  let id = outstanding.get(key);
  try { id ??= sessionStorage.getItem(key) ?? undefined; } catch { /* 部分浏览器禁用会话存储。 */ }
  id ??= newOpId('auto');
  outstanding.set(key, id);
  try { sessionStorage.setItem(key, id); } catch { /* 当前页面仍持有同一编号。 */ }
  return { id, received() {
    outstanding.delete(key);
    try { sessionStorage.removeItem(key); } catch { /* 同上。 */ }
  } };
}
