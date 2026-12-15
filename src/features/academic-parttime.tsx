import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { Activity } from '@/lib/academic'
import { academicStateLabel, monthRange } from '@/lib/academic'
import { formatDate } from '@/lib/evaluation'

type RecapRow = { teacher: string; teacherId: string; category: string; unit: string; entries: { activity: Activity; amount: number }[] }
export function AcademicParttime({ activities, month }: { activities: Activity[]; month: string }) {
  const [selected, setSelected] = useState<{ row: RecapRow; date: string }>()
  const groups = new Map<string, RecapRow>()
  for (const activity of activities) {
    const category = activity.cancellation ? 'Cancellation · ' + activity.kind :
      activity.needs_review ? 'Needs review · ' + activity.kind : activity.category
    const unit = activity.cancellation || activity.needs_review ? 'sessions' : activity.category === 'Training & MUC' ? 'hours' : 'classes'
    const amount = activity.cancellation || activity.needs_review ? 1 : activity.minutes ? activity.minutes / 60 : activity.classes
    if (!amount) continue
    const key = activity.teacher_id + category
    const row = groups.get(key) ?? { teacher: activity.teacher_name, teacherId: activity.teacher_id, category, unit, entries: [] }
    row.entries.push({ activity, amount }); groups.set(key, row)
  }
  const countDays = Number(monthRange(month).to.slice(-2))
  const days = Array.from({ length: countDays }, (_, index) => month + '-' + String(index + 1).padStart(2, '0'))
  const amountText = (value: number) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(value)
  const approved = activities.filter((row) => row.cancellation && row.compensation_state === 'approved').reduce((total, row) => total + (row.compensation_rupiah ?? 0), 0)
  return <div className="grid gap-3">
    <p className="academic-scroll-hint">Scroll horizontally to view all dates.</p>
    <div className="overflow-hidden rounded-lg border bg-white">
      <Table aria-label="Monthly part-time recap" className="academic-recap" scrollLabel="Monthly part-time recap. Scroll horizontally to view all dates.">
        <TableHeader><TableRow><TableHead className="sticky left-0 z-10 bg-white">Teacher / activity</TableHead>
          {days.map((day) => <TableHead key={day} className="text-center">{Number(day.slice(-2))}</TableHead>)}<TableHead className="text-right">Total</TableHead>
        </TableRow></TableHeader>
        <TableBody>{[...groups.values()].sort((a, b) => a.teacher.localeCompare(b.teacher) || a.category.localeCompare(b.category)).map((row) =>
          <TableRow key={row.teacherId + row.category}><TableCell className="sticky left-0 z-10 bg-white"><strong className="block">{row.teacher}</strong>
            <span className="text-xs text-muted-foreground">{row.category} · {row.unit}</span></TableCell>
            {days.map((date) => {
              const value = row.entries.filter(({ activity }) => activity.session_date === date).reduce((total, entry) => total + entry.amount, 0)
              return <TableCell key={date} className="p-1 text-center">{value ? <Button type="button" variant="ghost" size="sm"
                aria-label={row.teacher + ', ' + row.category + ', ' + date + ', ' + amountText(value) + ' ' + row.unit}
                onClick={() => setSelected({ row, date })}>{amountText(value)}</Button> : <span className="text-muted-foreground/40">—</span>}</TableCell>
            })}
            <TableCell className="text-right font-bold tabular-nums">{amountText(row.entries.reduce((total, entry) => total + entry.amount, 0))}</TableCell>
          </TableRow>)}
          {!groups.size && <TableRow><TableCell colSpan={countDays + 2} className="text-center text-muted-foreground">Complete a session to populate the recap.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    <p className="text-sm">Approved cancellation compensation · <strong>Rp {approved.toLocaleString('id-ID')}</strong></p>
    <p className="text-xs text-muted-foreground">Class counts, activity hours, and cancellation sessions use separate rows. CC/HC and unconfirmed no-shows are listed for review.</p>
    <Dialog open={!!selected} onOpenChange={(open) => { if (!open) setSelected(undefined) }}>
      <DialogContent className="sm:max-w-xl"><DialogHeader><DialogTitle>{selected?.row.teacher} · {selected?.row.category}</DialogTitle>
        <DialogDescription>{selected && formatDate(selected.date)} · {selected?.row.unit}</DialogDescription></DialogHeader>
        <Table><TableHeader><TableRow><TableHead>Module</TableHead><TableHead>Recorded activity</TableHead><TableHead>Value</TableHead></TableRow></TableHeader>
          <TableBody>{selected?.row.entries.filter(({ activity }) => activity.session_date === selected.date).map(({ activity, amount }) =>
            <TableRow key={activity.session_id}><TableCell className="whitespace-normal">{activity.module_name}</TableCell>
              <TableCell className="whitespace-normal">{activity.kind} · {academicStateLabel(activity.state)}{activity.cancellation ? ' · compensation ' + academicStateLabel(activity.compensation_state) : ''}</TableCell>
              <TableCell>{amountText(amount)}</TableCell></TableRow>)}</TableBody></Table>
      </DialogContent>
    </Dialog>
  </div>
}
