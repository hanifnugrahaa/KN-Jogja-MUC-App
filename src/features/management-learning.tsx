import { managementError } from '@/lib/management-errors'
import { ConfirmDraftAction } from '@/components/confirm-draft-action'
import { useWorkspaceDraft } from '@/lib/workspace-draft'
import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ArrowLeft, CalendarPlus, ChevronDown, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ManagementStatus } from '@/components/management-status'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogCancel, AlertDialogAction, AlertDialogFooter } from '@/components/ui/alert-dialog'
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from '@/components/ui/pagination'
import { accountRosterSchema } from '@/lib/management-access'
import { learningCatalogSchema, monthlyTasksSchema, currentManagementMonth, isAssignable } from '@/lib/management-learning'
import type { LearningModule, MonthlyTask } from '@/lib/management-learning'

import { LessonSubmission } from './lesson-submission'
import { z } from 'zod'

type Identity = { role: 'coordinator' } | { role: 'teacher'; teacher_id: string; name: string }
type Props = { schedule?: (group: string) => void; client: SupabaseClient; identity: Identity; initialTab: 'tracking' | 'tasks' }
type LoadState = { key: string; modules: LearningModule[]; tasks: MonthlyTask[]; error: string }

export function ManagementLearning({ schedule, client, identity, initialTab }: Props) {
  const coordinator = identity.role === 'coordinator'
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([])
  const [teacherId, setTeacherId] = useWorkspaceDraft('learning.teacher',identity.role === 'teacher' ? identity.teacher_id : '', !coordinator)
  const [tab, setTab] = useWorkspaceDraft('learning.'+initialTab+'.tab', initialTab, !coordinator)
  const [month, setMonth] = useWorkspaceDraft('learning.'+initialTab+'.month',currentManagementMonth)
  const [search, setSearch] = useWorkspaceDraft('learning.'+initialTab+'.search','')
  const [selected, setSelected, selectionSaved, selectionRestored] = useWorkspaceDraft<string[]>('learning.selected',[])
  const [load, setLoad] = useState<LoadState>()
  const [refresh, setRefresh] = useState(0)
  const [rosterError, setRosterError] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [operationId,setOperationId] = useWorkspaceDraft('learning.operationId',()=>crypto.randomUUID())
  const [page, setPage] = useWorkspaceDraft('learning.'+initialTab+'.page',1)
  const [moving, setMoving] = useState<MonthlyTask>()
  const [lesson, setLesson] = useState<MonthlyTask>()
  const [moveMonth, setMoveMonth] = useState('')
  const [grant, setGrant] = useState<{ module: LearningModule; group: string | null }>()
  const [grantReason, setGrantReason] = useState('')
  const [grantSource, setGrantSource] = useState('Coordinator Grant')
  const [grantReport, setGrantReport] = useState('')
  const [grantDate, setGrantDate] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date()))
  const [versionModule,setVersionModule]=useState<LearningModule>()
  const [versionCategory,setVersionCategory]=useState<'regular'|'hc'|'general'>('regular')
  const [versionReason,setVersionReason]=useState('')
  const [resume,setResume]=useState<MonthlyTask>()
  const [resumeReason,setResumeReason]=useState('')
  const [moduleView,setModuleView]=useWorkspaceDraft('learning.moduleView',false,!coordinator)
  const [comparisonTeacher,setComparisonTeacher]=useWorkspaceDraft('learning.comparisonTeacher','')
  const [comparison,setComparison]=useState<{module:string;category:string;teacher:string;total:number;learned:number;qualified:number;groups_total:number;groups_passed:number}[]|null>()
  const comparisonResults=(comparison??[]).filter(r=>(!comparisonTeacher||r.teacher===comparisonTeacher)&&[r.module,r.teacher].some(v=>v.toLowerCase().includes(search.toLowerCase())))
  const comparisonPages=Math.max(1,Math.ceil(comparisonResults.length/10))
  const comparisonPage=Math.min(page,comparisonPages)
  const key = [teacherId, month, tab, refresh].join('/')
  const request = useRef(0)
  useEffect(()=>{if(!coordinator||!moduleView)return;let active=true;void client.rpc('muc_management_module_view').then(r=>{const parsed=z.array(z.object({module:z.string(),category:z.string(),teacher:z.string(),total:z.number(),learned:z.number(),qualified:z.number(),groups_total:z.number(),groups_passed:z.number()})).safeParse(r.data);if(active)setComparison(r.error?null:parsed.data??null)});return()=>{active=false}},[client,coordinator,moduleView,refresh])
  useEffect(() => {
    if (!coordinator) return
    let active = true
    void client.rpc('muc_management_roster').then((result) => {
      if (!active) return
      const parsed = accountRosterSchema.safeParse(result.data)
      if (result.error || !parsed.success) setRosterError('Could not load teacher profiles.')
      else {
        setTeachers(parsed.data.filter((teacher) => teacher.active))
        setTeacherId((value) => parsed.data.some(teacher => teacher.active && teacher.id === value) ? value : '')
        setRosterError('')
      }
    })
    return () => { active = false }
  }, [client, coordinator, refresh, setTeacherId])
  useEffect(() => {
    const sequence = ++request.current
    if (!teacherId || !/^\d{4}-\d{2}$/.test(month)) return
    const task = async () => {
      const result = await client.rpc(tab === 'tracking' ? 'muc_management_learning_catalog' : 'muc_management_monthly_tasks',
        { target_teacher: teacherId, ...(tab === 'tasks' ? { task_month: month + '-01' } : {}) })
      if (sequence !== request.current) return
      if (tab === 'tracking') {
        const parsed = learningCatalogSchema.safeParse(result.data)
        setLoad({ key, modules: parsed.success && !result.error ? parsed.data : [], tasks: [], error: result.error || !parsed.success ? 'Could not load the curriculum.' : '' })
      } else {
        const parsed = monthlyTasksSchema.safeParse(result.data)
        setLoad({ key, modules: [], tasks: parsed.success && !result.error ? parsed.data : [], error: result.error || !parsed.success ? 'Could not load monthly tasks.' : '' })
      }
    }
    void task()
    const timer = window.setInterval(task, 15000)
    return () => { clearInterval(timer); if (request.current === sequence) request.current = sequence + 1 }
  }, [client, teacherId, month, tab, key])
  const current = load?.key === key ? load : undefined
  const modules = current?.modules ?? []
  const tasks = current?.tasks ?? []
  const validSelected = modules.flatMap(module=>module.units.filter(unit=>selected.includes(unit.id)&&isAssignable(unit)).map(unit=>unit.id))
  const selectedDetails = modules.flatMap((module) => module.units.filter((unit) => validSelected.includes(unit.id)).map((unit) => ({ module: module.name, ...unit })))
  const results = tasks.filter((task) => [task.module, task.unit, task.group ?? ''].some((value) => value.toLowerCase().includes(search.toLowerCase())))
  const pageCount = Math.max(1, Math.ceil(results.length / 5))
  const safePage = Math.min(page, pageCount)
  const teacherName = teachers.find((teacher) => teacher.id === teacherId)?.name ?? 'Teacher'
  function clearSelection() { setSelected([]); setOperationId(crypto.randomUUID()) }
  async function mutate(operation: () => PromiseLike<{ error: unknown }>, success: string) {
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await operation()
      if (result.error) throw result.error
      setMessage(success); setRefresh((value) => value + 1)
      return true
    } catch (error) {
      setError(managementError(error,'Could not save the change. Reload the list and check the current state before trying again.'))
      return false
    } finally { setBusy(false) }
  }
  async function assign() {
    const saved = await mutate(() => client.rpc('muc_management_assign_lessons', {
      target_teacher: teacherId, unit_ids: validSelected, task_month: month + '-01', operation_id: operationId,
    }), 'Monthly task assigned.')
    if (saved) { setConfirm(false); clearSelection(); setTab('tasks') }
  }
  function toggle(ids: string[], checked: boolean) {
    setOperationId(crypto.randomUUID())
    setSelected((previous) => checked ? [...new Set([...previous, ...ids])] : previous.filter((id) => !ids.includes(id)))
    setMessage('')
  }
  return <section className="management-learning space-y-5" aria-busy={busy}>
    <h1>{coordinator ? 'Learning' : tab === 'tracking' ? 'Teacher Module Tracking' : 'Monthly Task'}</h1>
    <p className="text-sm text-muted-foreground">Learning tracks completed lessons. Qualification (Pass) confirms teaching readiness after a successful Mock-Up Class (MUC) or recognized competency.</p>
    {coordinator && <div className="management-learning-tabs" role="group" aria-label="Learning views">
      <button aria-pressed={!moduleView&&tab === 'tracking'} disabled={busy} onClick={() => {setModuleView(false); setTab('tracking'); setSearch('') }}>Teacher View</button>
      <button aria-pressed={moduleView} disabled={busy} onClick={()=>{setModuleView(true);setSearch('');setPage(1)}}>Module View</button>
      <button aria-pressed={!moduleView&&tab === 'tasks'} disabled={busy} onClick={() => {setModuleView(false); setTab('tasks'); setSearch(''); setPage(1) }}>Monthly Task</button>
    </div>}
    {moduleView?<><div className="management-learning-filters"><Label className="management-field">Teacher<select className="management-select" value={comparisonTeacher} onChange={e=>{setComparisonTeacher(e.target.value);setPage(1)}}><option value="">All teachers</option>{[...new Set(comparison?.map(r=>r.teacher))].map(name=><option key={name}>{name}</option>)}</select></Label><Label className="management-field">Search<Input aria-label="Search module or teacher" placeholder="Search module or teacher" value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}}/></Label></div>{comparison===null?<p role="alert">Could not load module comparison. <Button variant="outline" onClick={()=>setRefresh(n=>n+1)}>Retry</Button></p>:!comparison?<p role="status">Loading module comparison…</p>:<div className="overflow-x-auto"><table className="management-table"><thead><tr>{['Module','Teacher','Learning Progress','Teaching Qualification','MUC Groups'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{comparisonResults.slice((comparisonPage-1)*10,comparisonPage*10).map(r=><tr key={r.module+r.teacher}><td data-label="Module">{r.module}</td><td data-label="Teacher">{r.teacher}</td><td data-label="Learning">{r.learned}/{r.total}</td><td data-label="Qualification">{r.category==='general'?'Not Required':`${r.qualified}/${r.total}`}</td><td data-label="MUC Groups">{r.category==='general'?'Not Required':`${r.groups_passed}/${r.groups_total}`}</td></tr>)}</tbody></table>{!comparisonResults.length&&<p className="p-3 text-muted-foreground">No matching results. Change the filters.</p>}{comparisonPages>1&&<div className="flex flex-wrap items-center justify-between gap-2 p-3"><Button variant="outline" disabled={comparisonPage===1} onClick={()=>setPage(comparisonPage-1)}>Previous</Button><span className="text-sm">Page {comparisonPage} of {comparisonPages} · {comparisonResults.length} records</span><Button variant="outline" disabled={comparisonPage===comparisonPages} onClick={()=>setPage(comparisonPage+1)}>Next</Button></div>}</div>}</>:<>
    <div className="management-learning-filters">
      {coordinator && <div><Label htmlFor="learning-teacher">Teacher</Label><select id="learning-teacher" className="management-select" value={teacherId} disabled={busy} onChange={(event) => {
        setTeacherId(event.target.value); clearSelection(); setMessage(''); setPage(1)
      }}><option value="">Choose a teacher</option>{teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></div>}
      {(tab === 'tasks' || coordinator) && <div><Label htmlFor="task-month">{tab === 'tracking' ? 'Assign to month' : 'Month'}</Label>
        <Input id="task-month" type="month" required min="2000-01" max="2100-12" value={month} disabled={busy} onChange={(event) => { setMonth(event.target.value); setOperationId(crypto.randomUUID()); setPage(1); setMessage('') }} /></div>}
      <div><Label htmlFor="learning-search">Find a {tab === 'tracking' ? 'module' : 'task'}</Label><div className="flex items-center gap-2"><Search size={18} aria-hidden="true" />
        <Input id="learning-search" placeholder={tab === 'tracking' ? 'Search modules' : 'Search module, group or lesson'} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} /></div></div>
    </div>
    {(rosterError || error || current?.error) && <div role="alert" className="management-learning-error">{rosterError || error || current?.error}<Button variant="outline" className="ml-3" onClick={() => { setRefresh((value) => value + 1); setError('') }}>Reload</Button></div>}
    {message && <p role="status" className="management-learning-success">{message}</p>}
    {!teacherId && !rosterError && <p>{coordinator ? 'Choose a teacher to continue.' : 'Teacher profile unavailable.'}</p>}
    {teacherId && !current && !rosterError && <p role="status">Loading {tab === 'tracking' ? 'curriculum' : 'tasks'}…</p>}
    {current && !current.error && tab === 'tracking' && <>
      {modules.length === 0 && <Card><CardContent className="py-6">No modules are available.</CardContent></Card>}
      {modules.filter(module => module.name.toLowerCase().includes(search.toLowerCase())).length === 0 && modules.length > 0 && <p className="text-muted-foreground">No modules match your search.</p>}
      {modules.filter(module => module.name.toLowerCase().includes(search.toLowerCase())).map(module => {
        const learned = module.units.filter(u => ['Complete', 'Recognized'].includes(u.learning_status)).length
        const qualified = module.units.filter(u => u.qualified).length
        const chosen = module.units.filter(u => selected.includes(u.id)).length
        return <details className="management-module" key={module.id} open={search.trim() ? true : undefined}>
        <summary><div className="min-w-0"><h2 className="font-semibold">{module.name} {module.age && <span className="text-muted-foreground text-sm font-normal">{module.age}</span>}</h2>
          <p className="text-xs text-muted-foreground mt-1">{module.category === 'hc' ? 'Holiday Camp' : module.category === 'general' ? 'General Training' : module.category ? 'Regular' : 'Curriculum not configured'}{module.category && ` · v${module.version??1}`}{chosen>0 && ` · ${chosen} selected`}</p></div>
          <div className="management-module-progress">{module.units.length ? <><span>Learning {learned}/{module.units.length}{module.category !== 'general' && ` · Qualified ${qualified}/${module.units.length}`}</span><progress aria-label={`${module.name} learning progress`} max={module.units.length} value={learned}/></> : <span>Setup required</span>}</div><ChevronDown aria-hidden="true"/></summary>
        <div className="management-module-content space-y-3">
          {coordinator && module.category && <div className="flex justify-end"><Button size="sm" variant="outline" onClick={()=>{setVersionModule(module);setVersionCategory(module.category??'regular');setVersionReason('')}}>New version</Button></div>}
          {!module.category ? coordinator ? <CurriculumSetup disabled={busy} onSave={(category) => void mutate(() => client.rpc('muc_management_configure_curriculum', { target_module: module.id, category }), 'Curriculum configured.')} /> : <p>Curriculum setup is pending. Contact your Coordinator Teacher.</p>
            : [...new Set(module.units.map((unit) => unit.group ?? 'General Training'))].map((group) => {
              const units = module.units.filter((unit) => (unit.group ?? 'General Training') === group)
              const available = units.filter(isAssignable).map((unit) => unit.id)
              return <fieldset key={group} className="management-lesson-group" disabled={busy}>
                <legend>{coordinator && <input type="checkbox" aria-label={'Select ' + module.name + ' ' + group} disabled={!available.length}
                  checked={available.length > 0 && available.every((id) => selected.includes(id))} onChange={(event) => toggle(available, event.target.checked)} />} {group} {units[0]?.group_status && <ManagementStatus>{units[0].group_status}</ManagementStatus>}</legend>
                {coordinator && units.every(u => !u.qualified) && <Button size="sm" variant="ghost" onClick={() => { setGrant({module, group: units[0]?.group ?? null}); setGrantReason(''); setGrantSource('Coordinator Grant'); setGrantReport('') }}>Recognize competency</Button>}
                <div className="management-unit-grid">{units.map((unit) => <label className={'management-unit' + (unit.qualified ? ' management-unit-passed' : '')} key={unit.id}>
                  {coordinator && <input type="checkbox" aria-label={module.name + ' ' + unit.code} disabled={!isAssignable(unit)} checked={selected.includes(unit.id)}
                    onChange={(event) => toggle([unit.id], event.target.checked)} />}
                  <strong>{unit.code}</strong><span>{unit.qualified ? (module.category==='general'?'Completed':'Pass') + ' · ' + unit.learning_status : unit.learning_status + (unit.assignment_month ? ' · ' + unit.assignment_month.slice(0, 7) : '')}</span>
                </label>)}</div>
              </fieldset>
            })}
        </div>
      </details>})}
      {coordinator && selected.length>0 && <div className="management-assignment-actions">
        <p role="status">{validSelected.length} lessons selected · {teacherName}{validSelected.length!==selected.length&&<small className="block text-muted-foreground">{selected.length-validSelected.length} saved lessons are no longer assignable. <Button variant="outline" onClick={()=>{setSelected(validSelected);setOperationId(crypto.randomUUID())}}>Remove unavailable lessons</Button></small>}<br/><small className="text-muted-foreground">{selectionSaved?(selectionRestored?'Selection restored · saved on this device.':'Selection saved on this device.'):'Selection could not be stored. Keep this page open.'}</small></p><div className="flex gap-3"><ConfirmDraftAction title="Clear selected lessons?" description="Your selected lessons will be removed from the assignment draft." action="Clear selection" disabled={busy||!selected.length} onConfirm={clearSelection}>Clear Selection</ConfirmDraftAction>
          <Button disabled={busy || validSelected.length!==selected.length || !validSelected.length || !/^\d{4}-\d{2}$/.test(month) || !!current.error} onClick={() => setConfirm(true)}><CalendarPlus /> Assign Monthly Task</Button></div>
      </div>}
    </>}
    <Dialog open={!!grant} onOpenChange={open => {if (!open && !busy) setGrant(undefined)}}><DialogContent>
      <DialogHeader><DialogTitle>Recognize competency</DialogTitle><DialogDescription>{teacherName} · {grant?.module.name} · {grant?.group ?? 'General Training'}. Recognition qualifies every lesson in this group.</DialogDescription></DialogHeader>
      <Label>Source<select className="management-select" value={grantSource} onChange={e => setGrantSource(e.target.value)}><option>Coordinator Grant</option><option>Historical Evaluation</option></select></Label>
      {grantSource==='Historical Evaluation' && <Label>Historical report ID<Input value={grantReport} onChange={e => setGrantReport(e.target.value)} /></Label>}
      <Label>Effective date<Input type="date" value={grantDate} onChange={e=>setGrantDate(e.target.value)} /></Label>
      <Label>Reason<Input value={grantReason} maxLength={1500} onChange={e=>setGrantReason(e.target.value)} /></Label>
      {error&&<p role="alert" className="management-learning-error">{error}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={()=>{setGrant(undefined);setError('')}}>Cancel</Button><Button disabled={busy||!grantReason.trim()||!grantDate||(grantSource==='Historical Evaluation'&&!grantReport.trim())} onClick={async()=>{
        if (!grant) return
        if (await mutate(()=>client.rpc('muc_management_grant_module',{target_teacher:teacherId,target_module:grant.module.id,lesson_group:grant.group,reason:grantReason,source:grantSource,historical_report:grantSource==='Historical Evaluation'?grantReport:null,effective_date:grantDate}), 'Competency recognized.')) setGrant(undefined)
      }}>Confirm recognition</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={!!versionModule} onOpenChange={open=>{if(!open&&!busy)setVersionModule(undefined)}}><DialogContent><DialogHeader><DialogTitle>New curriculum version</DialogTitle><DialogDescription>{versionModule?.name} — previous tasks and qualifications remain attached to the previous version.</DialogDescription></DialogHeader><Label>Category<select className="management-select" value={versionCategory} onChange={e=>setVersionCategory(e.target.value as typeof versionCategory)}><option value="regular">Regular</option><option value="hc">Holiday Camp</option><option value="general">General Training</option></select></Label><Label>Reason<Input value={versionReason} onChange={e=>setVersionReason(e.target.value)} maxLength={1500}/></Label>{error&&<p role="alert" className="management-learning-error">{error}</p>}<DialogFooter><Button variant="outline" onClick={()=>{setVersionModule(undefined);setError('')}}>Cancel</Button><Button disabled={busy||!versionReason.trim()} onClick={async()=>{if(versionModule&&await mutate(()=>client.rpc('muc_management_new_curriculum_version',{target_module:versionModule.id,category:versionCategory,reason:versionReason}),'Curriculum version created.'))setVersionModule(undefined)}}>Create version</Button></DialogFooter></DialogContent></Dialog>
    {current && !current.error && tab === 'tasks' && <Card><CardContent className="py-5 space-y-4">
      <p className="font-semibold">{results.length} {results.length === 1 ? 'lesson' : 'lessons'} · {month}</p>
      {!results.length ? <p>{search ? 'No matching lessons. Clear your search to see all tasks.' : 'No tasks are assigned for this month.'}</p> : <div className="overflow-x-auto"><table className="management-table">
        <thead><tr>{['Module', 'Lesson', 'Learning Status', 'MUC Status', 'Task Status', 'Actions'].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
        <tbody>{results.slice((safePage - 1) * 5, safePage * 5).map((task) => <tr key={task.id}>
          <th scope="row" data-label="Module">{task.module}{task.original_month !== task.current_month && <small className="block font-normal text-muted-foreground">Assigned in {task.original_month.slice(0, 7)}</small>}</th>
          <td data-label="Lesson">{task.unit}</td><td data-label="Learning"><ManagementStatus>{task.learning_status}</ManagementStatus></td>
          <td data-label="MUC"><ManagementStatus>{task.muc_status}</ManagementStatus>
            {schedule && task.group && !task.qualified && <Button size="sm" variant="link" onClick={() => schedule(task.version_id + '/' + task.group)}>
              {task.booking_start ? 'View booking' : task.muc_status === 'Retake MUC' ? 'Book Retake' : task.muc_status === 'Ready to MUC' ? 'Book MUC' : 'Check group'}</Button>}</td>
          <td data-label="Task"><ManagementStatus>{task.task_status}</ManagementStatus>{task.carry_over_reason && <small className="block text-muted-foreground">{task.carry_over_reason}</small>}</td>
          {task.task_status==='Paused'?<td data-label="Actions">{coordinator?<Button size="sm" variant="outline" onClick={()=>{setResume(task);setResumeReason('')}}>Resume task</Button>:<span>Contact Coordinator</span>}</td>:task.state === 'completed' || task.revision_required || !coordinator ? <td data-label="Actions"><Button size="sm" variant="outline" disabled={task.qualified && task.state === 'open'} onClick={() => setLesson(task)}>{task.state === 'completed' ? 'View evidence' : task.revision_required ? coordinator ? 'View history' : 'Revise' : 'Open lesson'}</Button></td> :
          <td className="space-x-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => { setMoving(task); setMoveMonth(task.current_month.slice(0, 7)) }}>Move</Button>
            <AlertDialog><AlertDialogTrigger asChild><Button size="sm" variant="ghost" disabled={busy || task.state !== 'open'}>Cancel Task</Button></AlertDialogTrigger>
              <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Cancel {task.module} {task.unit}?</AlertDialogTitle><AlertDialogDescription>This removes the unsubmitted task from {month}. Its assignment history is retained.</AlertDialogDescription></AlertDialogHeader>
                <AlertDialogFooter><AlertDialogCancel>Keep Task</AlertDialogCancel><AlertDialogAction onClick={() => void mutate(() => client.rpc('muc_management_change_assignment', {
                  target_assignment: task.id, expected_revision: task.revision, operation: 'cancel',
                }), 'Task cancelled.')}>Cancel Task</AlertDialogAction></AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </td>}
        </tr>)}</tbody>
      </table></div>}
      {pageCount > 1 && <Pagination><PaginationContent><PaginationItem><PaginationPrevious href="#" aria-disabled={safePage === 1} onClick={(event) => { event.preventDefault(); setPage(Math.max(1, safePage - 1)) }} /></PaginationItem>
        <PaginationItem><span className="px-4 text-sm">Page {safePage} of {pageCount}</span></PaginationItem><PaginationItem><PaginationNext href="#" aria-disabled={safePage === pageCount}
          onClick={(event) => { event.preventDefault(); setPage(Math.min(pageCount, safePage + 1)) }} /></PaginationItem></PaginationContent></Pagination>}
    </CardContent></Card>}
    {lesson && <LessonSubmission key={lesson.id} coordinator={coordinator} client={client} task={lesson} teacher={identity.role === 'teacher' ? identity.name : teacherName}
      close={(submitted) => {
        setLesson(undefined)
        setMessage(submitted === 'refused' ? lesson.unit + ' returned for revision.' : submitted ? lesson.unit + ' submitted. Learning complete.' : '')
        setRefresh((n) => n + 1)
      }} />}
    <Dialog open={confirm} onOpenChange={(open) => { if (!busy) setConfirm(open) }}><DialogContent>
      <DialogHeader><DialogTitle>Assign Monthly Task</DialogTitle><DialogDescription>{teacherName} · {month}</DialogDescription></DialogHeader>
      <ul className="max-h-64 overflow-y-auto space-y-2">{selectedDetails.map((unit) => <li key={unit.id}>{unit.module} · {unit.code}</li>)}</ul>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}><ArrowLeft /> Back</Button><Button disabled={busy || !selectedDetails.length} onClick={() => void assign()}>{busy ? 'Assigning…' : 'Assign ' + selectedDetails.length + ' Lessons'}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={!!moving} onOpenChange={(open) => { if (!busy && !open) setMoving(undefined) }}><DialogContent>
      <DialogHeader><DialogTitle>Move Task</DialogTitle><DialogDescription>{moving?.module} · {moving?.unit}</DialogDescription></DialogHeader>
      <Label htmlFor="move-month">Month</Label><Input id="move-month" type="month" min="2000-01" max="2100-12" value={moveMonth} onChange={(event) => setMoveMonth(event.target.value)} />
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <DialogFooter><Button disabled={busy} variant="outline" onClick={() => setMoving(undefined)}>Back</Button>
        <Button disabled={busy || !/^\d{4}-\d{2}$/.test(moveMonth)} onClick={async () => {
          if (moving && await mutate(() => client.rpc('muc_management_change_assignment', { target_assignment: moving.id, expected_revision: moving.revision, operation: 'move', new_month: moveMonth + '-01' }), 'Task moved.')) setMoving(undefined)
        }}>Move Task</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={!!resume} onOpenChange={open=>{if(!open&&!busy)setResume(undefined)}}><DialogContent><DialogHeader><DialogTitle>Resume task</DialogTitle><DialogDescription>{resume?.module} · {resume?.unit}</DialogDescription></DialogHeader><Label>Reason<Input value={resumeReason} onChange={e=>setResumeReason(e.target.value)}/></Label><DialogFooter><Button variant="outline" onClick={()=>setResume(undefined)}>Cancel</Button><Button disabled={busy||!resumeReason.trim()} onClick={async()=>{if(resume&&await mutate(()=>client.rpc('muc_management_resume_task',{target_assignment:resume.id,reason:resumeReason}),'Task resumed.'))setResume(undefined)}}>Resume</Button></DialogFooter></DialogContent></Dialog>
  </>}
  </section>
}

function CurriculumSetup({ disabled, onSave }: { disabled: boolean; onSave: (category: string) => void }) {
  const [category, setCategory] = useState('regular')
  return <div className="space-y-3">
    <p className="text-muted-foreground">Set up the lessons for this module before assigning tasks.</p>
    <select aria-label="Curriculum category" className="management-select max-w-sm" value={category} disabled={disabled} onChange={(event) => setCategory(event.target.value)}>
      <option value="regular">Regular · Trial and L1-L20</option><option value="hc">Holiday Camp · Day 1 and Day 2</option><option value="general">General Training · Others</option>
    </select>
    <AlertDialog><AlertDialogTrigger asChild><Button disabled={disabled} variant="outline">Configure Curriculum</Button></AlertDialogTrigger>
      <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Configure this curriculum?</AlertDialogTitle><AlertDialogDescription>The lesson structure will be fixed for this module to preserve assignment history. Confirm the category before continuing.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Back</AlertDialogCancel><AlertDialogAction onClick={() => onSave(category)}>Configure Curriculum</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
}
