import { useEffect, useState } from 'react';
import { projectReturnTarget, rememberProjectTask } from '../lib/project-return';
import { useApp } from '../state/app';
import { setPref } from '../state/prefs';
import { navigate } from '../state/ui';
import { openNewTask } from './dialogs';
import { Icon } from './Icon';
import { Dialog } from './ui';
import { WorkspaceReclaimDialog } from './workspace-reclaim-dialog';

export function ProjectSwitch({ taskId }: { taskId?: string }) {
  const device = useApp(s => s.hello?.device.id);
  const projects = useApp(s => s.projects);
  const tasks = useApp(s => s.tasks);
  const active = taskId ? tasks[taskId] : undefined;
  const [panel, setPanel] = useState<'switch' | 'copies' | null>(null);
  const [choice, setChoice] = useState('');
  const projectId = projects.some(p => p.id === choice) ? choice : projects[0]?.id;
  const target = panel === 'switch' && device && projectId
    ? projectReturnTarget(device, projectId, Object.values(tasks)) : null;
  const currentId = active?.id, currentProject = active?.projectId;
  useEffect(() => {
    if (device && currentId && currentProject) rememberProjectTask(device, { id: currentId, projectId: currentProject });
  }, [device, currentId, currentProject]);
  if (!device || !projects.length) return null;

  function resume() {
    if (!projectId) return;
    setPanel(null);
    if (!target?.task) { openNewTask({ projectId }); return; }
    setPref('workView', 'chat');
    navigate({ page: 'task', taskId: target.task.id });
  }
  return <>
    <button type="button" className="sb-item" aria-label="切换项目" onClick={() => {
      setChoice(currentProject ?? projects[0]!.id); setPanel('switch');
    }}><Icon name="folder" /><span className="sb-label">切换项目</span></button>
    {panel === 'switch' && <Dialog title="切换项目" onClose={() => setPanel(null)} footer={<>
      <button type="button" className="btn" onClick={() => setPanel('copies')}>查看工作副本</button>
      <button type="button" className="btn primary" onClick={resume}>{target?.task ? (target.remembered ? '返回上次任务' : '打开最近任务') : '新建任务'}</button>
    </>}>
      <label className="field">目标项目<select value={projectId} onChange={e => setChoice(e.target.value)}>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <p className="project-return-target" role="status">{target?.task ? (target.remembered ? '上次查看' : '最近活动') + ' · ' + target.task.title : '项目里还没有任务。'}</p>
    </Dialog>}
    {panel === 'copies' && projectId && <WorkspaceReclaimDialog key={projectId} projectId={projectId} onClose={() => setPanel(null)} />}
  </>;
}
