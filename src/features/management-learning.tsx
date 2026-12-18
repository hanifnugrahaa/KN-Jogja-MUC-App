import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ArrowLeft, BookOpen, CalendarPlus, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogCancel, AlertDialogAction, AlertDialogFooter } from '@/components/ui/alert-dialog'
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from '@/components/ui/pagination'
import { accountRosterSchema } from '@/lib/management-access'
import { learningCatalogSchema, monthlyTasksSchema, currentManagementMonth, isAssignable } from '@/lib/management-learning'
import type { LearningModule, MonthlyTask } from '@/lib/management-learning'

import { LessonSubmission } from './lesson-submission'

type Identity = { role: 'coordinator' } | { role: 'teacher'; teacher_id: string; name: string }
type Props = { schedule?: (group: string) => void; client: SupabaseClient; identity: Identity; initialTab: 'tracking' | 'tasks' }
type LoadState = { key: string; modules: LearningModule[]; tasks: MonthlyTask[]; error: string }

export function ManagementLearning({ schedule, client, identity, initialTab }: Props) {
  const coordinator = identity.role === 'coordinator'
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([])
  const [teacherId, setTeacherId] = useState(identity.role === 'teacher' ? identity.teacher_id : '')
  const [tab, setTab] = useState(initialTab)
  const [month, setMonth] = useState(currentManagementMonth)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [load, setLoad] = useState<LoadState>()
  const [refresh, setRefresh] = useState(0)
  const [rosterError, setRosterError] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const operationId = useRef(crypto.randomUUID())
  const [page, setPage] = useState(1)
  const [moving, setMoving] = useState<MonthlyTask>()
  const [lesson, setLesson] = useState<MonthlyTask>()
  const [moveMonth, setMoveMonth] = useState('')
  const key = [teacherId, month, tab, refresh].join('/')
  const request = useRef(0)
  useEffect(() => {
    if (!coordinator) return
    let active = true
    void client.rpc('muc_management_roster').then((result) => {
      if (!active) return
      const parsed = accountRosterSchema.safeParse(result.data)
      if (result.error || !parsed.success) setRosterError('Could not load teacher profiles.')
      else {
        setTeachers(parsed.data.filter((teacher) => teacher.active))
        setTeacherId((value) => value || parsed.data.find((teacher) => teacher.active)?.id || '')
        setRosterError('')
      }
    })
    return () => { active = false }
  }, [client, coordinator, refresh])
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
  const selectedDetails = modules.flatMap((module) => module.units.filter((unit) => selected.includes(unit.id)).map((unit) => ({ module: module.name, ...unit })))
  const results = tasks.filter((task) => [task.module, task.unit, task.group ?? ''].some((value) => value.toLowerCase().includes(search.toLowerCase())))
  const pageCount = Math.max(1, Math.ceil(results.length / 5))
  const safePage = Math.min(page, pageCount)
  const teacherName = teachers.find((teacher) => teacher.id === teacherId)?.name ?? 'Teacher'
  function clearSelection() { setSelected([]); operationId.current = crypto.randomUUID() }
  async function mutate(operation: () => PromiseLike<{ error: unknown }>, success: string) {
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await operation()
      if (result.error) throw result.error
      setMessage(success); setRefresh((value) => value + 1)
      return true
    } catch {
      setError('Could not save the change. Reload the list and check the current state before trying again.')
      return false
    } finally { setBusy(false) }
  }
  async function assign() {
    const saved = await mutate(() => client.rpc('muc_management_assign_lessons', {
      target_teacher: teacherId, unit_ids: selected, task_month: month + '-01', operation_id: operationId.current,
    }), 'Monthly task assigned.')
    if (saved) { setConfirm(false); clearSelection(); setTab('tasks') }
  }
  function toggle(ids: string[], checked: boolean) {
    operationId.current = crypto.randomUUID()
    setSelected((previous) => checked ? [...new Set([...previous, ...ids])] : previous.filter((id) => !ids.includes(id)))
    setMessage('')
  }
  return <section className="management-learning space-y-5" aria-busy={busy}>
    <div className="management-learning-heading"><div><h1>{coordinator ? 'Learning' : tab === 'tracking' ? 'Teacher Module Tracking' : 'Monthly Task'}</h1>
      <p className="text-muted-foreground">Koding Next Yogyakarta</p></div><BookOpen className="text-primary" aria-hidden="true" /></div>
    {coordinator && <div className="management-learning-tabs" role="tablist" aria-label="Learning views">
      <button role="tab" aria-selected={tab === 'tracking'} disabled={busy} onClick={() => { setTab('tracking'); clearSelection(); setSearch('') }}>Module Tracking</button>
      <button role="tab" aria-selected={tab === 'tasks'} disabled={busy} onClick={() => { setTab('tasks'); clearSelection(); setSearch(''); setPage(1) }}>Monthly Task</button>
    </div>}
    <div className="management-learning-filters">
      {coordinator && <div><Label htmlFor="learning-teacher">Teacher</Label><select id="learning-teacher" className="management-select" value={teacherId} disabled={busy} onChange={(event) => {
        setTeacherId(event.target.value); clearSelection(); setMessage(''); setPage(1)
      }}><option value="">Choose a teacher</option>{teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></div>}
      {(tab === 'tasks' || coordinator) && <div><Label htmlFor="task-month">{tab === 'tracking' ? 'Assign to month' : 'Month'}</Label>
        <Input id="task-month" type="month" required min="2000-01" max="2100-12" value={month} disabled={busy} onChange={(event) => { setMonth(event.target.value); operationId.current = crypto.randomUUID(); setPage(1); setMessage('') }} /></div>}
      <div><Label htmlFor="learning-search">Find a {tab === 'tracking' ? 'module' : 'task'}</Label><div className="flex items-center gap-2"><Search size={18} aria-hidden="true" />
        <Input id="learning-search" placeholder={tab === 'tracking' ? 'Search modules' : 'Search module, group or lesson'} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} /></div></div>
    </div>
    {(rosterError || error || current?.error) && <div role="alert" className="management-learning-error">{rosterError || error || current?.error}<Button variant="outline" className="ml-3" onClick={() => { setRefresh((value) => value + 1); setError('') }}>Reload</Button></div>}
    {message && <p role="status" className="management-learning-success">{message}</p>}
    {!teacherId && !rosterError && <p>{coordinator ? 'Choose a teacher to continue.' : 'Teacher profile unavailable.'}</p>}
    {teacherId && !current && !rosterError && <p role="status">Loading {tab === 'tracking' ? 'curriculum' : 'tasks'}…</p>}
    {current && !current.error && tab === 'tracking' && <>
      {modules.length === 0 && <Card><CardContent className="py-6">No modules are available.</CardContent></Card>}
      {modules.filter((module) => module.name.toLowerCase().includes(search.toLowerCase())).map((module) => <Card key={module.id}>
        <CardHeader><div className="flex flex-wrap items-center justify-between gap-3"><CardTitle>{module.name} {module.age && <span className="text-muted-foreground text-sm">{module.age}</span>}</CardTitle>
          {module.category && <Badge variant="secondary">{module.category === 'hc' ? 'Holiday Camp' : module.category === 'general' ? 'General Training' : 'Regular'}</Badge>}</div></CardHeader>
        <CardContent className="space-y-4">
          {!module.category ? coordinator ? <CurriculumSetup disabled={busy} onSave={(category) => void mutate(() => client.rpc('muc_management_configure_curriculum', { target_module: module.id, category }), 'Curriculum configured.')} /> : <p>Curriculum setup is pending. Contact your Coordinator Teacher.</p>
            : [...new Set(module.units.map((unit) => unit.group ?? 'General Training'))].map((group) => {
              const units = module.units.filter((unit) => (unit.group ?? 'General Training') === group)
              const available = units.filter(isAssignable).map((unit) => unit.id)
              return <fieldset key={group} className="management-lesson-group" disabled={busy}>
                <legend>{coordinator && <input type="checkbox" aria-label={'Select ' + module.name + ' ' + group} disabled={!available.length}
                  checked={available.length > 0 && available.every((id) => selected.includes(id))} onChange={(event) => toggle(available, event.target.checked)} />} {group} {units[0]?.group_status && <Badge variant="outline">{units[0].group_status}</Badge>}</legend>
                <div className="management-unit-grid">{units.map((unit) => <label className={'management-unit' + (unit.qualified ? ' management-unit-passed' : '')} key={unit.id}>
                  {coordinator && <input type="checkbox" aria-label={module.name + ' ' + unit.code} disabled={!isAssignable(unit)} checked={selected.includes(unit.id)}
                    onChange={(event) => toggle([unit.id], event.target.checked)} />}
                  <strong>{unit.code}</strong><span>{unit.qualified ? 'Pass · Read-only' : unit.assignment_id ? (unit.assignment_state === 'completed' ? 'Complete' : 'Assigned') + ' · ' + unit.assignment_month?.slice(0, 7) : 'Not assigned'}</span>
                </label>)}</div>
              </fieldset>
            })}
        </CardContent>
      </Card>)}
      {coordinator && <div className="management-assignment-actions">
        <p>{selected.length} lessons selected · {teacherName}</p><div className="flex gap-3"><Button variant="outline" disabled={busy || !selected.length} onClick={clearSelection}>Clear Selection</Button>
          <Button disabled={busy || !selected.length || !/^\d{4}-\d{2}$/.test(month) || !!current.error} onClick={() => setConfirm(true)}><CalendarPlus /> Assign Monthly Task</Button></div>
      </div>}
    </>}
    {current && !current.error && tab === 'tasks' && <Card><CardContent className="py-5 space-y-4">
      <p className="font-semibold">{results.length} {results.length === 1 ? 'lesson' : 'lessons'} · {month}</p>
      {!results.length ? <p>{search ? 'No matching lessons. Clear your search to see all tasks.' : 'No tasks are assigned for this month.'}</p> : <div className="overflow-x-auto"><table className="management-table">
        <thead><tr>{['Module', 'Lesson', 'Learning Status', 'MUC Status', 'Actions'].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
        <tbody>{results.slice((safePage - 1) * 5, safePage * 5).map((task) => <tr key={task.id}>
          <th scope="row">{task.module}{task.original_month !== task.current_month && <small className="block font-normal text-muted-foreground">Assigned in {task.original_month.slice(0, 7)}</small>}</th>
          <td>{task.unit}</td><td><Badge variant="secondary">{task.revision_required ? 'Revision Required' : task.state === 'completed' ? 'Complete' : 'Not Started'}</Badge></td>
          <td><Badge variant="outline">{task.muc_status}</Badge>
            {schedule && task.group && !task.qualified && <Button size="sm" variant="link" onClick={() => schedule(task.version_id + '/' + task.group)}>
              {task.booking_start ? 'View booking' : task.muc_status === 'Retake MUC' ? 'Book Retake' : task.muc_status === 'Ready to MUC' ? 'Book MUC' : 'Check group'}</Button>}</td>
          {task.state === 'completed' || task.revision_required || !coordinator ? <td><Button size="sm" variant="outline" disabled={task.qualified && task.state === 'open'} onClick={() => setLesson(task)}>{task.state === 'completed' ? 'View evidence' : task.revision_required ? coordinator ? 'View history' : 'Revise' : 'Open lesson'}</Button></td> :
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
    {lesson && <LessonSubmission coordinator={coordinator} client={client} task={lesson} teacher={identity.role === 'teacher' ? identity.name : teacherName}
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
