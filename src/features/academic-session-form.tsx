import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { AcademicPicker, AcademicSelect } from '@/features/academic-fields'
import { academicError, activityKinds } from '@/lib/academic'
import type { AcademicData, Session } from '@/lib/academic'
import { roomLabel, rooms, timeOptions } from '@/lib/weekly-schedule'

export function AcademicSessionForm({ client, data, date, original, onClose, onSaved }: {
  client: SupabaseClient; data: AcademicData; date: string; original?: Session; onClose: () => void; onSaved: () => void
}) {
  const [draft, setDraft] = useState(() => ({
    session_date: original?.session_date ?? date, teacher_id: original?.teacher_id ?? '',
    facilitator_id: original?.facilitator_id ?? '', module_id: original?.module_id ?? '', term: original?.term ?? '',
    room: String(original?.room ?? 'pink'), start_minute: original?.start_minute ?? 540, end_minute: original?.end_minute ?? 600,
    kind: original?.kind ?? 'Regular', lesson_number: original?.lesson_number?.toString() ?? '', notes: original?.notes ?? '',
    students: data.attendance.filter((row) => row.session_id === original?.id).map((row) => ({ student_id: row.student_id, enrollment_id: row.enrollment_id ?? '' })),
  }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const activity = draft.kind === 'Training' || draft.kind === 'MUC'
  function change<K extends keyof typeof draft>(field: K, value: typeof draft[K]) { setDraft((previous) => ({ ...previous, [field]: value })); setError('') }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
    <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-xl"><DialogHeader>
      <DialogTitle>{original ? 'Reschedule session' : 'New session'}</DialogTitle>
      <DialogDescription>This session applies to the selected date.</DialogDescription>
    </DialogHeader>
      <form className="grid gap-4" onSubmit={async (event) => {
        event.preventDefault()
        if (draft.end_minute <= draft.start_minute) { setError('End time must be after start time.'); return }
        setBusy(true)
        try {
          const response = await client.rpc('muc_save_session', {
            details: { ...draft, students: activity ? [] : draft.students, lesson_number: draft.lesson_number || null },
            session_id: original?.id ?? null, expected_revision: original?.revision ?? null,
          })
          if (response.error) throw response.error
          toast.success('Session saved.'); onSaved(); onClose()
        } catch (error) { setError(academicError(error)) }
        finally { setBusy(false) }
      }}>
        <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3">
          <div className="grid gap-1.5"><Label htmlFor="session-date">Date</Label><Input id="session-date" type="date" required value={draft.session_date} onChange={(event) => change('session_date', event.target.value)} /></div>
          <AcademicSelect id="session-kind" label="Activity" value={draft.kind} options={activityKinds.map((value) => ({ value, label: value }))}
            onChange={(value) => { const kind = activityKinds.find((kind) => kind === value); if (kind) change('kind', kind) }} />
          <AcademicSelect id="session-start" label="Start (WIB)" value={String(draft.start_minute)} options={timeOptions.slice(0, -1)} onChange={(value) => change('start_minute', Number(value))} />
          <AcademicSelect id="session-end" label="End (WIB)" value={String(draft.end_minute)} options={timeOptions.slice(1)} onChange={(value) => change('end_minute', Number(value))} />
          <div className="col-span-2 flex items-center gap-2" role="group" aria-label="Session duration">
            {[45, 60, 90].map((duration) => <Button type="button" key={duration} variant="outline" size="sm" disabled={draft.start_minute + duration > 1140}
              onClick={() => change('end_minute', draft.start_minute + duration)}>{duration} min</Button>)}
          </div>
          <div className="col-span-2"><AcademicPicker id="session-teacher" label={activity ? 'Teacher receiving training / MUC credit' : 'Teaching teacher'} value={draft.teacher_id}
            options={data.teachers.filter((teacher) => teacher.active || teacher.id === draft.teacher_id)} onChange={(value) => change('teacher_id', value)} /></div>
          {activity && <div className="col-span-2"><AcademicPicker id="session-facilitator" label="Trainer / evaluator" value={draft.facilitator_id}
            options={[{ id: '', name: 'Unassigned' }, ...data.teachers.filter((teacher) => teacher.active)]} onChange={(value) => change('facilitator_id', value)} /></div>}
          <div className="col-span-2"><AcademicPicker id="session-module" label={activity ? 'Module / topic' : 'Module'} value={draft.module_id}
            options={data.modules.filter((module) => module.active || module.id === draft.module_id).map((module) => ({ ...module, hint: module.track ?? 'Needs JK/LK category' }))}
            onChange={(value) => setDraft({ ...draft, module_id: value, students: draft.students.map((student) => ({ ...student, enrollment_id: '' })) })} /></div>
          <AcademicSelect id="session-room" label="Room" value={draft.room}
            options={[...(activity ? [{ value: '', label: 'No room' }] : []), ...rooms.map((value) => ({ value, label: roomLabel(value) }))]}
            onChange={(value) => change('room', value)} />
          <div className="grid gap-1.5"><Label htmlFor="session-term">Term</Label><Input id="session-term" value={draft.term} maxLength={80}
            required={!activity && draft.kind !== 'Trial'} onChange={(event) => setDraft({ ...draft, term: event.target.value, students: draft.students.map((student) => ({ ...student, enrollment_id: '' })) })} /></div>
          {!activity && draft.kind !== 'Trial' && <AcademicSelect id="session-lesson" label="Lesson" value={draft.lesson_number}
            options={[{ value: '', label: 'Choose at attendance' }, ...Array.from({ length: 20 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))]}
            onChange={(value) => change('lesson_number', value)} />}
          {!activity && <div className="col-span-2 grid gap-3">
            <AcademicPicker id="session-student" label="Add student" value=""
              options={data.students.filter((student) => student.active && !draft.students.some((row) => row.student_id === student.id))}
              onChange={(value) => change('students', [...draft.students, { student_id: value, enrollment_id: '' }])} />
            {draft.students.map((student) => <div key={student.student_id} className="grid gap-2 rounded-lg border p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm">{data.students.find((entry) => entry.id === student.student_id)?.name}</span>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove student" onClick={() => change('students', draft.students.filter((row) => row !== student))}><Trash2 /></Button>
              </div>
              {draft.kind !== 'Trial' && <AcademicSelect id={'enrollment-' + student.student_id} label="Regular class enrollment" value={student.enrollment_id}
                options={[{ value: '', label: 'Match student, module and term' }, ...data.enrollments.filter((entry) =>
                  entry.student_id === student.student_id && entry.module_id === draft.module_id && entry.term === draft.term && entry.active)
                  .map((entry) => ({ value: entry.id, label: entry.term + ' · ' + entry.id.slice(0, 8) }))]}
                onChange={(value) => change('students', draft.students.map((row) => row === student ? { ...row, enrollment_id: value } : row))} />}
            </div>)}
          </div>}
          <div className="col-span-2 grid gap-1.5"><Label htmlFor="session-notes">Notes</Label><Textarea id="session-notes" value={draft.notes} maxLength={5000}
            onChange={(event) => change('notes', event.target.value)} /></div>
        </fieldset>
        {error && <p role="alert" className="field-error">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy}>{busy ? 'Saving…' : 'Save session'}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
