import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, format, startOfWeek } from 'date-fns'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { managementPath } from '@/lib/management-access'

const slots = [8, 10, 13, 15, 17, 19]
const dateKey = (date: Date) => format(date, 'yyyy-MM-dd')
const jakartaDate = (date: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(date)
const currentWeek = () => startOfWeek(new Date(jakartaDate(new Date()) + 'T12:00:00'), { weekStartsOn: 1 })
const scheduleSchema = z.array(z.object({ starts: z.string(), teacher: z.string().nullable(), module: z.string().nullable(), group: z.string().nullable(), mode: z.string().nullable() }))

export function ManagementPublicSchedule({ client }: { client: SupabaseClient }) {
  const [open, setOpen] = useState(false)
  const [week, setWeek] = useState(currentWeek)
  const [result, setResult] = useState<{ key: string; rows: z.infer<typeof scheduleSchema> | null }>()
  const key = dateKey(week)
  useEffect(() => {
    if (!open) return
    let alive = true
    async function load() {
      const { data, error } = await client.rpc('muc_management_public_schedule', { from_date: key, to_date: dateKey(addDays(week, 6)) })
      if (alive) setResult({ key, rows: error ? null : scheduleSchema.safeParse(data).data ?? null })
    }
    void load()
    const timer = window.setInterval(load, 15000)
    return () => { alive = false; clearInterval(timer) }
  }, [client, open, key, week])
  const rows = result?.key === key ? result.rows : undefined
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline">MUC Schedule</Button></DialogTrigger>
    <DialogContent className="max-h-[92dvh] w-[96vw] sm:max-w-6xl overflow-y-auto">
      <DialogHeader><DialogTitle>MUC Schedule</DialogTitle><DialogDescription>Weekly schedule · WIB</DialogDescription></DialogHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Previous week" onClick={() => setWeek(w => addDays(w, -7))}><ChevronLeft /></Button>
          <strong>{format(week, 'd MMM')} – {format(addDays(week, 6), 'd MMM yyyy')}</strong>
          <Button variant="outline" size="icon" aria-label="Next week" onClick={() => setWeek(w => addDays(w, 7))}><ChevronRight /></Button>
          <Button variant="ghost" onClick={() => setWeek(currentWeek())}>Today</Button>
          <input type="month" aria-label="Schedule month" value={format(week,'yyyy-MM')} onChange={e=>{if(e.target.value)setWeek(startOfWeek(new Date(e.target.value+'-01T12:00:00'),{weekStartsOn:1}))}} className="border rounded-md px-2 py-1 text-sm" />
        </div>
        <Button asChild><a href={managementPath}>Book a session</a></Button>
      </div>
      {rows === undefined ? <p role="status">Loading schedule…</p> : rows === null ? <p role="alert">Could not load schedule.</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[880px] table-fixed border-collapse text-sm">
          <thead><tr><th className="w-24 border p-2">WIB</th>{days.map(d => <th className="border p-2" key={dateKey(d)}>{format(d, 'EEE')}<br />{format(d, 'd MMM')}</th>)}</tr></thead>
          <tbody>{slots.map(hour => <tr key={hour}>
            <th scope="row" className="border p-2 text-xs">{String(hour).padStart(2, '0')}:00–{String(hour + 2).padStart(2, '0')}:00</th>
            {days.map(d => {
              const start = new Date(`${dateKey(d)}T${String(hour).padStart(2, '0')}:00:00+07:00`).getTime()
              const slot = rows.find(r => Date.parse(r.starts) === start)
              return <td key={dateKey(d)} className="h-24 border p-1 align-top">
                {slot && <div className={`h-full rounded-md p-2 text-xs ${slot.teacher ? 'bg-blue-100 text-blue-950' : 'bg-emerald-100 text-emerald-950'}`}>
                  {slot.teacher ? <><strong>{slot.teacher}</strong><p>{slot.module} · {slot.group}</p><p>{slot.mode}</p></> : start > Date.now() ? 'Available' : 'Closed'}
                </div>}
              </td>
            })}
          </tr>)}</tbody>
        </table></div>}
    </DialogContent>
  </Dialog>
}
