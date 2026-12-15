import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AcademicSelect } from '@/features/academic-fields'
import { academicError, attendanceSchema, sessionSchema } from '@/lib/academic'
import type { Attendance, Session } from '@/lib/academic'
import { roomLabel, timeLabel } from '@/lib/weekly-schedule'

const recordedTime = (value: string | null) => value ? new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(value)) + ' WIB' : 'Unrecorded'

export function AcademicAttendanceDialog({ client, initial, initialAttendance, coordinator, onClose, onSaved }: {
  client: SupabaseClient; initial: Session; initialAttendance: Attendance[]; coordinator: boolean; onClose: () => void; onSaved: () => void
}) {
  const [session, setSession] = useState(initial)
  const [attendance, setAttendance] = useState(initialAttendance)
  const [notes, setNotes] = useState(initial.notes)
  const [minutes, setMinutes] = useState(String(initial.actual_minutes ?? initial.end_minute - initial.start_minute))
  const [attended, setAttended] = useState(initial.activity_attended)
  const [reason, setReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const activity = session.kind === 'Training' || session.kind === 'MUC'
  const finalized = ['completed', 'cancelled', 'no_show'].includes(session.state)
  const editable = session.state !== 'cancelled' && (!finalized || (coordinator && !!reason.trim()))

  async function reload() {
    const [stored, rows] = await Promise.all([
      client.from('muc_sessions').select('*').eq('id', session.id).single(),
      client.from('muc_attendance').select('*').eq('session_id', session.id).order('student_name'),
    ])
    if (stored.error || rows.error) throw stored.error ?? rows.error
    const refreshed = sessionSchema.parse(stored.data)
    setNotes((value) => value === session.notes ? refreshed.notes : value)
    setSession(refreshed); setAttendance(attendanceSchema.array().parse(rows.data))
    setAttended(refreshed.activity_attended)
  }

  async function record(entries: Attendance[], finish = false, activityPresent = attended) {
    setBusy(true); setError('')
    try {
      const response = await client.rpc('muc_record_attendance', {
        session_id: session.id, expected_revision: session.revision, entries: entries.map(({ id, presence, mode, lesson_number }) => ({ id, presence, mode, lesson_number })),
        finish, activity_attended: activityPresent, actual_minutes: activity ? Number(minutes) : null,
        notes, correction_reason: reason,
      })
      if (response.error) throw response.error
      await reload()
      setAttended(activityPresent)
      onSaved()
      if (finish) { toast.success('Session completed. Activity recap updated.'); onClose() }
    } catch (error) { setError(academicError(error)) }
    finally { setBusy(false) }
  }

  async function cancel() {
    setBusy(true); setError('')
    try {
      const result = await client.rpc('muc_cancel_session', { session_id: session.id, expected_revision: session.revision, reason: cancelReason })
      if (result.error) throw result.error
      onSaved(); toast.success('Cancellation recorded.'); onClose()
    } catch (error) { setError(academicError(error)) }
    finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
    <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-3xl">
      <DialogHeader><DialogTitle>{session.module_name} · {session.kind}</DialogTitle>
        <DialogDescription>{session.session_date} · {timeLabel(session.start_minute)}–{timeLabel(session.end_minute)} WIB
          {session.room ? ' · ' + roomLabel(session.room) : ''} · {session.teacher_name}</DialogDescription></DialogHeader>
      <div className="grid gap-4">
        <p className="text-xs text-muted-foreground">Attendance is saved when you select a status. Complete the session after teaching to finalize the recap.</p>
        {finalized && session.state !== 'cancelled' && coordinator && <div className="grid gap-1.5"><Label htmlFor="attendance-correction">Correction reason</Label>
          <Input id="attendance-correction" value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)}
            placeholder="Required to correct a finalized session" /></div>}
        <fieldset disabled={busy || !editable} className="grid gap-4">
          {activity ? <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5"><Label htmlFor="activity-duration">Actual duration (minutes)</Label>
              <Input id="activity-duration" type="number" min={1} max={600} step={1} value={minutes} onChange={(event) => setMinutes(event.target.value)} /></div>
            <Button type="button" variant={attended ? 'secondary' : 'outline'} onClick={() => void record([], false, true)}>
              {attended ? 'Attendance confirmed' : 'Confirm activity attendance'}
            </Button>
          </div> : <div className="overflow-hidden rounded-lg border">
            <Table aria-label="Session attendance"><TableHeader><TableRow>
              <TableHead>Student</TableHead><TableHead>Lesson</TableHead><TableHead>Attendance</TableHead><TableHead>Recorded</TableHead>
            </TableRow></TableHeader><TableBody>
              {attendance.map((row) => <TableRow key={row.id}>
                <TableCell className="min-w-32 whitespace-normal">{row.student_name}</TableCell>
                <TableCell>{session.kind === 'Trial' ? '—' : <AcademicSelect id={'lesson-' + row.id} label="Lesson" value={row.lesson_number?.toString() ?? ''}
                  options={[{ value: '', label: 'Select' }, ...Array.from({ length: 20 }, (_, index) => ({ value: String(index + 1), label: String(index + 1) }))]}
                  onChange={(value) => void record([{ ...row, lesson_number: value ? Number(value) : null }])} />}</TableCell>
                <TableCell>
                  {['Regular', 'MU', 'CU'].includes(session.kind) ? <ToggleGroup type="single" value={row.presence === 'present' ? row.mode : ''}
                    aria-label={'Attendance for ' + row.student_name} disabled={busy} onValueChange={(value) => {
                      if (value === 'Regular' || value === 'MU' || value === 'CU') void record([{ ...row, mode: value, presence: 'present' }])
                    }}>
                    <ToggleGroupItem value="Regular">Regular</ToggleGroupItem><ToggleGroupItem value="MU">MU</ToggleGroupItem><ToggleGroupItem value="CU">CU</ToggleGroupItem>
                  </ToggleGroup> : <Button type="button" variant={row.presence === 'present' ? 'secondary' : 'outline'} onClick={() => void record([{ ...row, presence: 'present' }])}>Mark present</Button>}
                  <AcademicSelect id={'presence-' + row.id} label={'Status for ' + row.student_name} value={row.presence}
                    options={['pending', 'present', 'absent', 'excused'].map((value) => ({ value, label: { pending: 'Unrecorded', present: 'Present', absent: 'Absent', excused: 'Excused' }[value] ?? value }))}
                    onChange={(value) => {
                      const presence = attendanceSchema.shape.presence.safeParse(value)
                      if (presence.success) void record([{ ...row, presence: presence.data }])
                    }} />
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{recordedTime(row.recorded_at)}</TableCell>
              </TableRow>)}
              {!attendance.length && <TableRow><TableCell colSpan={4} className="whitespace-normal text-muted-foreground">Add students through Reschedule before recording attendance.</TableCell></TableRow>}
            </TableBody></Table>
          </div>}
          <div className="grid gap-1.5"><Label htmlFor="attendance-notes">Teacher notes</Label>
            <Textarea id="attendance-notes" value={notes} maxLength={5000} onChange={(event) => setNotes(event.target.value)} /></div>
        </fieldset>
        {session.state === 'cancelled' && <div className="grid gap-2 rounded-lg border p-3">
          <p className="text-sm">Cancellation · {session.cancellation_reason}</p>
          {['MU', 'CU', 'Trial'].includes(session.kind) && <>
            <p className="text-sm">Compensation · {session.compensation_state}{session.compensation_rupiah !== null ? ' · Rp ' + session.compensation_rupiah.toLocaleString('id-ID') : ''}</p>
            {coordinator && <div className="flex flex-wrap gap-2">
              <Input aria-label="Compensation amount in rupiah" type="number" min={0} step={1} value={amount} placeholder="Amount in rupiah" className="w-44" onChange={(event) => setAmount(event.target.value)} />
              {(['approved', 'declined'] as const).map((decision) => <Button key={decision} variant="outline" disabled={busy || (decision === 'approved' && !amount)}
                onClick={async () => {
                  setBusy(true); setError('')
                  try {
                    const result = await client.rpc('muc_set_compensation', { session_id: session.id, expected_revision: session.revision, decision, amount: amount ? Number(amount) : null })
                    if (result.error) throw result.error
                    await reload(); onSaved()
                  } catch (error) { setError(academicError(error)) }
                  finally { setBusy(false) }
                }}>{decision === 'approved' ? 'Approve amount' : 'Decline compensation'}</Button>)}
            </div>}
          </>}
        </div>}
        {error && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="field-error">{error}</p>
          <Button variant="outline" size="sm" disabled={busy} onClick={async () => {
            setBusy(true)
            try { await reload(); setError('') } catch { setError('Could not reload this session.') }
            finally { setBusy(false) }
          }}>Reload session</Button></div>}
        {cancelling && <div className="grid gap-2 rounded-lg border border-destructive/30 p-3">
          <Label htmlFor="cancel-session-reason">Cancellation reason</Label>
          <Textarea id="cancel-session-reason" value={cancelReason} maxLength={1000} onChange={(event) => setCancelReason(event.target.value)} />
          <Button variant="destructive" disabled={busy || !cancelReason.trim()} onClick={() => void cancel()}>Confirm cancellation</Button>
        </div>}
      </div>
      <DialogFooter className="flex-wrap">
        {(!finalized || (coordinator && session.state === 'no_show')) && <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" disabled={busy}
          onClick={() => setCancelling(!cancelling)}>{finalized ? 'Record cancellation' : 'Cancel session'}</Button>}
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Close</Button>
        {editable && <><Button type="button" variant="outline" disabled={busy} onClick={() => void record([])}>Save notes</Button>
          <Button type="button" disabled={busy} onClick={() => void record([], true)}>{busy ? 'Saving…' : 'Complete session'}</Button></>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
