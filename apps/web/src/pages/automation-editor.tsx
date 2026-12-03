import { useEffect, useMemo, useState } from 'react';
import { AutomationRuleInput, AutomationTrigger, type AutomationFolderListing, type AutomationRule } from '@aic/protocol';
import { automationApi } from '../api/automations';
import { toApiError } from '../api/http';
import { Dialog } from '../components/ui';
import { actions, dateLabel, dayNames, localZone, triggers } from '../lib/automation-display';
import { useApp } from '../state/app';

function defaultTrigger(kind: AutomationTrigger['kind']): AutomationTrigger {
  const local = { time: '09:00', timeZone: localZone() };
  switch (kind) {
    case 'once': return { kind, at: Math.ceil((Date.now() + 3600000) / 60000) * 60000 };
    case 'interval': return { kind, minutes: 60 };
    case 'files': return { kind, folder: '.', extensions: ['csv', 'tsv'], debounceSeconds: 3 };
    case 'weekly': return { kind, ...local, weekdays: [1] };
    case 'monthly': return { kind, ...local, day: 1 };
    default: return { kind, ...local };
  }
}
function asLocalInput(at: number) {
  if (!Number.isFinite(at)) return '';
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
}
export function NextTimes({ trigger, ruleId, nextAt }: { trigger: AutomationTrigger; ruleId?:string; nextAt?:number|null }) {
  const [times, setTimes] = useState<number[] | null>(null);
  const [error, setError] = useState('');
  const signature = JSON.stringify(trigger);
  useEffect(() => {
    setTimes(null); setError('');
    if (trigger.kind === 'files' || !AutomationTrigger.safeParse(trigger).success) return;
    let live = true;
    const timer = window.setTimeout(() => {
      const result=ruleId ? automationApi.ruleSchedule(ruleId) : automationApi.schedule(trigger);
      result.then(data => { if (live) setTimes(data.times); }, e => { if (live) setError(toApiError(e).message); });
    }, 200);
    return () => { live = false; window.clearTimeout(timer); };
  }, [signature,ruleId,nextAt]);
  if (trigger.kind === 'files') return <p className="hint">文件保存后按合并时间触发，没有固定运行时间。</p>;
  const zone = 'timeZone' in trigger ? trigger.timeZone : localZone();
  return <div className="au-next"><strong>接下来 3 次</strong> <span>{zone}</span>
    <p>{error || (times === null ? '等待时间预览' : times.length ? times.map(at => dateLabel(at, zone)).join('　·　') : '没有后续运行时间')}</p></div>;
}

function FolderPicker({ projectId, folder, select }: {projectId:string; folder:string; select:(folder:string)=>void}) {
  const [browse, setBrowse] = useState<string|null>(null);
  const [listing, setListing] = useState<AutomationFolderListing|null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setListing(null); setError('');
    if (browse === null) return;
    let live = true;
    automationApi.folders(projectId, browse).then(r => { if (live) setListing(r); },
      e => { if (live) setError(toApiError(e).message); });
    return () => { live = false; };
  }, [browse, projectId]);
  const current = listing?.folder === browse ? listing : null;
  return <div className="au-folder"><span>监听文件夹</span><strong>{folder === '.' ? '项目根目录' : folder}</strong>
    <button type="button" className="btn sm" onClick={() => setBrowse(browse === null ? folder : null)}>{browse === null ? '选择文件夹' : '收起文件夹'}</button>
    {browse !== null && <div className="au-choices"><strong>{browse === '.' ? '项目根目录' : browse}</strong>
      {error ? <p role="alert">{error}</p> : !current ? <p role="status">正在读取文件夹…</p> : <>
        <div className="au-buttons">{current.parent !== null && <button type="button" className="btn sm" onClick={() => setBrowse(current.parent)}>上一级</button>}
          <button type="button" className="btn sm" onClick={() => { select(current.folder); setBrowse(null); }}>使用此文件夹</button></div>
        {current.items.map(item => <button type="button" className="btn ghost sm" key={item.folder} onClick={() => setBrowse(item.folder)}>{item.name}</button>)}
        {current.truncated && <p className="hint">目录较大，已显示可浏览的前一部分。</p>}
      </>}
    </div>}
  </div>;
}

function TriggerFields({ projectId, value, change }: { projectId:string; value:AutomationTrigger; change:(t:AutomationTrigger)=>void }) {
  const zone = 'timeZone' in value ? value.timeZone : localZone();
  const zones = useMemo(() => [...new Set([zone, localZone(), 'UTC', ...Intl.supportedValuesOf('timeZone')])], [zone]);
  return <>
    <label>触发方式<select value={value.kind} data-testid="automation-trigger" onChange={e => change(defaultTrigger(e.target.value as AutomationTrigger['kind']))}>
      {Object.entries(triggers).map(([kind,name]) => <option key={kind} value={kind}>{name}</option>)}</select></label>
    {value.kind === 'once' && <label>本机日期与时间<input required type="datetime-local" value={asLocalInput(value.at)} onChange={e => change({...value, at: new Date(e.target.value).getTime()})}/></label>}
    {value.kind === 'interval' && <label>间隔分钟数<input required type="number" min={1} max={527040} value={value.minutes || ''} onChange={e => change({...value,minutes:e.target.valueAsNumber})}/></label>}
    {'time' in value && <div className="au-pair"><label>运行时间<input type="time" required value={value.time} onChange={e => change({...value,time:e.target.value})}/></label>
      <label>时区<select value={zone} onChange={e => change({...value,timeZone:e.target.value})}>{zones.map(z => <option key={z}>{z}</option>)}</select></label></div>}
    {value.kind === 'weekly' && <fieldset className="au-days"><legend>每周哪几天</legend>
      {[1,2,3,4,5,6,0].map(d => <label key={d}><input type="checkbox" checked={value.weekdays.includes(d)}
        onChange={e => change({...value,weekdays:e.target.checked ? [...value.weekdays,d].sort() : value.weekdays.filter(x=>x!==d)})}/>周{dayNames[d]}</label>)}</fieldset>}
    {value.kind === 'monthly' && <label>每月哪一天<select value={value.day} onChange={e => change({...value,day:e.target.value === 'last' ? 'last' : Number(e.target.value)})}>
      <option value="last">最后一天</option>{Array.from({length:31},(_,i)=><option key={i} value={i+1}>{i+1} 日</option>)}</select></label>}
    {value.kind === 'files' && <>
      <FolderPicker projectId={projectId} folder={value.folder} select={folder=>change({...value,folder})}/>
      <label>文件类型（用空格分隔扩展名）<ExtensionInput values={value.extensions} change={extensions=>change({...value,extensions})}/></label>
      <label>合并连续保存的秒数<input required type="number" min={1} max={300} value={value.debounceSeconds || ''} onChange={e=>change({...value,debounceSeconds:e.target.valueAsNumber})}/></label>
    </>}
    <NextTimes trigger={value}/>
  </>;
}
function ExtensionInput({values,change}:{values:string[];change:(items:string[])=>void}) {
  const [typed,setTyped]=useState(values.join(' '));
  return <input value={typed} maxLength={240} placeholder="例如 csv tsv" onChange={e=>{setTyped(e.target.value);change(e.target.value.trim().split(/[\s,，、]+/).filter(Boolean));}}/>;
}

export function AutomationEditor({ projectId, rule, digest, onClose, onSaved, online }: {
  projectId:string; rule?:AutomationRule; digest:boolean; onClose:()=>void; onSaved:(rule:AutomationRule)=>void; online:boolean;
}) {
  const project=useApp(s=>s.projects.find(p=>p.id===projectId));
  const tasks=useApp(s=>s.tasks);
  const candidates=Object.values(tasks).filter(t=>t.projectId===projectId);
  const [name,setName]=useState(rule?.name ?? (digest ? actions.memory_digest : ''));
  const [trigger,setTrigger]=useState<AutomationTrigger>(rule?.trigger ?? defaultTrigger('daily'));
  const [action,setAction]=useState<AutomationRuleInput['action']>(rule?.action ?? {kind:digest ? 'memory_digest' : 'project_report'});
  const [triage,setTriage]=useState<AutomationRuleInput['triage']>(rule?.triage ?? 'always');
  const [awake,setAwake]=useState(rule?.keepAwake ?? false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  async function save() {
    if (saving || !online) return;
    setError('');
    const result=AutomationRuleInput.safeParse({projectId,name,trigger,action,triage,keepAwake:awake});
    if (!result.success) {
      const field=result.error.issues[0]?.path.join('.') ?? '';
      setError(field.includes('weekdays') ? '请至少选择每周的一天。' : field.includes('extensions') ? '文件扩展名须为 1 到 12 个字母或数字，最多 16 种。' : '请检查规则名称、触发时间和动作参数。');
      return;
    }
    setSaving(true);
    try { onSaved(await automationApi.save(result.data,rule)); } catch(e) { setError(toApiError(e).message); setSaving(false); }
  }
  return <Dialog title={rule ? '编辑自动化规则' : '新建自动化规则'} onClose={()=>{if (!saving) onClose();}} initialFocus="#au-name"
    footer={<><button type="button" className="btn" disabled={saving} onClick={onClose}>取消</button>
      <button type="submit" className="btn primary" form="au-rule-form" data-testid="automation-save" disabled={saving || !online}>{saving ? '保存中…' : '保存规则'}</button></>}>
    <form id="au-rule-form" className="au-form" onSubmit={e=>{e.preventDefault();void save();}}>
      <p className="hint">项目 · {project?.name}。保存后先试跑，核对结果后启用。</p>
      <label>规则名称<input id="au-name" data-testid="automation-name" required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>白名单动作<select data-testid="automation-action" value={action.kind} onChange={e=>{
        const kind=e.target.value as AutomationRuleInput['action']['kind'];
        setAction(kind==='task_check'?{kind,taskId:candidates[0]?.id??''}:{kind});
      }}>{Object.entries(actions).map(([kind,label])=><option key={kind} value={kind} disabled={kind==='task_check'&&!candidates.length}>{label}</option>)}</select></label>
      {action.kind==='task_check' && <label>回查任务<select required value={action.taskId} onChange={e=>setAction({kind:'task_check',taskId:e.target.value})}>
        {candidates.map(t=><option value={t.id} key={t.id}>{t.title}</option>)}</select></label>}
      {action.kind==='memory_digest' && <p className="hint">每次写入复盘建议前须在电脑审批，生成的建议随后可供审阅。</p>}
      <TriggerFields value={trigger} change={setTrigger} projectId={projectId}/>
      <label>快速判断<select value={triage} onChange={e=>setTriage(e.target.value as typeof triage)}>
        <option value="always">每次处理</option><option value="when_attention">仅有待处理事项时运行</option></select></label>
      <label className="au-check"><input type="checkbox" checked={awake} onChange={e=>setAwake(e.target.checked)}/>插电时，运行期间防止电脑空闲休眠</label>
      {error && <p className="au-error" role="alert">{error}</p>}
    </form>
  </Dialog>;
}
