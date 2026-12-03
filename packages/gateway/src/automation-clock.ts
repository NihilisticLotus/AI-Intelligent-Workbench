// 日历规则按项目保存的时区计算，游标始终以 UTC 毫秒入账。
import type { AutomationTrigger } from '@aic/protocol';

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const AUTOMATION_CATCHUP_MS = 12 * HOUR;
export const AUTOMATION_STAGGER_MS = 15_000;

type Calendar = Exclude<AutomationTrigger, { kind: 'once' | 'interval' | 'files' }>;
const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(epoch: number, zone: string) {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, calendar: 'gregory', numberingSystem: 'latn',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(epoch).map(p => [p.type, Number(p.value)]));
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

function matchDay(trigger: Calendar, day: Date) {
  const weekday = day.getUTCDay();
  if (trigger.kind === 'weekdays') return weekday >= 1 && weekday <= 5;
  if (trigger.kind === 'weekly') return trigger.weekdays.includes(weekday);
  if (trigger.kind === 'monthly') {
    return trigger.day === 'last' ? new Date(day.getTime() + DAY).getUTCDate() === 1 : trigger.day === day.getUTCDate();
  }
  return true;
}

/** 两端的 UTC 偏移覆盖换钟前后；不存在的墙上时间跳过，重复时间只取较早一次。 */
function calendarTime(trigger: Calendar, day: number): number | null {
  if (!matchDay(trigger, new Date(day))) return null;
  const [hour, minute] = trigger.time.split(':').map(Number);
  const wanted = day + hour! * HOUR + minute! * 60_000;
  const offsets = new Set([-DAY, 0, DAY].map(delta => localParts(wanted + delta, trigger.timeZone) - (wanted + delta)));
  let first = Infinity;
  for (const offset of offsets) {
    const candidate = wanted - offset;
    if (localParts(candidate, trigger.timeZone) === wanted) first = Math.min(first, candidate);
  }
  return Number.isFinite(first) ? first : null;
}

function localDay(epoch: number, zone: string) {
  return Math.floor(localParts(epoch, zone) / DAY) * DAY;
}

/** 从时区中的实际日期找半开边界，午夜跳钟或次日被整日跳过时仍落在真实发生的时刻。 */
export function automationDayBounds(epoch: number, zone: string) {
  const day = localDay(epoch, zone);
  function startAt(target: number) {
    let lower = epoch - 3 * DAY;
    let upper = epoch + 3 * DAY;
    while (lower < upper) {
      const mid = Math.floor((lower + upper) / 2);
      if (localDay(mid, zone) < target) lower = mid + 1;
      else upper = mid;
    }
    return lower;
  }
  return {start: startAt(day), end: startAt(day + DAY), date: new Date(day).toISOString().slice(0, 10)};
}

/** 返回严格晚于 after 的发生时刻；间隔规则以既有游标或启用时刻为相位。 */
export function nextAutomationTimes(trigger: AutomationTrigger, after: number, anchor: number, limit = 3): number[] {
  if (limit <= 0 || trigger.kind === 'files') return [];
  if (trigger.kind === 'once') return trigger.at > after ? [trigger.at] : [];
  if (trigger.kind === 'interval') {
    const step = trigger.minutes * 60_000;
    const first = anchor + Math.max(1, Math.floor((after - anchor) / step) + 1) * step;
    return Array.from({ length: limit }, (_, i) => first + i * step);
  }
  const dates: number[] = [];
  let day = localDay(after, trigger.timeZone);
  // 已校验的最稀疏规则（每月 31 日）相邻两次最多间隔约两个月。
  const end = day + (limit + 1) * 70 * DAY;
  for (; day <= end && dates.length < limit; day += DAY) {
    const epoch = calendarTime(trigger, day);
    if (epoch !== null && epoch > after) dates.push(epoch);
  }
  return dates;
}

/** 首个游标由账本持久化；返回未执行次数与下一个游标，供一次事务同时落盘。 */
export function dueAutomationTimes(trigger: AutomationTrigger, firstDue: number, now: number) {
  if (trigger.kind === 'files' || firstDue > now) {
    return { latest: null, missed: 0, newestDue: firstDue, next: trigger.kind === 'files' ? null : firstDue };
  }
  let count = 1;
  let newestDue = firstDue;
  let next: number | null = null;
  if (trigger.kind === 'interval') {
    const step = trigger.minutes * 60_000;
    count += Math.floor((now - firstDue) / step);
    newestDue += (count - 1) * step;
    next = newestDue + step;
  } else if (trigger.kind !== 'once') {
    const end = localDay(now, trigger.timeZone);
    for (let day = localDay(firstDue, trigger.timeZone) + DAY; day <= end; day += DAY) {
      const epoch = calendarTime(trigger, day);
      if (epoch !== null && epoch <= now && epoch > newestDue) { count++; newestDue = epoch; }
    }
    next = nextAutomationTimes(trigger, now, firstDue, 1)[0] ?? null;
  }
  const latest = now - newestDue <= AUTOMATION_CATCHUP_MS ? newestDue : null;
  return { latest, missed: count - Number(latest !== null), newestDue, next };
}
