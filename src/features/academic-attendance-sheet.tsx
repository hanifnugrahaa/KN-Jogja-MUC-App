import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AcademicSelect } from '@/features/academic-fields'
import { academicStateLabel, attendanceSchema, readAcademicRows } from '@/lib/academic'
import type { AcademicData, Attendance } from '@/lib/academic'
import { formatDate } from '@/lib/evaluation'

const detailSchema = attendanceSchema.extend({
  session_date: z.iso.date(), term: z.string(), module_name: z.string(), teacher_name: z.string(), kind: z.string(), state: z.string(),
})
type Detail = z.infer<typeof detailSchema>
export function AcademicAttendanceSheet({ client, data, refreshKey, month, loadingSessions }: { client: SupabaseClient; data: AcademicData; refreshKey: Attendance[]; month: string; loadingSessions: boolean }) {
  const [rows, setRows] = useState<Detail[]>([])
  const [error, setError] = useState('')
  const [tab, setTab] = useState('students')
  const [term, setTerm] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Detail[]>()
  const [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void readAcademicRows(client, 'muc_attendance_detail', detailSchema, { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted) { setRows(rows); setError('') } })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load attendance history.') })
      .finally(() => { if (!controller.signal.aborted) setLoaded(true) })
    return () => controller.abort()
  }, [client, refreshKey, revision])
  const groups = new Map<string, { name: string; module: string; term: string; entries: Detail[] }>()
  for (const row of rows.filter((row) => !['Trial', 'Training', 'MUC'].includes(row.kind) && (!term || row.term === term) &&
    (row.student_name + ' ' + row.module_name).toLowerCase().includes(query.toLowerCase()))) {
    const key = row.enrollment_id ?? row.student_id + row.module_name + row.term
    const group = groups.get(key) ?? { name: row.student_name, module: row.module_name, term: row.term, entries: [] }
    group.entries.push(row); groups.set(key, group)
  }
  const terms = [...new Set(rows.map((row) => row.term).filter(Boolean))].sort()
  const trialRows = rows.filter((row) => row.kind === 'Trial' && row.session_date.startsWith(month))
  const trainingRows = data.sessions.filter((session) => ['Training', 'MUC'].includes(session.kind))
  return <div className="grid min-w-0 gap-4">
    <ToggleGroup type="single" value={tab} onValueChange={(value) => { if (value) setTab(value) }} aria-label="Attendance category">
      <ToggleGroupItem value="students">Students</ToggleGroupItem><ToggleGroupItem value="trial">Trial</ToggleGroupItem><ToggleGroupItem value="training">Training & MUC</ToggleGroupItem>
    </ToggleGroup>
    {error && <div className="flex gap-2"><p role="alert" className="field-error">{error}</p><Button variant="outline" size="sm" onClick={() => setRevision(revision + 1)}>Retry</Button></div>}
    {!loaded && !error && <p role="status" className="helper-text">Loading attendance history…</p>}
    {tab === 'students' && <>
      <div className="flex flex-wrap gap-3"><div className="w-48"><AcademicSelect id="attendance-term" label="Term" value={term}
        options={[{ value: '', label: 'All terms' }, ...terms.map((value) => ({ value, label: value }))]} onChange={setTerm} /></div>
        <div className="w-64 self-end"><Input type="search" aria-label="Search student attendance" placeholder="Search student or module" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      </div>
      <p className="academic-scroll-hint">Scroll horizontally to view all 20 lessons.</p>
      <div className="overflow-hidden rounded-lg border bg-white">
        <Table aria-label="Student attendance by term" scrollLabel="Student attendance. Scroll horizontally to view all 20 lessons."><TableHeader><TableRow>
          <TableHead className="sticky left-0 z-10 bg-white">Student / module / term</TableHead>
          {Array.from({ length: 20 }, (_, index) => <TableHead key={index}>Lesson {index + 1}</TableHead>)}
        </TableRow></TableHeader><TableBody>
          {[...groups.entries()].sort(([, a], [, b]) => a.name.localeCompare(b.name)).map(([key, group]) => <TableRow key={key}>
            <TableCell className="sticky left-0 z-10 min-w-40 bg-white"><strong className="block">{group.name}</strong>
              <span className="block text-xs text-muted-foreground">{group.module} · {group.term}</span></TableCell>
            {Array.from({ length: 20 }, (_, index) => {
              const entries = group.entries.filter((entry) => entry.lesson_number === index + 1 && entry.presence !== 'pending')
              const present = entries.find((entry) => entry.presence === 'present')
              return <TableCell key={index} className="p-1">
                {entries.length ? <Button type="button" variant="ghost" className={'h-auto min-h-9 w-full whitespace-normal text-xs ' + (present ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800')}
                  onClick={() => setSelected(entries)} aria-label={group.name + ', lesson ' + (index + 1)}>
                  {present ? formatDate(present.session_date) + ' · ' + present.mode : 'Absent / excused'}
                </Button> : <span className="text-muted-foreground/40">—</span>}
              </TableCell>
            })}
          </TableRow>)}
          {loaded && !error && !groups.size && <TableRow><TableCell colSpan={21} className="text-center text-muted-foreground">No matching attendance records.</TableCell></TableRow>}
        </TableBody></Table>
      </div>
    </>}
    {tab === 'trial' && <div className="overflow-hidden rounded-lg border bg-white">
      <Table aria-label="Trial attendance"><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Student</TableHead><TableHead>Module</TableHead>
        <TableHead>Teacher</TableHead><TableHead>Attendance</TableHead><TableHead>Recorded</TableHead></TableRow></TableHeader>
        <TableBody>{trialRows.map((row) => <TableRow key={row.id}><TableCell>{formatDate(row.session_date)}</TableCell>
          <TableCell>{row.student_name}</TableCell><TableCell>{row.module_name}</TableCell><TableCell>{row.teacher_name}</TableCell>
          <TableCell>{row.presence}</TableCell><TableCell>{row.recorded_at ? new Date(row.recorded_at).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta' }) + ' WIB' : 'Unrecorded'}</TableCell></TableRow>)}
          {loaded && !error && !trialRows.length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No trial attendance recorded for this month.</TableCell></TableRow>}
        </TableBody></Table>
    </div>}
    {tab === 'training' && <div className="overflow-hidden rounded-lg border bg-white">
      <Table aria-label="Training and MUC attendance"><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Teacher receiving credit</TableHead><TableHead>Activity</TableHead>
        <TableHead>Duration</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>
          {trainingRows.map((session) => <TableRow key={session.id}>
            <TableCell>{formatDate(session.session_date)}</TableCell><TableCell>{session.teacher_name}</TableCell><TableCell>{session.kind} · {session.module_name}</TableCell>
            <TableCell>{session.actual_minutes ?? '—'} min</TableCell><TableCell>{session.activity_attended ? 'Attended' : 'Unconfirmed'} · {academicStateLabel(session.state)}</TableCell>
          </TableRow>)}
          {!loadingSessions && !trainingRows.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">No training or MUC sessions for this month.</TableCell></TableRow>}
        </TableBody></Table>
    </div>}
    <Dialog open={!!selected} onOpenChange={(open) => { if (!open) setSelected(undefined) }}><DialogContent className="sm:max-w-xl">
      <DialogHeader><DialogTitle>{selected?.[0]?.student_name}</DialogTitle><DialogDescription>Lesson {selected?.[0]?.lesson_number} · {selected?.[0]?.term}</DialogDescription></DialogHeader>
      <ul className="grid gap-3">{selected?.map((entry) => <li key={entry.id} className="grid gap-1 rounded-md border p-3 text-sm">
        <span>{formatDate(entry.session_date)} · {entry.teacher_name} · {entry.mode}</span><Badge variant="outline">{entry.presence}</Badge>
        <span className="text-xs text-muted-foreground">{entry.recorded_at ? new Date(entry.recorded_at).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta' }) + ' WIB' : 'Unrecorded'}</span>
      </li>)}</ul>
    </DialogContent></Dialog>
  </div>
}
