import { useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Eye, EyeOff, LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AcademicPicker, AcademicSelect } from './academic-fields'
import { scheduleDateLabel, scheduleError, scheduleKinds } from '@/lib/muc-schedule'
import type { ScheduleBooking, ScheduleCatalog, ScheduleRequest, ScheduleSlot } from '@/lib/muc-schedule'
import { timeLabel, timeOptions } from '@/lib/weekly-schedule'
import { jakartaDate } from '@/lib/academic'

export function ScheduleLogin({ client, onClose, onSignedIn, returnFocus }: { client: SupabaseClient; onClose: () => void; onSignedIn: () => void; returnFocus?: () => void }) {
  const [email, setEmail] = useState('teacher@knjogja.com')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}><DialogContent className="muc-schedule-dialog" onCloseAutoFocus={(event) => { if (returnFocus) { event.preventDefault(); returnFocus() } }}>
    <DialogHeader><DialogTitle>Teacher login</DialogTitle><DialogDescription>Sign in to book an available place.</DialogDescription></DialogHeader>
    <form className="muc-schedule-form" onSubmit={async (event) => {
      event.preventDefault(); setBusy(true); setError('')
      try {
        const result = await client.auth.signInWithPassword({ email: email.trim(), password })
        if (result.error) throw result.error
        const role = await client.rpc('muc_schedule_identity')
        if (role.error || (!role.data.editor && !role.data.coordinator)) { setError('This account does not have schedule booking access.'); return }
        setPassword(''); onSignedIn(); onClose()
      } catch { setError('Could not sign in. Check your email and password.') }
      finally { setBusy(false) }
    }}>
      <fieldset disabled={busy} className="grid gap-4">
        <div className="grid gap-2"><Label htmlFor="schedule-email">Email</Label><Input id="schedule-email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></div>
        <div className="grid gap-2"><Label htmlFor="schedule-password">Password</Label><div className="relative"><Input id="schedule-password" className="pr-12" type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          <Button type="button" variant="ghost" size="icon-sm" className="muc-schedule-password-toggle absolute right-0 top-0" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff /> : <Eye />}</Button></div></div>
      </fieldset>
      {error && <p role="alert" className="field-error">{error}</p>}
      <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy}>{busy && <LoaderCircle className="animate-spin" />}Sign in</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>
}

export function SlotEditor({ client, catalog, initial, onClose, onSaved }: {
  client: SupabaseClient; catalog: ScheduleCatalog; initial: { date: string; start: number; end: number; slot?: ScheduleSlot }; onClose: () => void; onSaved: () => void
}) {
  const opener = useRef(document.activeElement as HTMLElement | null)
  const [date, setDate] = useState(initial.date)
  const [start, setStart] = useState(initial.start)
  const [end, setEnd] = useState(initial.end)
  const [kinds, setKinds] = useState<string[]>(initial.slot?.kinds ?? ['MUC', 'Training', 'Self Learning'])
  const [supervisor, setSupervisor] = useState(initial.slot?.supervisor_id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}><DialogContent className="muc-schedule-dialog" onCloseAutoFocus={(event) => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus() } }}>
    <DialogHeader><DialogTitle>{initial.slot ? 'Edit available slot' : 'Open available slot'}</DialogTitle><DialogDescription>Two places per slot. All times are in WIB.</DialogDescription></DialogHeader>
    <form className="muc-schedule-form" onSubmit={async (event) => {
      event.preventDefault(); if (end <= start || !kinds.length) { setError('Choose a valid time and at least one activity.'); return }
      setBusy(true); setError('')
      try {
        const result = await client.rpc('muc_schedule_save_slot', { details: { date, start, end, kinds, supervisor_id: supervisor }, slot_id: initial.slot?.id ?? null, expected_revision: initial.slot?.revision ?? null })
        if (result.error) throw result.error
        toast.success('Available slot saved.'); onSaved(); onClose()
      } catch (error) { setError(scheduleError(error)) }
      finally { setBusy(false) }
    }}><fieldset disabled={busy} className="grid gap-4">
      <div className="grid gap-2"><Label htmlFor="muc-slot-date">Date</Label><Input id="muc-slot-date" type="date" min={jakartaDate()} required value={date} onChange={(event) => setDate(event.target.value)} /></div>
      <div className="grid grid-cols-2 gap-3"><AcademicSelect id="muc-slot-start" label="Start" value={String(start)} options={timeOptions.slice(0, -1)} onChange={(value) => { const next = Number(value); setStart(next); setEnd(Math.min(1140, next + end - start)) }} />
        <AcademicSelect id="muc-slot-end" label="End" value={String(end)} options={timeOptions.filter((item) => Number(item.value) > start)} onChange={(value) => setEnd(Number(value))} /></div>
      <fieldset className="muc-schedule-duration"><legend>Duration</legend><div role="group" aria-label="Slot duration">{[45, 60, 90, 120].map((minutes) => <Button key={minutes} type="button" size="sm" variant="outline" aria-pressed={end - start === minutes} disabled={start + minutes > 1140} onClick={() => setEnd(start + minutes)}>{minutes} min</Button>)}</div></fieldset>
      <fieldset className="muc-schedule-activity-options"><legend>Allowed activities</legend><ToggleGroup type="multiple" value={kinds} onValueChange={setKinds} disabled={busy} variant="outline" aria-label="Allowed activities">{scheduleKinds.map((kind) => <ToggleGroupItem key={kind} value={kind}>{kind}</ToggleGroupItem>)}</ToggleGroup></fieldset>
      <AcademicPicker id="muc-slot-supervisor" label="Supervisor (optional)" value={supervisor} options={[{ id: '', name: 'Not assigned' }, ...catalog.teachers]} onChange={setSupervisor} />
    </fieldset>{error && <p role="alert" className="field-error">{error}</p>}<DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy}>{busy ? 'Saving…' : 'Save slot'}</Button></DialogFooter></form>
  </DialogContent></Dialog>
}

export function BookingEditor({ client, slot, catalog, onClose, onSaved, returnFocus }: { client: SupabaseClient; slot: ScheduleSlot; catalog: ScheduleCatalog; onClose: () => void; onSaved: () => void; returnFocus?: () => void }) {
  const [teacher, setTeacher] = useState('')
  const [module, setModule] = useState('')
  const [kind, setKind] = useState(slot.kinds[0])
  const [lesson, setLesson] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}><DialogContent className="muc-schedule-dialog" onCloseAutoFocus={(event) => { if (returnFocus) { event.preventDefault(); returnFocus() } }}>
    <DialogHeader><DialogTitle>Book a place</DialogTitle><DialogDescription>{scheduleDateLabel(slot.date)} · {timeLabel(slot.start)}–{timeLabel(slot.end)} WIB</DialogDescription></DialogHeader>
    <form className="muc-schedule-form" onSubmit={async (event) => {
      event.preventDefault(); if (!teacher || !module || !lesson.trim()) { setError('Choose a teacher, module and lesson.'); return }
      setBusy(true); setError('')
      try {
        const result = await client.rpc('muc_schedule_book', { slot_id: slot.id, teacher_id: teacher, module_id: module, activity: kind, lesson_text: lesson })
        if (result.error) throw result.error
        toast.success('Your place is booked.'); onSaved(); onClose()
      } catch (error) { setError(scheduleError(error)); onSaved() }
      finally { setBusy(false) }
    }}><fieldset disabled={busy} className="grid gap-4">
      <AcademicPicker id="muc-book-teacher" label="Teacher" value={teacher} options={catalog.teachers.filter((entry) => entry.id !== slot.supervisor_id && !slot.bookings.some((booking) => booking.teacher_id === entry.id))} onChange={setTeacher} />
      <AcademicSelect id="muc-book-kind" label="Activity" value={kind} options={slot.kinds.map((value) => ({ value, label: value }))} onChange={(value) => setKind(value as typeof kind)} />
      <AcademicPicker id="muc-book-module" label="Module" value={module} options={catalog.modules.map((entry) => ({ ...entry, hint: [entry.track, entry.age].filter(Boolean).join(' · ') }))} onChange={setModule} />
      <div className="grid gap-2"><Label htmlFor="muc-book-lesson">Lesson</Label><Input id="muc-book-lesson" placeholder="e.g. L1-L4" required maxLength={120} value={lesson} onChange={(event) => setLesson(event.target.value)} /></div>
    </fieldset>{error && <p role="alert" className="field-error">{error}</p>}<DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy}>{busy ? 'Booking…' : 'Confirm booking'}</Button></DialogFooter></form>
  </DialogContent></Dialog>
}

export function CancellationForm({ client, booking, request, approve, onClose, onSaved }: {
  client: SupabaseClient; booking?: ScheduleBooking; request?: ScheduleRequest; approve?: boolean; onClose: () => void; onSaved: () => void
}) {
  const opener = useRef(document.activeElement as HTMLElement | null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}><DialogContent className="muc-schedule-dialog" onCloseAutoFocus={(event) => {
    const target = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('.muc-schedule-detail [data-slot="dialog-close"], .muc-schedule-tabs button[aria-pressed="true"]')
    if (target) { event.preventDefault(); target.focus() }
  }}>
    <DialogHeader><DialogTitle>{request ? approve ? 'Approve cancellation' : 'Reject cancellation' : 'Request cancellation'}</DialogTitle><DialogDescription>{(request ?? booking)?.teacher} · {(request ?? booking)?.module}</DialogDescription></DialogHeader>
    <form className="muc-schedule-form" onSubmit={async (event) => {
      event.preventDefault(); setBusy(true); setError('')
      try {
        const result = request ? await client.rpc('muc_schedule_resolve_cancel', { booking_id: request.id, expected_revision: request.revision, approve, reason })
          : await client.rpc('muc_schedule_request_cancel', { booking_id: booking!.id, expected_revision: booking!.revision, reason })
        if (result.error) throw result.error
        toast.success(request ? 'Cancellation decision saved.' : 'Cancellation requested. Your place stays reserved until approved.'); onSaved(); onClose()
      } catch (error) { setError(scheduleError(error)) }
      finally { setBusy(false) }
    }}>
      {!request && <p className="muc-schedule-notice">Your place stays reserved until the coordinator approves your cancellation.</p>}
      {request && <p className="muc-schedule-notice">{approve ? 'Approving releases this teacher’s place. The other booking stays unchanged.' : 'Rejecting keeps this teacher’s booking.'}</p>}
      <div className="grid gap-2"><Label htmlFor="muc-cancellation-reason">{request ? 'Decision reason' : 'Cancellation reason'}</Label><Textarea id="muc-cancellation-reason" required minLength={3} maxLength={1000} disabled={busy} value={reason} onChange={(event) => setReason(event.target.value)} /></div>
      {error && <p role="alert" className="field-error">{error}</p>}<DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Back</Button><Button disabled={busy}>{busy ? 'Saving…' : request ? approve ? 'Approve cancellation' : 'Reject cancellation' : 'Send request'}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>
}
