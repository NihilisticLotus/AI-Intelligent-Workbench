import type { Task } from '@aic/protocol';
import { platform } from '../platform';

type VisitedTask = Pick<Task, 'id' | 'projectId' | 'lastActivityAt'>;

function bookmarkKey(device: string, project: string) {
  return 'project-return/' + encodeURIComponent(device) + '/' + encodeURIComponent(project);
}

/** 每个项目单独保存本设备最近看过的任务 ID。 */
export function rememberProjectTask(device: string, task: Pick<VisitedTask, 'id' | 'projectId'>) {
  platform.prefs.set(bookmarkKey(device, task.projectId), task.id);
}

export function projectReturnTarget<T extends VisitedTask>(device: string, project: string, tasks: readonly T[]) {
  const previous = platform.prefs.get(bookmarkKey(device, project));
  let recent: T | null = null;
  for (const task of tasks) {
    if (task.projectId !== project) continue;
    if (task.id === previous) return { task, remembered: true };
    if (!recent || task.lastActivityAt > recent.lastActivityAt ||
        (task.lastActivityAt === recent.lastActivityAt && task.id < recent.id)) recent = task;
  }
  return { task: recent, remembered: false };
}
