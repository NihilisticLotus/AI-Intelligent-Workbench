// Gateway 启动后接管已启用规则。时钟与磁盘状态都可在重启后从同一份 SQLite 游标续读。
import { randomUUID } from 'node:crypto';
import type { AutomationService } from './automations';
import { AUTOMATION_STAGGER_MS } from './automation-clock';
import { countAutomationFileChanges, scanAutomationFiles } from './automation-watch';
import { withAutomationPower } from './automation-power';
import { AppError } from './util';

type TriggerService = Pick<AutomationService, 'activeRules' | 'clock' | 'files' | 'watchError' | 'root' | 'fileCursor' | 'baselineFiles' | 'lastClockDispatchAt'>;
type Options = { now?: () => number; pollMs?: number };

export function startAutomationTriggers(service: TriggerService, options: Options = {}) {
  const now = options.now ?? Date.now;
  const pending = new Map<string, { revision: number; fingerprint: string; since: number; occurrenceKey: string }>();
  const stop = new AbortController();
  let running: Promise<void> | undefined;
  const lastDispatch = service.lastClockDispatchAt();
  let nextCatchup = lastDispatch === null ? 0 : Math.min(now(), lastDispatch) + AUTOMATION_STAGGER_MS;

  async function tick() {
    const rules = service.activeRules();
    const active = new Set(rules.map(rule => rule.id));
    for (const key of pending.keys()) if (!active.has(key)) pending.delete(key);

    // 定时先行，长文件扫描不会挡住同一轮其它已到期的日历规则。
    for (const rule of rules) {
      if (!rule.enabled || rule.trigger.kind === 'files' || rule.nextAt === null || rule.nextAt > now()) continue;
      const instant = now();
      const overdue = instant - rule.nextAt >= AUTOMATION_STAGGER_MS;
      if (overdue && instant < nextCatchup && nextCatchup - instant <= AUTOMATION_STAGGER_MS) continue;
      const result = service.clock(rule.id, rule.revision, rule.nextAt, instant);
      if (overdue && result.ran) nextCatchup = instant + AUTOMATION_STAGGER_MS;
    }

    for (const rule of rules) {
      if (stop.signal.aborted) break;
      const trigger = rule.trigger;
      if (!rule.enabled || trigger.kind !== 'files') continue;
      const root = service.root(rule.projectId);
      let fingerprint: string;
      try {
        fingerprint = await withAutomationPower(rule.keepAwake, () => scanAutomationFiles(root, trigger, stop.signal));
      } catch (e) {
        if (stop.signal.aborted) return;
        const message = e instanceof AppError ? e.message : '暂时无法核对监控文件夹，请重新试跑。';
        service.watchError(rule.id, rule.revision, message);
        continue;
      }
      if (stop.signal.aborted) return;
      const previous = service.fileCursor(rule.id, rule.revision);
      if (previous === null) service.baselineFiles(rule.id, rule.revision, fingerprint);
      if (previous === fingerprint || previous === null) { pending.delete(rule.id); continue; }
      const batch = pending.get(rule.id);
      if (batch?.fingerprint !== fingerprint || batch.revision !== rule.revision || now() < batch.since) {
        pending.set(rule.id, { revision: rule.revision, fingerprint, since: now(), occurrenceKey: randomUUID() });
      } else if (now() - batch.since >= trigger.debounceSeconds * 1000) {
        // 已受理但返回异常时保留本批身份。下次读取事务里的游标，复用已有回执。
        service.files(rule.id, rule.revision, batch.occurrenceKey, countAutomationFileChanges(previous, fingerprint), fingerprint);
        pending.delete(rule.id);
      }
    }
  }

  function poll() {
    if (stop.signal.aborted) return Promise.resolve();
    if (!running) running = tick().finally(() => { running = undefined; });
    return running;
  }

  const timer = setInterval(() => { void poll().catch(() => { /* 数据库暂不可用，下次按持久游标重试。 */ }); }, options.pollMs ?? 2000);
  timer.unref();
  return {
    poll,
    async close() {
      clearInterval(timer);
      stop.abort();
      await running?.catch(() => {});
      pending.clear();
    },
  };
}
