import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { Plus, RefreshCw, LogOut, KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AcademicDirectory } from '@/features/academic-directory'
import { AcademicSessionForm } from '@/features/academic-session-form'
import { AcademicAttendanceDialog } from '@/features/academic-attendance-dialog'
import { AcademicAvailability } from '@/features/academic-availability'
import { AcademicParttime } from '@/features/academic-parttime'
import { AcademicAttendanceSheet } from '@/features/academic-attendance-sheet'
import { AcademicPicker, AcademicSelect } from '@/features/academic-fields'
import { TeacherReadiness } from '@/features/teacher-readiness'
import { academicError, academicLabels, academicViews, jakartaDate, readiness, sessionLabel } from '@/lib/academic'
import type { AcademicView, Session } from '@/lib/academic'
import { useAcademicData } from '@/lib/use-academic-data'
import { brand } from '@/lib/brand'
import { jakartaTime, roomLabel, rooms, timeLabel } from '@/lib/weekly-schedule'
import './weekly-schedule.css'
import './academic.css'

export default function AcademicWorkspace({ client, view, coordinator, teacherId }: {
  client: SupabaseClient; view: AcademicView; coordinator: boolean; teacherId: string | null
}) {
  const [date, setDate] = useState(jakartaDate)
  const [month, setMonth] = useState(() => jakartaDate().slice(0, 7))
  const [clock, setClock] = useState(() => ({ today: jakartaDate(), ...jakartaTime(new Date()) }))
  const [teacher, setTeacher] = useState('')
  const [room, setRoom] = useState<string>('pink')
  const { data, loading, error, refresh, connected } = useAcademicData(client, view === 'daily' ? date.slice(0, 7) : month)
  const [create, setCreate] = useState(false)
  const [editing, setEditing] = useState<Session>()
  const [attendance, setAttendance] = useState<Session>()
  const [generating, setGenerating] = useState(false)
  const [prepareError, setPrepareError] = useState('')
  useEffect(() => {
    const update = () => setClock({ today: jakartaDate(), ...jakartaTime(new Date()) })
    const timer = window.setInterval(update, 60_000)
    document.addEventListener('visibilitychange', update)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', update) }
  }, [])
  useEffect(() => {
    if (view !== 'daily') return
    let active = true
    void client.rpc('muc_materialize_day', { target_date: date }).then((result) => {
      if (!active) return
      if (result.error) setPrepareError(academicError(result.error))
      else { setPrepareError(''); refresh() }
    })
    return () => { active = false }
  }, [client, date, view, refresh])
  const daySessions = data.sessions.filter((session) => session.session_date === date)
  const selectedSessions = daySessions.filter((session) => !teacher || session.teacher_id === teacher)
  async function generate() {
    setGenerating(true)
    try {
      const result = await client.rpc('muc_materialize_day', { target_date: date })
      if (result.error) throw result.error
      setPrepareError(''); refresh(); toast.success(result.data ? 'Sessions created for ' + date + '.' : 'The day is already up to date.')
    } catch (error) { setPrepareError(academicError(error)) }
    finally { setGenerating(false) }
  }

  return <section className="academic-workspace" aria-label={academicLabels[view]}>
    <div className="academic-toolbar">
      {view === 'daily' ? <div className="grid gap-1.5"><Label htmlFor="academic-date">Date</Label>
        <Input id="academic-date" type="date" value={date} onChange={(event) => { if (event.target.value) setDate(event.target.value) }} /></div> :
        view !== 'directory' && <div className="grid gap-1.5"><Label htmlFor="academic-month">{view === 'attendance' ? 'Activity month' : 'Month'}</Label><Input id="academic-month" type="month" value={month}
          onChange={(event) => { if (event.target.value) setMonth(event.target.value) }} /></div>}
      {coordinator && (view === 'daily' || view === 'parttime') && <AcademicPicker id="academic-teacher-filter" label="Teacher" value={teacher}
        options={[{ id: '', name: 'All teachers' }, ...data.teachers]} onChange={setTeacher} />}
      <div className="flex items-center gap-2 self-end">
        <span className="text-xs text-muted-foreground" role="status">{connected ? 'Live updates connected' : 'Live updates reconnecting'}</span>
        <Button variant="outline" size="icon" aria-label="Refresh academic data" onClick={refresh}><RefreshCw /></Button>
      </div>
    </div>
    {error && <p role="alert" className="field-error">{error}</p>}
    {loading && <p role="status" className="helper-text">Loading academic data…</p>}
    {!loading && view === 'daily' && <>
      {teacherId && date === clock.today && clock.minute >= 540 && clock.minute < 1140 &&
        <p className="text-sm">Your availability now · <strong>{readiness(teacherId, date, clock.minute, Math.min(1140, clock.minute + 1), data)}</strong></p>}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={generating} onClick={() => void generate()}>{generating ? 'Preparing…' : 'Prepare day from WeeklySchedule'}</Button>
          {coordinator && <Button onClick={() => setCreate(true)}><Plus /> New session</Button>}
        </div>
        <div className="schedule-room-picker"><AcademicSelect id="daily-room" label="Visible room" value={room}
          options={rooms.map((room) => ({ value: room, label: roomLabel(room) }))} onChange={setRoom} /></div>
      </div>
      {prepareError && <p role="alert" className="field-error">{prepareError}</p>}
      {coordinator && <TeacherReadiness client={client} date={date} revision={data.sessions} onSelect={(entry) => setTeacher(entry?.id ?? '')} />}
      <div className="schedule-scroll" tabIndex={0} aria-label={'Daily room schedule for ' + date}>
        <div className="schedule-head schedule-columns">
          <span className="schedule-zone">WIB</span>
          {rooms.map((value) => {
            const active = daySessions.find((session) => session.room === value && !['cancelled', 'no_show'].includes(session.state) &&
              session.start_minute <= clock.minute && clock.minute < session.end_minute)
            return <span key={value} className="schedule-room-heading" data-color={value} data-visible={value === room}>
              <span>{roomLabel(value)}{date === clock.today && <small className="block font-normal">{active ? active.state === 'in_progress' ? 'In progress' : active.state === 'completed' ? 'Session completed' : 'Booked now' : 'No booking now'}</small>}</span>
            </span>
          })}
        </div>
        <div className="schedule-surface schedule-columns">
          <div className="schedule-times" aria-hidden="true">{Array.from({ length: 41 }, (_, index) => {
            const minute = 540 + index * 15
            return <span key={minute} className={minute % 60 === 0 ? 'schedule-hour' : undefined} style={{ top: (minute - 540) / 6 + '%' }}>{timeLabel(minute)}</span>
          })}</div>
          {rooms.map((value) => <div key={value} className="schedule-room" data-color={value} data-visible={value === room}>
            {selectedSessions.filter((session) => session.room === value && !['cancelled', 'no_show'].includes(session.state)).map((session) => {
              const present = data.attendance.filter((entry) => entry.session_id === session.id && entry.presence === 'present')
              return <button type="button" key={session.id} className="schedule-block" aria-label={session.module_name + ', ' + session.teacher_name + ', ' + sessionLabel(session, clock.today, clock.minute)}
                style={{ top: (session.start_minute - 540) / 6 + '%', bottom: (1140 - session.end_minute) / 6 + '%' }}
                onClick={() => setAttendance(session)}>
                <strong>{session.module_name}</strong><span>{timeLabel(session.start_minute)}–{timeLabel(session.end_minute)} · {session.kind}</span>
                <span className="schedule-class-teacher">{session.teacher_name}</span><span className="schedule-class-meta">{sessionLabel(session, clock.today, clock.minute)}</span>
                <span className="schedule-class-teacher">{present.length} present{present.length ? ' · ' + present.map((entry) => entry.student_name).join(', ') : ''}</span>
              </button>
            })}
          </div>)}
          {date === clock.today && clock.minute >= 540 && clock.minute < 1140 && <div className="schedule-now" style={{ top: (clock.minute - 540) / 6 + '%' }}>
            <time>{timeLabel(clock.minute)} WIB</time>
          </div>}
        </div>
      </div>
      <div className="grid gap-2" aria-label="Daily sessions">
        {selectedSessions.map((session) => <article key={session.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-white p-3">
          <div><strong className="text-sm">{session.module_name} · {session.kind}</strong>
            <p className="text-xs text-muted-foreground">{timeLabel(session.start_minute)}–{timeLabel(session.end_minute)} · {session.teacher_name} · {session.track ?? 'Activity'}</p>
            <span className="text-xs">{sessionLabel(session, clock.today, clock.minute)}</span></div>
          <div className="flex gap-2">
            {coordinator && session.state === 'scheduled' && <Button variant="outline" size="sm" onClick={() => setEditing(session)}>Reschedule</Button>}
            <Button variant="outline" size="sm" onClick={() => setAttendance(session)}>Attendance</Button>
          </div>
        </article>)}
        {!selectedSessions.length && <p className="text-sm text-muted-foreground">No sessions prepared for this date. Prepare the day from WeeklySchedule or create a dated session.</p>}
      </div>
    </>}
    {!loading && view === 'directory' && coordinator && <AcademicDirectory client={client} data={data} refresh={refresh} />}
    {!loading && view === 'availability' && <AcademicAvailability client={client} data={data} coordinator={coordinator} teacherId={teacherId} refresh={refresh} />}
    {!loading && view === 'parttime' && <>
      {data.teachers.some((entry) => entry.employment_type === 'unspecified') && <p role="status" className="text-sm text-amber-800">Classify teachers as part-time or full-time in Academic Directory to include them in this recap.</p>}
      <AcademicParttime month={month} activities={data.activities.filter((entry) => entry.employment_type === 'part_time' && (!teacher || entry.teacher_id === teacher))} />
    </>}
    {view === 'attendance' && <AcademicAttendanceSheet client={client} data={data} month={month} refreshKey={data.attendance} />}
    {(create || editing) && <AcademicSessionForm client={client} data={data} date={date} original={editing}
      onClose={() => { setCreate(false); setEditing(undefined) }} onSaved={refresh} />}
    {attendance && <AcademicAttendanceDialog client={client} initial={attendance} initialAttendance={data.attendance.filter((row) => row.session_id === attendance.id)}
      coordinator={coordinator} onClose={() => setAttendance(undefined)} onSaved={refresh} />}
  </section>
}

export function TeacherWorkspace({ client, teacherId, signOut }: { client: SupabaseClient; teacherId: string; signOut: () => Promise<void> }) {
  const [view, setView] = useState<AcademicView>('daily')
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <div className="academic-teacher-shell">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white px-4 py-3 sm:px-7">
      <img src={brand.logo} width={95} height={43} alt="Koding Next" />
      <div className="flex gap-2"><Button variant="ghost" size="sm" onClick={() => setPasswordOpen(true)}><KeyRound /> Set password</Button>
        <Button variant="ghost" size="sm" onClick={() => void signOut()}><LogOut /> Sign out</Button></div>
    </header>
    <main className="mx-auto grid w-full max-w-7xl gap-5 p-4 sm:p-7">
      <nav className="flex flex-wrap gap-2" aria-label="Teacher workspace">
        {academicViews.filter((page) => page !== 'directory').map((page) => <Button key={page} variant={view === page ? 'secondary' : 'ghost'}
          aria-current={view === page ? 'page' : undefined} onClick={() => setView(page)}>{academicLabels[page]}</Button>)}
      </nav>
      <h1 className="text-2xl font-bold">{academicLabels[view]}</h1>
      <AcademicWorkspace client={client} view={view} coordinator={false} teacherId={teacherId} />
    </main>
    <Dialog open={passwordOpen} onOpenChange={(open) => { if (!busy) setPasswordOpen(open) }}><DialogContent>
      <DialogHeader><DialogTitle>Set password</DialogTitle><DialogDescription>Use at least 8 characters.</DialogDescription></DialogHeader>
      <form className="grid gap-3" onSubmit={async (event) => {
        event.preventDefault(); setBusy(true); setError('')
        const result = await client.auth.updateUser({ password })
        setBusy(false)
        if (result.error) { setError('Could not set the password. Try again.'); return }
        setPassword(''); setPasswordOpen(false); toast.success('Password saved.')
      }}>
        <Label htmlFor="teacher-new-password">New password</Label><Input id="teacher-new-password" type="password" autoComplete="new-password" required minLength={8}
          value={password} onChange={(event) => setPassword(event.target.value)} />
        {error && <p role="alert" className="field-error">{error}</p>}
        <DialogFooter><Button disabled={busy}>{busy ? 'Saving…' : 'Save password'}</Button></DialogFooter>
      </form>
    </DialogContent></Dialog>
  </div>
}
