// 对话页：头部（标题、状态、项目、面板开关）+ 对话流 + 输入区 + 右侧面板。
import { useEffect, useMemo } from 'react';
import { blockingError, buildTimeline, latestPlan, sessionConfig, type SessionCfg } from '../state/core';
import { isRealAgent } from '../lib/agents';
import { loadHistory, useApp } from '../state/app';
import { setPref, usePref } from '../state/prefs';
import { taskStatusLabel } from '../lib/format';
import type { EventEnvelope } from '@aic/protocol';
import { HistorySyncNotice } from './history-controls';
import { Stream } from './Chat';
import { FeatureKey } from '@aic/protocol';
import { TaskLessonsPanel } from './task-lessons';
import { SideChatButton } from './side-chat';
import { RoomView } from './room-view';
import { Composer } from './Composer';
import { Resizer, SidePanel } from './SidePanel';
import { ErrorNotice, StatusMark, toastErrorOf } from './ui';
import { Icon } from './Icon';
import { IndependentTaskPanel } from './independent-task-panel';
import { openDetail } from '../state/details';
import { WorkViewSwitch } from './work-view-switch';
import { TaskReminder } from './task-reminder';

const EMPTY: EventEnvelope[] = [];

export function TaskView({ taskId, active = true }: { taskId: string; active?: boolean }) {
  const task = useApp((s) => s.tasks[taskId]);
  const log = useApp((s) => s.logs[taskId] ?? EMPTY);
  const window = useApp(s=>s.historyPages[taskId]);
  const visibleLog = useMemo(()=>!window ? log : log.filter(e=>
    (e.seq >= window.firstSeq && (window.after === null || e.seq <= window.lastSeq))
    || (window.after === null && e.seq > window.snapshotSeq)),[window,log]);
  const history = useApp((s) => s.history[taskId]);
  const sideChat=useApp(s=>s.hello?.features[FeatureKey.SideChat]);
  const automations=useApp(s=>s.hello?.features[FeatureKey.PageAutomations]);
  const learning=useApp(s=>s.hello?.features[FeatureKey.RoleLearning]);
  const approvals = useApp((s) => s.approvals);
  const sideOpen = usePref('sideOpen');

  useEffect(() => { if (task) loadHistory(taskId).catch(toastErrorOf); }, [taskId, !!task]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => buildTimeline(visibleLog), [visibleLog]);
  const currentLog=useMemo(()=>log.filter(e=>e.seq>=(window?.latestStart??0)),[log,window?.latestStart]);
  const plan = useMemo(() => latestPlan(currentLog), [currentLog]);
  const config = useMemo<SessionCfg>(() => (task ? sessionConfig(task, currentLog) : { model: null, effort: null }), [task, currentLog]);
  const blocking = useMemo(() => (task ? blockingError(task, currentLog) : null), [task, currentLog]);
  const pending = useMemo(() => Object.values(approvals).filter((a) => a.taskId === taskId && a.status === 'pending').sort((a, b) => a.createdAt - b.createdAt), [approvals, taskId]);

  if (!task) {
    return (
      <main className="main"><div className="content-scroll"><div className="page">
        <ErrorNotice kind="attn" error={{ code: 'resource.not_found', message: '找不到这个任务', hint: '它可能已经被删除，或者属于已移除的项目。从左侧选一个任务继续。', actions: [] }} />
      </div></div></main>
    );
  }
  const [stText, shape] = taskStatusLabel(task);
  const lessons=learning&&active ? <TaskLessonsPanel key={'lessons-'+task.id} task={task}
    version={log.findLast(e=>e.type==='task.updated'||e.type==='handoff.progress'||e.type==='automation.changed')?.seq??0}/> : null;
  return (
    <>
      <main className="main">
        <header className="main-head">
          <WorkViewSwitch />
          <h1 title={task.title}>{task.title}</h1>
          <StatusMark shape={shape} text={stText} />
          {task.workspace?.branch ? <span className="mono task-branch" title={task.workspace.branch}><Icon name="branch" /> {task.workspace.branch}</span> : null}
          <span className="grow" />
          {sideChat && active && <SideChatButton key={task.id} task={task}/>}
          <button type="button" className="btn ghost icon" aria-label={sideOpen ? '收起右侧面板' : '显示右侧面板'} aria-expanded={sideOpen}
            title="右侧面板 Ctrl+J" onClick={() => setPref('sideOpen', !sideOpen)}><Icon name="panel" /></button>
        </header>
        {isRealAgent(task.agent) && (!task.workspace || ['inplace', 'shadow'].includes(task.workspace.kind)) ? (
          <div className="direct-edit-note" role="note">
            <Icon name={task.permission === 'readonly' ? 'eye' : 'warn'} />
            <span>{task.permission === 'readonly'
              ? '这个任务直接在项目目录里运行。当前是“只读”，Agent 不会修改文件；改成其他权限后会直接修改项目文件，建议用“需审批”。'
              : `会直接修改项目文件。建议权限保持“需审批”${task.permission === 'ask' ? '（当前就是）' : ''}；这是沿用原目录运行的旧任务。`}</span>
          </div>
        ) : null}
        <div className="main-body">
          <section className="content" aria-label="对话">
            <HistorySyncNotice/>
            {automations && active && <TaskReminder key={task.id} taskId={task.id}/>}
            {history === 'error' ? <div style={{ padding: '0 var(--sp-5)' }}><ErrorNotice error={{ code: 'client.history', message: '对话记录读取失败', hint: '刷新页面再试一次。', actions: [{ label: '刷新页面', action: 'reload' }] }} /></div> : null}
            {task.roomId===task.id ? <RoomView key={task.id} task={task} pending={pending} config={config} blocking={blocking?.data.error??null}>{lessons}</RoomView> : <>
            <Stream key={task.id} task={task} items={items} liveErrorSeq={blocking?.seq} loading={history !== 'done'} active={active} onOpenPlan={() => openDetail('plan')} />
            {task.agent === 'independent' ? <IndependentTaskPanel task={task} /> : null}
            {lessons}
            <Composer key={task.id} task={task} pending={pending} config={config} blocking={blocking?.data.error??null} />
            </>}
          </section>
        </div>
      </main>
      {sideOpen ? <><Resizer /><SidePanel key={task.id} task={task} plan={plan} config={config} /></> : null}
    </>
  );
}
