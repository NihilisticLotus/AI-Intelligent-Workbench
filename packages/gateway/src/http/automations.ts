import { Hono } from 'hono';
import {
  AutomationArchive, AutomationDecision, AutomationEnable, AutomationFolderQuery, AutomationListQuery, AutomationPreviewSchedule,
  AutomationReminder, AutomationRuleInput, AutomationRunPageQuery, AutomationRunRequest, AutomationUpdate, type AutomationTrigger,
} from '@aic/protocol';
import { nextAutomationTimes } from '../automation-clock';
import { listAutomationFolders, scanAutomationFiles } from '../automation-watch';
import type { Services } from '../services';
import { parseQuery, readBody, type Env } from './app';
import { requireLocal } from './access-guard';

export function automationRoutes(s: Services) {
  const r = new Hono<Env>();
  const service = s.automations;
  const local = '请在这台电脑上设置、运行或审批自动化，已配对设备可查看运行记录';
  const page = <T>(items: T[]) => ({ items, nextCursor: null });
  async function checkFolder(projectId: string, trigger: AutomationTrigger) {
    if (trigger.kind === 'files') await listAutomationFolders(s.projects.get(projectId).path, trigger.folder);
  }

  r.get('/automations', c => {
    const query = parseQuery(c, AutomationListQuery);
    return c.json(page(service.list(query.projectId, query.archived === 'true')));
  });
  r.get('/automations/:id/schedule', c => {
    const rule = service.get(c.req.param('id'));
    if (!rule.enabled || rule.nextAt === null) return c.json({ times: [] });
    const first = rule.nextAt;
    return c.json({ times: [first, ...nextAutomationTimes(rule.trigger, first, first, 2)] });
  });
  r.get('/automations/:id/runs/:runId', c => c.json(service.findRun(c.req.param('id'), c.req.param('runId'))));
  r.get('/automations/:id/runs', c => c.json(service.runsPage(c.req.param('id'), parseQuery(c, AutomationRunPageQuery).cursor)));
  r.get('/projects/:id/automation-folders', async c => {
    requireLocal(c, '请在这台电脑上选择要观察的项目文件夹');
    return c.json(await listAutomationFolders(s.projects.get(c.req.param('id')).path, parseQuery(c, AutomationFolderQuery).folder));
  });
  r.post('/automations/preview-schedule', async c => {
    const {trigger} = await readBody(c, AutomationPreviewSchedule);
    const now = Date.now();
    return c.json({ times: trigger.kind === 'files' ? [] : nextAutomationTimes(trigger, now, now, 3) });
  });
  r.post('/automations', async c => {
    requireLocal(c, local);
    const input = await readBody(c, AutomationRuleInput);
    await checkFolder(input.projectId, input.trigger);
    return c.json(service.create(input), 201);
  });
  r.patch('/automations/:id', async c => {
    requireLocal(c, local);
    const update = await readBody(c, AutomationUpdate);
    await checkFolder(update.input.projectId, update.input.trigger);
    return c.json(service.update(c.req.param('id'), update));
  });
  r.post('/automations/:id/archive', async c => {
    requireLocal(c, local);
    return c.json(service.archive(c.req.param('id'), (await readBody(c, AutomationArchive)).revision));
  });
  r.post('/automations/:id/enabled', async c => {
    requireLocal(c, local);
    const id = c.req.param('id');
    const input = await readBody(c, AutomationEnable);
    const rule = service.get(id);
    const baseline = input.enabled && rule.trigger.kind === 'files' && !rule.enabled
      ? await scanAutomationFiles(service.root(rule.projectId), rule.trigger, s.httpRequests.signal) : undefined;
    return c.json(service.enable(id, input, baseline));
  });
  r.post('/automations/:id/run', async c => {
    requireLocal(c, local);
    const id = c.req.param('id');
    const input = await readBody(c, AutomationRunRequest);
    if (input.mode === 'preview') {
      const receipt = service.replay(id, input);
      if (receipt) return c.json(receipt);
      const rule = service.get(id);
      if (rule.trigger.kind === 'files') await scanAutomationFiles(service.root(rule.projectId), rule.trigger, s.httpRequests.signal);
    }
    return c.json(service.run(id, input));
  });
  r.post('/automations/:id/runs/:runId/decision', async c => {
    requireLocal(c, local);
    return c.json(service.decide(c.req.param('id'), c.req.param('runId'), await readBody(c, AutomationDecision), c.get('device').id));
  });
  r.get('/tasks/:id/automation-reminders', c => c.json(page(service.reminders(c.req.param('id')))));
  r.post('/tasks/:id/automation-reminders', async c => {
    requireLocal(c, local);
    const {minutes, requestId} = await readBody(c, AutomationReminder);
    return c.json(service.createReminder(c.req.param('id'), minutes, requestId), 201);
  });
  return r;
}
