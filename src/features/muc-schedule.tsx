import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CalendarDays, ChevronLeft, ChevronRight, LogIn, LogOut, Plus, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { jakartaDate } from '@/lib/academic'
import { useMucSchedule } from '@/lib/use-muc-schedule'
import { addDays, monthWeeks, scheduleError, slotIsPast } from '@/lib/muc-schedule'
import type { ScheduleBooking, ScheduleRequest, ScheduleSlot } from '@/lib/muc-schedule'
import { days, jakartaTime, timeLabel } from '@/lib/weekly-schedule'
import { BookingEditor, CancellationForm, ScheduleLogin, SlotEditor } from './muc-schedule-forms'
import './muc-schedule.css'

const hourHeight = 72
const dayLabel = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'))

export function MucSchedulePopup({ client }: { client: SupabaseClient }) {
  const [open, setOpen] = useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline" className="public-dashboard-login"><CalendarDays aria-hidden="true" />MUC Schedule</Button></DialogTrigger>
    <DialogContent className="muc-schedule-popup">
      <DialogHeader className="border-b px-5 py-4 pr-12"><DialogTitle>MUC Schedule</DialogTitle><DialogDescription className="sr-only">Weekly dated MUC and teacher development schedule. All times in WIB.</DialogDescription></DialogHeader>
      {open && <MucSchedule client={client} />}
    </DialogContent>
  </Dialog>
}

export default function MucSchedule({ client }: { client: SupabaseClient }) {
  const [month, setMonth] = useState(() => jakartaDate().slice(0, 7))
  const weeks = monthWeeks(month)
  const [week, setWeek] = useState(() => monthWeeks(month).findLast((date) => date <= jakartaDate()) ?? weeks[0])
  const { slots, catalog, requests, role, authReady, loading, error, connected, refresh } = useMucSchedule(client, weeks[0], addDays(weeks[weeks.length - 1], 6))
  const [selectedId, setSelectedId] = useState<string>()
  const selected = slots.find((slot) => slot.id === selectedId)
  const [login, setLogin] = useState(false)
  const [book, setBook] = useState<ScheduleSlot>()
  const [edit, setEdit] = useState<{ date: string; start: number; end: number; slot?: ScheduleSlot }>()
  const [cancel, setCancel] = useState<{ booking?: ScheduleBooking; request?: ScheduleRequest; approve?: boolean }>()
  const [closeSlot, setCloseSlot] = useState<{ slot: ScheduleSlot; complete: boolean }>()
  const [closing, setClosing] = useState(false)
  const [tab, setTab] = useState<'calendar' | 'requests'>('calendar')
  const [clock, setClock] = useState(() => ({ today: jakartaDate(), ...jakartaTime(new Date()) }))
  const [drag, setDrag] = useState<{ date: string; start: number; end: number }>()
  const dragging = useRef<typeof drag>(undefined)
  const [eventDrag, setEventDrag] = useState<{ slot: ScheduleSlot; date: string; start: number; end: number }>()
  const eventDragging = useRef<{ slot: ScheduleSlot; mode: 'move' | 'start' | 'end'; initialY: number; moved: boolean; date: string; start: number; end: number } | undefined>(undefined)
  const suppressClick = useRef(false)
  const [announcement, setAnnouncement] = useState('')
  const coordinator = role === 'coordinator'
  const pending = requests.filter((request) => request.state === 'cancellation_requested')
  useEffect(() => {
    const update = () => setClock({ today: jakartaDate(), ...jakartaTime(new Date()) })
    const timer = window.setInterval(update, 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const [visibleRange, setVisibleRange] = useState({ month, week })
  if (visibleRange.month !== month || visibleRange.week !== week) {
    setVisibleRange({ month, week }); setSelectedId(undefined)
  }
  const weekSlots = slots.filter((slot) => slot.date >= week && slot.date <= addDays(week, 6))
  const past = (slot: ScheduleSlot) => slotIsPast(slot, clock.today, clock.minute)

  function changeMonth(value: string) {
    if (!/^\d{4}-\d{2}$/.test(value)) return
    setMonth(value); setWeek(monthWeeks(value)[0])
  }
  function moveWeek(direction: number) {
    const next = addDays(week, direction * 7)
    if (!weeks.includes(next)) setMonth(addDays(next, 3).slice(0, 7))
    setWeek(next)
  }
  function beginBooking(slot: ScheduleSlot) {
    if (role === 'public') setLogin(true)
    else setBook(slot)
  }
  function slotAt(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return Math.max(540, Math.min(1125, 540 + Math.floor((event.clientY - rect.top) / (hourHeight / 4)) * 15))
  }

  return <section className="muc-schedule" aria-label="MUC booking schedule">
    <div className="muc-schedule-toolbar">
      <div className="muc-schedule-date-controls">
        <Input type="month" aria-label="Schedule month" value={month} onChange={(event) => changeMonth(event.target.value)} />
        <Button size="icon" variant="outline" aria-label="Previous week" onClick={() => moveWeek(-1)}><ChevronLeft /></Button>
        <Button size="icon" variant="outline" aria-label="Next week" onClick={() => moveWeek(1)}><ChevronRight /></Button>
        <Button variant="outline" onClick={() => { const today = jakartaDate(); setMonth(today.slice(0, 7)); setWeek(monthWeeks(today.slice(0, 7)).findLast((date) => date <= today)!) }}>Today</Button>
      </div>
      <div className="muc-schedule-toolbar-actions">
        <span className="muc-schedule-live" title={connected ? 'Live schedule updates' : 'Reconnecting; automatic sync remains active'}><i data-connected={connected || undefined} />WIB</span>
        <Button size="icon" variant="ghost" aria-label="Refresh schedule" onClick={refresh}><RefreshCw /></Button>
        {coordinator && <Button onClick={() => setEdit({ date: week < clock.today ? clock.today : week, start: 600, end: 660 })}><Plus />New slot</Button>}
        {role === 'public' ? <Button variant="outline" disabled={!authReady} onClick={() => setLogin(true)}><LogIn />Teacher login</Button>
          : <><Badge variant="secondary">{coordinator ? 'Coordinator' : 'Teacher'}</Badge>{!coordinator && <Button variant="ghost" size="icon" aria-label="Sign out schedule" onClick={async () => { const result = await client.auth.signOut({ scope: 'local' }); if (result.error) toast.error('Could not sign out.'); else { setSelectedId(undefined); refresh() } }}><LogOut /></Button>}</>}
      </div>
    </div>
    <div className="muc-schedule-subbar">
      <strong>{dayLabel(week)} – {dayLabel(addDays(week, 6))} {week.slice(0, 4)}</strong>
      <div className="muc-schedule-legend"><span><i className="available" />Available</span><span><i className="booked" />Scheduled</span><span>2 places / slot</span></div>
    </div>
    {role !== 'public' && <div className="muc-schedule-tabs" role="group" aria-label="Schedule view">
      <Button variant={tab === 'calendar' ? 'secondary' : 'ghost'} size="sm" aria-pressed={tab === 'calendar'} onClick={() => setTab('calendar')}>Calendar</Button>
      <Button variant={tab === 'requests' ? 'secondary' : 'ghost'} size="sm" aria-pressed={tab === 'requests'} onClick={() => setTab('requests')}>{coordinator ? 'Cancellation requests' : 'Cancellation status'}{pending.length > 0 && <Badge>{pending.length}</Badge>}</Button>
    </div>}
    {error && <div className="muc-schedule-message" role="alert">{error}<Button variant="outline" size="sm" onClick={refresh}>Retry</Button></div>}
    {loading && <p className="muc-schedule-message" role="status">Loading schedule…</p>}
    <span className="sr-only" role="status">{announcement}</span>
    {tab === 'requests' && role !== 'public' ? <div className="muc-schedule-requests">
      {!requests.length && <p className="text-sm text-muted-foreground">No cancellation requests.</p>}
      {requests.map((request) => <article key={request.id} className="muc-schedule-request">
        <div><strong>{request.teacher}</strong><Badge variant={request.state === 'cancellation_requested' ? 'secondary' : 'outline'}>{request.state === 'cancellation_requested' ? 'Pending approval' : request.state === 'cancelled' ? 'Approved' : request.decision ? 'Rejected' : request.state}</Badge></div>
        <p>{dayLabel(request.date)} · {timeLabel(request.start)}–{timeLabel(request.end)} · {request.module} · {request.lesson}</p>
        <p><span className="font-medium">Reason:</span> {request.reason}</p>
        {request.decision && <p><span className="font-medium">Decision:</span> {request.decision}</p>}
        <time className="text-xs text-muted-foreground">Requested {new Date(request.requested_at).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta' })} WIB</time>
        {coordinator && request.state === 'cancellation_requested' && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setCancel({ request, approve: false })}>Reject</Button><Button size="sm" onClick={() => setCancel({ request, approve: true })}>Approve</Button></div>}
      </article>)}
    </div> : <>
      <div className="muc-schedule-grid-scroll" data-lenis-prevent>
        <div className="muc-schedule-grid" style={{ '--hour-height': hourHeight + 'px' } as React.CSSProperties}>
          <div className="muc-schedule-grid-head muc-schedule-time-head">WIB</div>
          {days.map((day, index) => { const date = addDays(week, index); return <div className="muc-schedule-grid-head" key={day} data-today={date === clock.today || undefined}><span>{day}</span><strong>{dayLabel(date)}</strong></div> })}
          <div className="muc-schedule-hours">{Array.from({ length: 10 }, (_, index) => <div key={index} style={{ height: hourHeight }}><span>{timeLabel(540 + index * 60)}</span></div>)}<span className="muc-schedule-end-time">19:00</span></div>
          {days.map((day, index) => {
            const date = addDays(week, index)
            return <div key={day} className="muc-schedule-day" data-date={date} aria-label={day + ' ' + date} onPointerDown={(event) => {
              if (!coordinator || event.pointerType === 'touch' || event.button !== 0 || event.target !== event.currentTarget) return
              event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId)
              const start = slotAt(event); const value = { date, start, end: start + 15 }; dragging.current = value; setDrag(value)
            }} onPointerMove={(event) => {
              if (!dragging.current || dragging.current.date !== date) return
              const value = { ...dragging.current, end: slotAt(event) + 15 }; setDrag(value)
            }} onPointerUp={(event) => {
              if (!dragging.current || dragging.current.date !== date) return
              const anchor = dragging.current.start; const end = slotAt(event)
              setEdit({ date, start: Math.min(anchor, end), end: Math.max(anchor, end) + 15 }); dragging.current = undefined; setDrag(undefined)
            }} onPointerCancel={() => { dragging.current = undefined; setDrag(undefined) }}>
              {drag?.date === date && <div className="muc-schedule-drag" style={{ top: (Math.min(drag.start, drag.end - 15) - 540) / 60 * hourHeight, height: (Math.abs(drag.end - 15 - drag.start) + 15) / 60 * hourHeight }} />}
              {weekSlots.filter((slot) => slot.date === date).map((slot) => <button key={slot.id} type="button" className="muc-schedule-event" data-booked={slot.bookings.length > 0 || undefined} data-compact={slot.end - slot.start <= 60 || undefined} data-completed={slot.status === 'completed' || undefined}
                style={{ top: (slot.start - 540) / 60 * hourHeight, height: (slot.end - slot.start) / 60 * hourHeight - 3 }} aria-label={`${dayLabel(date)}, ${timeLabel(slot.start)} to ${timeLabel(slot.end)}, ${slot.bookings.length} of 2 places, ${slot.bookings.map((booking) => booking.teacher).join(', ') || 'Available'}`} onClick={() => { if (suppressClick.current) { suppressClick.current = false; return }; setSelectedId(slot.id) }}
                onPointerDown={(event) => {
                  if (!coordinator || event.pointerType === 'touch' || event.button !== 0 || slot.bookings.length || past(slot) || slot.status !== 'open') return
                  event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId)
                  const rect = event.currentTarget.getBoundingClientRect()
                  const mode = event.clientY - rect.top < 7 ? 'start' : rect.bottom - event.clientY < 7 ? 'end' : 'move'
                  eventDragging.current = { slot, mode, initialY: event.clientY, moved: false, date: slot.date, start: slot.start, end: slot.end }
                }} onPointerMove={(event) => {
                  const state = eventDragging.current
                  if (!state || state.slot.id !== slot.id) return
                  const offset = Math.round((event.clientY - state.initialY) / (hourHeight / 4)) * 15
                  if (Math.abs(event.clientY - state.initialY) < 4 && !state.moved) return
                  state.moved = true
                  if (state.mode === 'move') {
                    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-date]')?.dataset.date
                    state.date = target ?? state.date
                    state.start = Math.max(540, Math.min(1140 - (slot.end - slot.start), slot.start + offset)); state.end = state.start + slot.end - slot.start
                  } else if (state.mode === 'start') state.start = Math.max(540, Math.min(slot.end - 15, slot.start + offset))
                  else state.end = Math.min(1140, Math.max(slot.start + 15, slot.end + offset))
                  setEventDrag({ slot, date: state.date, start: state.start, end: state.end })
                }} onPointerUp={(event) => {
                  const state = eventDragging.current
                  if (!state || state.slot.id !== slot.id) return
                  event.stopPropagation()
                  if (state.moved) { suppressClick.current = true; setEdit({ date: state.date, start: state.start, end: state.end, slot }) }
                  eventDragging.current = undefined; setEventDrag(undefined)
                }} onPointerCancel={() => { eventDragging.current = undefined; setEventDrag(undefined) }}>
                <span className="muc-schedule-event-time">{timeLabel(slot.start)}–{timeLabel(slot.end)}<b>{slot.bookings.length}/2</b></span>
                {slot.bookings.length ? slot.bookings.map((booking) => <span key={booking.id} className="muc-schedule-event-booking"><strong>{booking.teacher}</strong><span>{booking.kind} · {booking.module} · {booking.lesson}</span>{booking.state === 'cancellation_requested' && <em>Cancellation requested</em>}</span>) : <strong className="muc-schedule-event-available">{slot.kinds.join(' / ')} available</strong>}
                {slot.bookings.length === 1 && !past(slot) && slot.status === 'open' && <span className="muc-schedule-event-place">1 place left</span>}
              </button>)}
              {eventDrag?.date === date && <div className="muc-schedule-drag" style={{ top: (eventDrag.start - 540) / 60 * hourHeight, height: (eventDrag.end - eventDrag.start) / 60 * hourHeight }} />}
              {date === clock.today && clock.minute >= 540 && clock.minute < 1140 && <div className="muc-schedule-now" style={{ top: (clock.minute - 540) / 60 * hourHeight }}><span>Now</span></div>}
            </div>
          })}
        </div>
      </div>
      {!loading && !weekSlots.length && <p className="muc-schedule-message text-muted-foreground">No slots opened for this week.</p>}
    </>}

    <Dialog open={!!selected} onOpenChange={(open) => { if (!open) setSelectedId(undefined) }}><DialogContent className="max-h-[88dvh] overflow-auto sm:max-w-lg">
      <DialogHeader><DialogTitle>{selected?.bookings.length ? 'Scheduled slot' : 'Available slot'}</DialogTitle><DialogDescription>{selected && `${dayLabel(selected.date)} · ${timeLabel(selected.start)}–${timeLabel(selected.end)} WIB · ${selected.bookings.length}/2 places`}</DialogDescription></DialogHeader>
      {selected && <>
        <div className="flex flex-wrap gap-2">{selected.kinds.map((kind) => <Badge key={kind} variant="outline">{kind}</Badge>)}{selected.supervisor && <span className="text-xs text-muted-foreground">Supervisor: {selected.supervisor}</span>}</div>
        {selected.bookings.map((booking) => <article className="muc-schedule-booking-detail" key={booking.id}>
          <div className="flex items-center justify-between gap-2"><strong>{booking.teacher}</strong><Badge variant="secondary">{booking.kind}</Badge></div>
          <p>{booking.module} · {booking.lesson}</p>
          {booking.state === 'cancellation_requested' ? <Badge variant="outline">Cancellation requested</Badge>
            : booking.state === 'completed' ? <Badge variant="outline">Completed</Badge>
              : role !== 'public' && !past(selected) && <Button variant="ghost" size="sm" onClick={() => setCancel({ booking })}>Request cancellation</Button>}
        </article>)}
        {selected.status === 'open' && !past(selected) && selected.bookings.length < 2 && <Button onClick={() => beginBooking(selected)} disabled={!authReady}>{role === 'public' ? 'Sign in to book' : selected.bookings.length ? 'Join slot · 1 place left' : 'Book slot'}</Button>}
        {selected.bookings.length === 2 && <Badge variant="outline">Full · 2/2 places</Badge>}
        {past(selected) && <p className="text-xs text-muted-foreground">Booking is closed for this slot.</p>}
        {coordinator && selected.status === 'open' && <div className="flex flex-wrap gap-2 border-t pt-3">
          {!selected.bookings.length && !past(selected) && <Button variant="outline" onClick={() => setEdit({ date: selected.date, start: selected.start, end: selected.end, slot: selected })}>Edit slot</Button>}
          {!selected.bookings.length && <Button variant="destructive" onClick={() => setCloseSlot({ slot: selected, complete: false })}><X />Remove slot</Button>}
          {(selected.date < clock.today || selected.date === clock.today && selected.end <= clock.minute) && <Button variant="outline" onClick={() => setCloseSlot({ slot: selected, complete: true })}>Mark completed</Button>}
        </div>}
      </>}
      <DialogFooter><Button variant="outline" onClick={() => setSelectedId(undefined)}>Close</Button></DialogFooter>
    </DialogContent></Dialog>
    {login && <ScheduleLogin client={client} onClose={() => setLogin(false)} onSignedIn={refresh} />}
    {edit && <SlotEditor client={client} catalog={catalog} initial={edit} onClose={() => setEdit(undefined)} onSaved={() => { refresh(); setAnnouncement('Slot saved') }} />}
    {book && <BookingEditor client={client} catalog={catalog} slot={book} onClose={() => setBook(undefined)} onSaved={refresh} />}
    {cancel && <CancellationForm client={client} {...cancel} onClose={() => setCancel(undefined)} onSaved={refresh} />}
    <AlertDialog open={!!closeSlot} onOpenChange={(open) => { if (!open && !closing) setCloseSlot(undefined) }}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>{closeSlot?.complete ? 'Complete this slot?' : 'Remove this available slot?'}</AlertDialogTitle><AlertDialogDescription>{closeSlot?.complete ? 'This closes the scheduled slot. Attendance and part-time credits are recorded separately.' : 'The slot will no longer appear in the public timetable. Its history stays in the system.'}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel disabled={closing}>Back</AlertDialogCancel><AlertDialogAction disabled={closing} onClick={async (event) => {
        event.preventDefault(); if (!closeSlot) return; setClosing(true)
        try { const result = await client.rpc('muc_schedule_close_slot', { slot_id: closeSlot.slot.id, expected_revision: closeSlot.slot.revision, complete: closeSlot.complete }); if (result.error) throw result.error; setCloseSlot(undefined); setSelectedId(undefined); refresh(); toast.success('Slot updated.') }
        catch (error) { toast.error(scheduleError(error)); refresh() } finally { setClosing(false) }
      }}>{closing ? 'Saving…' : 'Confirm'}</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
  </section>
}
