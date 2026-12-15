import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AcademicSelect } from '@/features/academic-fields'
import { timeOptions } from '@/lib/weekly-schedule'

const readinessSchema = z.array(z.object({ id: z.uuid(), name: z.string(), status: z.enum(['Ready', 'Busy', 'Unavailable', 'Not confirmed']) }))
export type TeacherReadinessRow = z.infer<typeof readinessSchema>[number]

export function TeacherReadiness({ client, date, revision, onSelect }: {
  client: SupabaseClient; date: string; revision: unknown; onSelect?: (teacher: TeacherReadinessRow | null) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [start, setStart] = useState('540')
  const [end, setEnd] = useState('600')
  const [status, setStatus] = useState('')
  const [rows, setRows] = useState<TeacherReadinessRow[]>([])
  const [error, setError] = useState('')
  const selection = useRef<string | null>(null)
  const select = useRef(onSelect)
  useEffect(() => { select.current = onSelect }, [onSelect])
  useEffect(() => {
    if (selection.current) { selection.current = null; select.current?.(null) }
  }, [date])
  useEffect(() => {
    if (!expanded) return
    const controller = new AbortController()
    if (Number(end) <= Number(start)) return
    void client.rpc('muc_teacher_readiness', { target_date: date, starts: Number(start), ends: Number(end) }).abortSignal(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        const parsed = readinessSchema.safeParse(result.data)
        if (result.error || !parsed.success) {
          setError('Could not check teacher availability.')
          if (selection.current) { selection.current = null; select.current?.(null) }
          return
        }
        setRows(parsed.data); setError('')
        if (selection.current) select.current?.(parsed.data.find((teacher) => teacher.id === selection.current) ?? null)
      })
    return () => controller.abort()
  }, [client, date, start, end, revision, expanded])
  return <details className="rounded-lg border bg-white p-3" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-medium">Teacher availability</summary>
    <p className="mt-2 text-xs text-muted-foreground">Availability for {date} · includes existing weekly and dated assignments.</p>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      <AcademicSelect id="ready-from" label="From (WIB)" value={start} options={timeOptions.slice(0, -1)} onChange={(value) => { setStart(value); selection.current = null; onSelect?.(null) }} />
      <AcademicSelect id="ready-through" label="Until (WIB)" value={end} options={timeOptions.slice(1)} onChange={(value) => { setEnd(value); selection.current = null; onSelect?.(null) }} />
      <AcademicSelect id="ready-status" label="Show teachers" value={status}
        options={[{ value: '', label: 'All statuses' }, ...['Ready', 'Busy', 'Unavailable', 'Not confirmed'].map((value) => ({ value, label: value }))]} onChange={setStatus} />
    </div>
    {Number(end) <= Number(start) ? <p role="alert" className="mt-3 text-sm text-destructive">Choose an end time after the start.</p> :
      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Teacher readiness">
        {rows.filter((teacher) => !status || teacher.status === status).map((teacher) => <li key={teacher.id}>
          <Button type="button" variant="outline" className="h-auto gap-2 whitespace-normal py-2" disabled={!onSelect}
            onClick={() => { selection.current = teacher.id; onSelect?.(teacher) }}>
            {teacher.name}<Badge variant={teacher.status === 'Ready' ? 'secondary' : 'outline'}>{teacher.status}</Badge>
          </Button>
        </li>)}
      </ul>}
    {error && <p role="alert" className="mt-2 field-error">{error}</p>}
    {onSelect && <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => { selection.current = null; onSelect(null) }}>Clear teacher highlight</Button>}
  </details>
}
