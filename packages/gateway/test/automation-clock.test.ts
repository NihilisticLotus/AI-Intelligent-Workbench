import { describe, expect, it } from 'vitest';
import { nextAutomationTimes, dueAutomationTimes } from '../src/automation-clock';

const ms = Date.parse;
const iso = (dates: number[]) => dates.map(epoch => new Date(epoch).toISOString().replace('.000Z', 'Z'));
const shanghai = { time: '09:30', timeZone: 'Asia/Shanghai' };
const ny = { timeZone: 'America/New_York' };

describe('自动化时区、日历与补跑账本', () => {
  it('每天、工作日与周选日可跨越月份，严格晚于当前时刻', () => {
    const fri = ms('2026-10-30T01:30Z');
    expect(iso(nextAutomationTimes({ kind: 'weekdays', ...shanghai }, fri, fri))).toEqual(
      ['2026-11-02T01:30:00Z', '2026-11-03T01:30:00Z', '2026-11-04T01:30:00Z']);
    expect(iso(nextAutomationTimes({ kind: 'weekly', ...shanghai, weekdays: [0, 6] }, fri, fri))).toEqual(
      ['2026-10-31T01:30:00Z', '2026-11-01T01:30:00Z', '2026-11-07T01:30:00Z']);
    expect(iso(nextAutomationTimes({ kind: 'daily', ...shanghai }, fri, fri, 1))).toEqual(['2026-10-31T01:30:00Z']);
  });

  it('月末区分最后一天与指定日期，包括闰年二月', () => {
    const jan = ms('2024-01-01T00:00Z');
    expect(iso(nextAutomationTimes({ kind: 'monthly', ...shanghai, day: 'last' }, jan, jan))).toEqual(
      ['2024-01-31T01:30:00Z', '2024-02-29T01:30:00Z', '2024-03-31T01:30:00Z']);
    expect(iso(nextAutomationTimes({ kind: 'monthly', ...shanghai, day: 31 }, jan, jan))).toEqual(
      ['2024-01-31T01:30:00Z', '2024-03-31T01:30:00Z', '2024-05-31T01:30:00Z']);
  });

  it('夏令时缺少的本地时刻跳过，回拨的同一时刻只发生一次', () => {
    const spring = ms('2026-03-07T00:00Z');
    expect(iso(nextAutomationTimes({ kind: 'daily', ...ny, time: '02:30' }, spring, spring))).toEqual(
      ['2026-03-07T07:30:00Z', '2026-03-09T06:30:00Z', '2026-03-10T06:30:00Z']);
    const fall = ms('2026-11-01T05:30Z');
    const repeated = { kind: 'daily' as const, ...ny, time: '01:30' };
    expect(nextAutomationTimes(repeated, fall - 1, fall, 1)).toEqual([fall]);
    expect(iso(nextAutomationTimes(repeated, fall, fall, 1))).toEqual(['2026-11-02T06:30:00Z']);
    expect(dueAutomationTimes(repeated, fall, fall + 3_600_000).missed).toBe(0);
  });

  it('单次与固定间隔采用原始时刻，12 小时边界只补最新一次', () => {
    const start = ms('2026-12-01T00:00Z');
    const once = { kind: 'once' as const, at: start };
    expect(nextAutomationTimes(once, start, start)).toEqual([]);
    expect(nextAutomationTimes(once, start - 1, start)).toEqual([start]);
    expect(dueAutomationTimes(once, start, start + 12 * 3_600_000)).toEqual({ latest: start, missed: 0, newestDue: start, next: null });
    expect(dueAutomationTimes(once, start, start + 20 * 3_600_000)).toEqual({ latest: null, missed: 1, newestDue: start, next: null });
    const every = { kind: 'interval' as const, minutes: 15 };
    const step = 15 * 60_000;
    expect(nextAutomationTimes(every, start + step + 1, start)).toEqual([start + 2 * step, start + 3 * step, start + 4 * step]);
    expect(dueAutomationTimes(every, start, start + 8 * step)).toEqual({ latest: start + 8 * step, missed: 8, newestDue: start + 8 * step, next: start + 9 * step });
  });

  it('关机跨整月后只记一个汇总，保存下次时刻；未来游标不提前运行', () => {
    const jan = ms('2026-01-31T01:30Z'), feb = ms('2026-02-28T01:30Z'), march = ms('2026-03-31T01:30Z');
    const month = { kind: 'monthly' as const, ...shanghai, day: 'last' as const };
    expect(dueAutomationTimes(month, jan, feb + 20 * 3_600_000)).toEqual({ latest: null, missed: 2, newestDue: feb, next: march });
    expect(dueAutomationTimes(month, march, feb)).toEqual({ latest: null, missed: 0, newestDue: march, next: march });
  });
});
