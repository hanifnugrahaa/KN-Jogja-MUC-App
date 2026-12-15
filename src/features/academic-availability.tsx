import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { toast } from 'sonner'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AcademicPicker, AcademicSelect } from '@/features/academic-fields'
import { academicError, jakartaDate } from '@/lib/academic'
import type { AcademicData } from '@/lib/academic'
import { days, timeLabel, timeOptions } from '@/lib/weekly-schedule'
import { formatDate } from '@/lib/evaluation'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'

export function AcademicAvailability({ client, data, coordinator, teacherId, refresh }: {
  client: SupabaseClient; data: AcademicData; coordinator: boolean; teacherId: string | null; refresh: () => void
}) {
  const [teacher, setTeacher] = useState(teacherId ?? '')
  const [first, setFirst] = useState(jakartaDate)
  const [last, setLast] = useState(jakartaDate)
  const [weekdays, setWeekdays] = useState([1, 2, 3, 4, 5, 6, 7])
  const [start, setStart] = useState('540')
  const [end, setEnd] = useState('1140')
  const [confirmed, setConfirmed] = useState('yes')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState<AcademicData['availability'][number]>()
  const rows = data.availability.filter((entry) => !teacher || entry.teacher_id === teacher).sort((a, b) => a.available_date.localeCompare(b.available_date) || a.start_minute - b.start_minute)
  return <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
    <Card><CardHeader><CardTitle>Confirm availability</CardTitle></CardHeader><CardContent>
      <form className="grid gap-4" onSubmit={async (event) => {
        event.preventDefault(); setBusy(true); setError('')
        try {
          const response = await client.rpc('muc_save_availability', {
            teacher: coordinator ? teacher : teacherId, first_date: first, last_date: last,
            weekdays, starts: Number(start), ends: Number(end), confirmed: confirmed === 'yes',
          })
          if (response.error) throw response.error
          toast.success('Availability saved.'); refresh()
        } catch (error) { setError(academicError(error)) }
        finally { setBusy(false) }
      }}>
        <fieldset disabled={busy} className="grid grid-cols-2 gap-3">
          {coordinator && <div className="col-span-2"><AcademicPicker id="availability-teacher" label="Teacher" value={teacher}
            options={data.teachers.filter((teacher) => teacher.active)} onChange={setTeacher} /></div>}
          <div className="grid gap-1.5"><Label htmlFor="available-from">From</Label><Input type="date" id="available-from" value={first} min={jakartaDate()} required onChange={(event) => { setFirst(event.target.value); if (last < event.target.value) setLast(event.target.value) }} /></div>
          <div className="grid gap-1.5"><Label htmlFor="available-to">Through</Label><Input type="date" id="available-to" value={last} min={first} required onChange={(event) => setLast(event.target.value)} /></div>
          <div className="col-span-2 flex flex-wrap gap-1" role="group" aria-label="Availability weekdays">
            {days.map((day, index) => <Button type="button" key={day} size="sm" variant={weekdays.includes(index + 1) ? 'secondary' : 'outline'} aria-pressed={weekdays.includes(index + 1)}
              onClick={() => setWeekdays(weekdays.includes(index + 1) ? weekdays.filter((value) => value !== index + 1) : [...weekdays, index + 1])}>{day.slice(0, 3)}</Button>)}
          </div>
          <AcademicSelect id="available-start" label="Start (WIB)" value={start} options={timeOptions.slice(0, -1)} onChange={(value) => { setStart(value); if (Number(end) <= Number(value)) setEnd(String(Number(value) + 15)) }} />
          <AcademicSelect id="available-end" label="End (WIB)" value={end} options={timeOptions.filter((option) => Number(option.value) > Number(start))} onChange={setEnd} />
          <div className="col-span-2"><AcademicSelect id="available-confirmed" label="Availability" value={confirmed} options={[
            { value: 'yes', label: 'Confirmed available' }, { value: 'no', label: 'Unavailable' },
          ]} onChange={setConfirmed} /></div>
        </fieldset>
        {error && <p role="alert" className="field-error">{error}</p>}
        <Button disabled={busy || !weekdays.length || (coordinator && !teacher)}>{busy ? 'Saving…' : 'Save availability'}</Button>
      </form>
    </CardContent></Card>
    <div className="overflow-hidden rounded-lg border bg-white">
      <Table aria-label="Confirmed availability"><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Teacher</TableHead><TableHead>Time (WIB)</TableHead><TableHead>Status</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
        <TableBody>{rows.map((row) => <TableRow key={row.id}>
          <TableCell>{formatDate(row.available_date)}</TableCell><TableCell>{data.teachers.find((teacher) => teacher.id === row.teacher_id)?.name}</TableCell>
          <TableCell>{timeLabel(row.start_minute)}–{timeLabel(row.end_minute)}</TableCell><TableCell>{row.confirmed ? 'Confirmed' : 'Unavailable'}</TableCell>
          <TableCell><Button variant="ghost" size="icon-sm" aria-label={'Remove availability ' + row.available_date} disabled={busy}
            onClick={() => setRemoving(row)}><Trash2 /></Button></TableCell>
        </TableRow>)}
          {!rows.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">No availability submitted for the displayed month.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open && !busy) setRemoving(undefined) }}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>Remove availability?</AlertDialogTitle><AlertDialogDescription>{removing && `${data.teachers.find((teacher) => teacher.id === removing.teacher_id)?.name ?? 'Teacher'} · ${formatDate(removing.available_date)} · ${timeLabel(removing.start_minute)}–${timeLabel(removing.end_minute)} WIB. This removes the availability confirmation.`}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel disabled={busy}>Keep availability</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={busy} onClick={async (event) => {
        event.preventDefault(); if (!removing) return; setBusy(true)
        try {
          const response = await client.rpc('muc_delete_availability', { availability_id: removing.id })
          if (response.error) throw response.error
          setRemoving(undefined); refresh(); toast.success('Availability removed.')
        } catch (error) { toast.error(academicError(error)) }
        finally { setBusy(false) }
      }}>{busy ? 'Removing…' : 'Remove availability'}</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
  </div>
}
