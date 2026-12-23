import { managementError } from '@/lib/management-errors'
import { ConfirmDraftAction } from '@/components/confirm-draft-action'
import { useWorkspaceDraft } from '@/lib/workspace-draft'
import { useEffect, useState } from 'react'
import { BookingEvaluation } from './booking-evaluation'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ManagementStatus } from '@/components/management-status'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'

const agendaSchema = z.object({
  groups: z.array(z.object({ version_id: z.uuid(), module: z.string(), group_code: z.string(), status: z.string(),
    missing: z.array(z.string()), unassigned: z.array(z.string()) })),
  available: z.array(z.string()),
  bookings: z.array(z.object({ id: z.uuid(), starts: z.string(), module: z.string(), group_code: z.string(),
    checked_in: z.boolean(), checked_out: z.boolean(), saved: z.boolean(), can_check_in: z.boolean(), draft: z.boolean(),
    calendar: z.string(), meet: z.url().nullable(), calendar_url: z.url().nullable(),
    teacher: z.string(), mode: z.string(), status: z.string(), can_change: z.boolean(),
    request: z.string().nullable(), decision: z.string().nullable(), destination: z.string().nullable(), origin:z.string().optional() })),
})
type Agenda = z.infer<typeof agendaSchema>
type Props = { client: SupabaseClient; coordinator: boolean; name: string; initialGroup: string; onTasks?: () => void }

const day = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(d)
const time = (hour: number) => String(hour).padStart(2, '0') + ':00'
function label(start: string) {
  const date = new Date(start)
  const hour = (date.getUTCHours() + 7) % 24
  return date.toLocaleDateString('en-GB', { timeZone: 'Asia/Jakarta', dateStyle: 'medium' }) + ' · ' + time(hour) + '–' + time(hour + 2) + ' WIB'
}
const field = 'grid gap-2 text-sm font-medium'
const select = 'management-select'

export function GroupSchedule({ client, coordinator, name, initialGroup, onTasks }: Props) {
  const [now, setNow] = useState(() => Date.now())
  const [editor, setEditor] = useState('')
  const [agenda, setAgenda] = useState<Agenda>()
  const [groupId, setGroupId, groupSaved] = useWorkspaceDraft('schedule.group',initialGroup,!!initialGroup)
  const [date, setDate] = useWorkspaceDraft('schedule.date',()=>day(new Date()))
  const [slot, setSlot, slotSaved] = useWorkspaceDraft('schedule.slot','',!!initialGroup)
  const [mode, setMode] = useWorkspaceDraft('schedule.mode','Offline')
  const [evaluationMode,setEvaluationMode]=useWorkspaceDraft('schedule.evaluationMode','Offline')
  const [actionSlot,setActionSlot]=useState('')
  const [requestSlot,setRequestSlot]=useWorkspaceDraft('schedule.requestSlot','')
  const [action, setAction] = useState('')
  const [id, setId] = useState('')
  const [changeTarget,setChangeTarget]=useWorkspaceDraft('schedule.changeTarget','')
  const [reason, setReason] = useWorkspaceDraft('schedule.reason','')
  const [other, setOther] = useWorkspaceDraft('schedule.other','')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [targetTeacher,setTargetTeacher]=useWorkspaceDraft('schedule.teacher','')
  const [roster,setRoster]=useState<{id:string;name:string}[]>([])
  const [teacherGroups,setTeacherGroups]=useState<Agenda['groups']>([])
  const [loadedTeacher,setLoadedTeacher]=useState('')
  const [newEvaluation,setNewEvaluation]=useState(false)
  const [evaluationGroups,setEvaluationGroups]=useState<{version_id:string;module:string;group_code:string}[]>([])
  const [evaluationOrigin,setEvaluationOrigin]=useWorkspaceDraft('schedule.evaluationOrigin','Start MUC Session')
  const [evaluationTeacher,setEvaluationTeacher]=useWorkspaceDraft('schedule.evaluationTeacher','')
  const [evaluationGroup,setEvaluationGroup]=useWorkspaceDraft('schedule.evaluationGroup','')
  const [evaluationReason,setEvaluationReason]=useWorkspaceDraft('schedule.evaluationReason','')
  const [actualStart,setActualStart]=useWorkspaceDraft('schedule.actualStart','')
  const [actualEnd,setActualEnd]=useWorkspaceDraft('schedule.actualEnd','')
  useEffect(()=>{if(!newEvaluation)return;let active=true;void client.rpc('muc_management_evaluation_groups').then(r=>{const parsed=z.array(z.object({version_id:z.uuid(),module:z.string(),group_code:z.string()})).safeParse(r.data);if(active)setEvaluationGroups(parsed.data??[])});return()=>{active=false}},[client,newEvaluation])
  useEffect(()=>{if(!coordinator)return;let active=true;void client.rpc('muc_management_roster').then(r=>{const parsed=z.array(z.object({id:z.uuid(),name:z.string(),active:z.boolean()})).safeParse(r.data);if(active&&parsed.success)setRoster(parsed.data.filter(t=>t.active))});return()=>{active=false}},[client,coordinator])
  useEffect(()=>{if(!coordinator||!targetTeacher)return;let active=true;void client.rpc('muc_management_booking_groups',{target_teacher:targetTeacher}).then(r=>{const parsed=agendaSchema.shape.groups.safeParse(r.data);if(active){setTeacherGroups(parsed.data??[]);if(parsed.success)setLoadedTeacher(targetTeacher)}});return()=>{active=false}},[client,coordinator,targetTeacher,refresh])
  useEffect(() => {
    let active = true
    let sequence = 0
    async function load() {
      const current = ++sequence
      const result = await client.rpc('muc_agenda')
      if (!active || current !== sequence) return
      const parsed = agendaSchema.safeParse(result.data)
      if (!parsed.success || result.error) {
        setAgenda(undefined)
        setError('Could not load the schedule. Check your access and try again.')
      } else {
        setNow(Date.now())
        setAgenda(parsed.data)
      }
    }
    void load()
    const timer = window.setInterval(load, 15000)
    window.addEventListener('focus', load)
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', load) }
  }, [client, refresh])
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 4500)
    return () => clearTimeout(timer)
  }, [message])
  const group = (coordinator?teacherGroups:agenda?.groups)?.find(g => g.version_id + '/' + g.group_code === groupId)
  const booking = agenda?.bookings.find(b => b.id === id)
  const change = action === 'cancel' || action === 'request'
  const feedback = reason === 'Other' ? other.trim() : reason
  const retake = group?.status === 'Retake MUC'
  const ready = group?.status === 'Ready to MUC' || retake
  function review(op: string, bookingId = '', start = '') {
    setAction(op); setId(bookingId); setActionSlot(start); if(changeTarget!==op+'/'+bookingId){setChangeTarget(op+'/'+bookingId);setReason('');setOther('');setRequestSlot('')}; setError(''); setMessage('')
  }
  async function save() {
    setBusy(true)
    const { error } = coordinator&&action==='book' ? await client.rpc('muc_management_book_for',{target_teacher:targetTeacher,slot_time:slot,curriculum:group?.version_id,lesson_group:group?.group_code,session_mode:mode}) : await client.rpc('muc_schedule_action', {
      operation: action, slot_time: (action==='book'?slot:action==='request'?requestSlot:actionSlot) || null, booking_id: id || null,
      curriculum: group?.version_id, lesson_group: group?.group_code, session_mode: mode, reason: feedback,
    })
    setBusy(false)
    setRefresh(n => n + 1)
    if (error) { setError(managementError(error,'The booking could not be updated. Check group readiness and slot availability, then try again.')); return }
    if(action==='book')setSlot('')
    setRequestSlot('');setChangeTarget('');setReason('');setOther('')
    setAction('')
    setMessage(action === 'book' ? 'MUC scheduled. Review the lesson plans for every lesson in this group.' :
      action === 'request' ? 'Request sent. Your original booking remains active until approval.' : 'Schedule updated.')
  }
  async function attendance(target: string, operation: 'checkin' | 'checkout') {
    setBusy(true)
    setError('')
    setMessage('')
    const { error } = await client.rpc('muc_evaluate', { target, operation })
    setBusy(false)
    setRefresh(n => n + 1)
    if (error) setError(managementError(error,'Could not change attendance. Check the booking time and session status.'))
    else setMessage(operation === 'checkin' ? 'Checked in.' : 'Checked out.')
  }
  async function startEvaluation(){const g=evaluationGroups.find(x=>x.version_id+'/'+x.group_code===evaluationGroup);if(!g)return;setBusy(true);const {data,error}=await client.rpc('muc_management_new_evaluation',{target_teacher:evaluationTeacher,curriculum:g.version_id,lesson_group:g.group_code,session_mode:evaluationMode,evaluation_origin:evaluationOrigin,reason:evaluationReason,actual_start:actualStart?new Date(actualStart+':00+07:00').toISOString():null,actual_end:actualEnd?new Date(actualEnd+':00+07:00').toISOString():null});setBusy(false);if(error){setError(managementError(error,'Could not open the evaluation. Check the teacher, group, date and time, then try again.'));return}setNewEvaluation(false);setEvaluationReason('');setActualStart('');setActualEnd('');setEvaluationTeacher('');setEvaluationGroup('');setEvaluationMode('Offline');setEvaluationOrigin('Start MUC Session');setEditor(data)}
  if (editor && coordinator) return <BookingEvaluation id={editor} client={client} back={value => {
    setEditor('')
    setMessage(value)
    setRefresh(n => n + 1)
    window.scrollTo(0, 0)
  }} />
  const title = ({ book: 'Book MUC', open: 'Open slot', close: 'Close slot', request: 'Request change',
    approve: 'Approve request', decline: 'Decline request', cancel: 'Cancel booking' } as Record<string,string>)[action]
  return <section className="min-w-0 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1>MUC Schedule</h1>{coordinator&&<Button onClick={()=>setNewEvaluation(true)}>New Evaluation</Button>}</div>
    {error && !action && !newEvaluation && <p role="alert" className="management-learning-error">{error} <Button variant="outline" onClick={() => { setError(''); setRefresh(n => n + 1) }}>Retry</Button></p>}
    {message && <p role="status" className="management-learning-success">{message}</p>}
    {!agenda && !error && <p role="status">Loading schedule…</p>}
    {agenda && <>
      {groupId&&!group&&(!coordinator||loadedTeacher===targetTeacher)&&<p role="status" className="management-learning-error">The saved lesson group is no longer available. Choose another group. <Button variant="outline" onClick={()=>{setGroupId('');setSlot('')}}>Clear group</Button></p>}
      {slot&&!agenda.available.includes(slot)&&<p role="status" className="management-learning-error">The saved time slot is no longer available. Choose another time. <Button variant="outline" onClick={()=>setSlot('')}>Clear time</Button></p>}
      {(groupId||slot||targetTeacher)&&<div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span role="status">{groupSaved&&slotSaved?'Booking selection saved on this device.':'Booking selection could not be stored.'}</span><ConfirmDraftAction title="Discard booking selection?" description="Your teacher, group and slot selection will be cleared." action="Discard selection" onConfirm={()=>{setGroupId('');setTargetTeacher('');setSlot('');setMode('Offline')}}>Clear selection</ConfirmDraftAction></div>}
      <Card><CardContent className="space-y-4 py-5">
        {coordinator ? <>
          <label className={field}>Open MUC slots · Monday–Saturday
            <Input className="max-w-xs" type="date" min={day(new Date(now))} value={date} onChange={e => setDate(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">{[8,10,13,15,17,19].map(hour => {
            const d = new Date(date + 'T' + time(hour) + ':00+07:00')
            const opened = [...agenda.available,...agenda.bookings.map(b => b.starts)].some(s => Date.parse(s) === +d)
            return <Button key={hour} variant="outline" disabled={!date || d.getUTCDay() === 0 || +d <= now || opened}
              onClick={() => review('open', '', d.toISOString())}>{time(hour)}–{time(hour+2)}</Button>
          })}</div>
          <h2 className="font-semibold">Available slots</h2>
          {!agenda.available.length && <p>No slots open.</p>}
          {agenda.available.map(s => <div key={s} className="flex flex-wrap items-center justify-between gap-2 text-sm">{label(s)}
            <Button size="sm" variant="outline" onClick={() => review('close','',s)}>Close slot</Button></div>)}
          <h2 className="font-semibold border-t pt-4">Book on behalf of a teacher</h2>
          <label className={field}>Teacher<select className={select} value={targetTeacher} onChange={e=>{setTargetTeacher(e.target.value);setGroupId('');setTeacherGroups([]);setLoadedTeacher('');setSlot('')}}><option value="">Choose teacher</option>{roster.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          {targetTeacher&&<label className={field}>Lesson group<select className={select} value={groupId} onChange={e=>setGroupId(e.target.value)}><option value="">Choose group</option>{teacherGroups.map(g=><option key={g.version_id+g.group_code} value={g.version_id+'/'+g.group_code} disabled={!['Ready to MUC','Retake MUC'].includes(g.status)}>{g.module} · {g.group_code} · {g.status}</option>)}</select></label>}
          {ready&&<><label className={field}>Available slot<select className={select} value={slot} onChange={e=>setSlot(e.target.value)}><option value="">Choose time</option>{agenda.available.map(s=><option key={s} value={s}>{label(s)}</option>)}</select></label><label className={field}>Mode<select className={select} value={mode} onChange={e=>setMode(e.target.value)}><option>Offline</option><option>Online</option></select></label><Button disabled={!agenda.available.includes(slot)} onClick={()=>review('book','',slot)}>Book MUC</Button></>}
        </> : <>
          <label className={field}>Module &amp; lesson group
            <select className={select} value={groupId} onChange={e => { setGroupId(e.target.value); setSlot(''); setMessage('') }}>
              <option value="">Choose a lesson group</option>
              {agenda.groups.map(g => <option key={g.version_id + g.group_code} value={g.version_id + '/' + g.group_code}>{g.module} · {g.group_code}</option>)}
            </select>
          </label>
          {!agenda.groups.length && <p>Contact your Coordinator Teacher to assign a lesson group.</p>}
          {group && <ManagementStatus>{group.status}</ManagementStatus>}
          {!!group?.missing.length && <div className="rounded-md border bg-muted p-3 space-y-2 text-sm">
            <p>Missing submissions: {group.missing.join(', ')}</p>
            {!!group.unassigned.length && <p>Contact your Coordinator Teacher to assign {group.unassigned.join(', ')}.</p>}
            {onTasks && <Button variant="outline" onClick={onTasks}>Go to Monthly Task</Button>}
          </div>}
          {ready && (agenda.available.length ? <>
            <label className={field}>Available slots<select className={select} value={slot} onChange={e => setSlot(e.target.value)}>
              <option value="">Choose a time</option>{agenda.available.map(s => <option key={s} value={s}>{label(s)}</option>)}
            </select></label>
            <label className={field}>Session mode<select className={select} value={mode} onChange={e => setMode(e.target.value)}><option>Offline</option><option>Online</option></select></label>
            <Button disabled={!agenda.available.includes(slot)} onClick={() => review('book','',slot)}>{retake ? 'Book Retake' : 'Book MUC'}</Button>
          </> : <p>No open slots yet. Check back later.</p>)}
        </>}
      </CardContent></Card>
      <h2 className="font-semibold">{coordinator ? 'Bookings' : 'My bookings'}</h2>
      {!agenda.bookings.length && <p>No active bookings.</p>}
      {agenda.bookings.map(b => <Card key={b.id}><CardContent className="space-y-2 py-4 text-sm">
        <ManagementStatus>{b.status}</ManagementStatus>
        <h3 className="font-semibold">{b.teacher} · {b.module} · {b.group_code}</h3>
        <p>{label(b.starts)} · {b.mode}</p>
        <div className="flex flex-wrap items-center gap-3">
          {b.calendar !== 'Synced' && <span className="text-muted-foreground">Google Calendar · {b.calendar}</span>}
          {b.calendar_url && <a className="text-primary underline" href={b.calendar_url} target="_blank" rel="noreferrer">Open in Google Calendar</a>}
          {b.meet && <a className="text-primary underline" href={b.meet} target="_blank" rel="noreferrer">Join Google Meet</a>}
        </div>
        {b.request && <p>{b.destination ? 'Move to ' + label(b.destination) : 'Cancellation requested'} · {b.request}</p>}
        {b.decision && <p>{b.decision}</p>}
        <div className="flex flex-wrap gap-2">{coordinator ? b.checked_in || b.origin==='Evaluation Only' ? <>
          {!b.saved && <Button onClick={() => { setEditor(b.id); window.scrollTo(0, 0) }}>{b.draft ? 'Continue Evaluation' : 'Open Evaluation'}</Button>}
          {!b.checked_out && b.origin!=='Evaluation Only' && <Button variant="outline" disabled={busy} onClick={() => void attendance(b.id,'checkout')}>Check Out</Button>}
        </> : <>
          {b.can_check_in && <Button disabled={busy} onClick={() => void attendance(b.id,'checkin')}>Check In</Button>}
          {b.request && <><Button onClick={() => review('approve',b.id)}>Approve</Button><Button variant="outline" onClick={() => review('decline',b.id)}>Decline</Button></>}
          <Button variant="outline" onClick={() => review('cancel',b.id)}>Cancel booking</Button>
        </> : b.can_change && !b.request && <Button variant="outline" onClick={() => review('request',b.id)}>Request change</Button>}</div>
      </CardContent></Card>)}
    </>}
    <Dialog open={!!action} onOpenChange={open => { if (!open && !busy) setAction('') }}><DialogContent>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>
        {booking ? [booking.teacher,booking.module,booking.group_code,label(booking.starts)].join(' · ') : action==='book' ? slot&&label(slot) : actionSlot&&label(actionSlot)}
      </DialogDescription></DialogHeader>
      {action === 'book' && <><p>{coordinator?roster.find(t=>t.id===targetTeacher)?.name:name} · {group?.module} · {group?.group_code}</p>
        <p>{mode === 'Offline' ? 'Offline · Koding Next Yogyakarta' : 'Online · Your Meet link will appear here after Google Calendar syncs.'}</p>
        <p className="text-sm">{Date.parse(slot)-now <= 7200000 ? 'This booking cannot be changed by the teacher.' : 'Request changes at least two hours before the session.'}</p></>}
      {action === 'approve' && <p>{booking?.destination ? 'Move to ' + label(booking.destination) : 'Cancel this booking'} · {booking?.request}</p>}
      {action === 'request' && <label className={field}>Requested change<select className={select} value={requestSlot} onChange={e => setRequestSlot(e.target.value)}>
        <option value="">Cancel booking</option>{agenda?.available.map(s => <option key={s} value={s}>Move to {label(s)}</option>)}
      </select></label>}
      {change && <label className={field}>Reason<select className={select} value={reason} onChange={e => setReason(e.target.value)}>
        <option value="">Choose a reason</option>{(coordinator?['Health Issues','Schedule Conflict','Technical Issues','Teacher No Show','Coordinator Unavailable','Scheduling Error','Other']:['Personal Matters','Health Issues','Schedule Conflict','Insufficient Preparation','Technical Issues','Other']).map(r=><option key={r}>{r}</option>)}
      </select>{reason === 'Other' && <Input aria-label="Other reason" maxLength={500} value={other} onChange={e => setOther(e.target.value)} />}</label>}
      {error&&<p role="alert" className="management-learning-error">{error}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={() => {setAction('');setError('')}}>Back</Button>
        <Button disabled={busy || !agenda || (change && !feedback) || (!!id && !booking) || (action === 'book' && (!ready || !agenda?.available.includes(slot)))} onClick={() => void save()}>Confirm</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={newEvaluation} onOpenChange={setNewEvaluation}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>New Evaluation</DialogTitle><DialogDescription>Record an unscheduled or historical MUC. Your input is saved on this device.</DialogDescription></DialogHeader>
      <label className={field}>Type<select className={select} value={evaluationOrigin} onChange={e=>setEvaluationOrigin(e.target.value)}><option>Start MUC Session</option><option>Record Past Session</option><option>Evaluation Only</option></select></label>
      <label className={field}>Teacher<select className={select} value={evaluationTeacher} onChange={e=>setEvaluationTeacher(e.target.value)}><option value="">Choose teacher</option>{roster.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label className={field}>Group<select className={select} value={evaluationGroup} onChange={e=>setEvaluationGroup(e.target.value)}><option value="">Choose group</option>{evaluationGroups.map(g=><option key={g.version_id+g.group_code} value={g.version_id+'/'+g.group_code}>{g.module} · {g.group_code}</option>)}</select></label>
      <label className={field}>Mode<select className={select} value={evaluationMode} onChange={e=>setEvaluationMode(e.target.value)}><option>Offline</option><option>Online</option></select></label>
      {evaluationOrigin!=='Start MUC Session'&&<label className={field}>Date and start (WIB)<Input type="datetime-local" value={actualStart} onChange={e=>setActualStart(e.target.value)}/></label>}
      {evaluationOrigin==='Record Past Session'&&<label className={field}>End (WIB)<Input type="datetime-local" value={actualEnd} onChange={e=>setActualEnd(e.target.value)}/></label>}
      <label className={field}>Reason<Input value={evaluationReason} maxLength={1500} onChange={e=>setEvaluationReason(e.target.value)}/></label>
      {error&&<p role="alert">{error}</p>}<DialogFooter><ConfirmDraftAction title="Discard evaluation draft?" description="The identity, time and reason you entered will be cleared." action="Discard draft" onConfirm={()=>{setEvaluationReason('');setActualStart('');setActualEnd('');setEvaluationTeacher('');setEvaluationGroup('');setEvaluationMode('Offline');setEvaluationOrigin('Start MUC Session');setNewEvaluation(false)}}>Discard draft</ConfirmDraftAction><Button variant="outline" onClick={()=>setNewEvaluation(false)}>Back</Button><Button disabled={busy||!roster.some(t=>t.id===evaluationTeacher)||!evaluationGroups.some(g=>g.version_id+'/'+g.group_code===evaluationGroup)||!evaluationReason.trim()||(evaluationOrigin==='Record Past Session'&&(!actualStart||!actualEnd))} onClick={()=>void startEvaluation()}>Open Evaluation</Button></DialogFooter>
    </DialogContent></Dialog>
  </section>
}
