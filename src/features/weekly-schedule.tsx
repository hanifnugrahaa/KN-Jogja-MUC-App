import type { SupabaseClient } from '@supabase/supabase-js'
import { GripHorizontal, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ScheduleClassDialog } from '@/features/schedule-class-dialog'
import {
  closingMinute, days, dragSlot, jakartaTime, openingMinute, roomLabel, rooms,
  savedClassesSchema, scheduledAt, slotCount, slotMinutes, timeLabel,
} from '@/lib/weekly-schedule'
import type { ClassDetails, DragMode, Room, SavedClass, Slot } from '@/lib/weekly-schedule'
import { jakartaDate, moduleSchema, teacherSchema, readAcademicRows } from '@/lib/academic'
import type { Module, Teacher } from '@/lib/academic'
import { useAcademicRealtime } from '@/lib/use-academic-realtime'
import { TeacherReadiness } from '@/features/teacher-readiness'
import type { TeacherReadinessRow } from '@/features/teacher-readiness'
import './weekly-schedule.css'

const table = 'muc_weekly_classes'
const minutes = Array.from({ length: slotCount + 1 }, (_, index) => openingMinute + index * slotMinutes)
const position = (minute: number) => (minute - openingMinute) / (closingMinute - openingMinute) * 100 + '%'

type Editor = { initial: ClassDetails; original?: SavedClass }
type Drag = {
  mode: DragMode; slot: Slot; original?: SavedClass; pointer: number
  x: number; y: number; index: number; bounds: DOMRect; active: boolean
}

export default function WeeklySchedule({ client }: { client: SupabaseClient }) {
  const [clock, setClock] = useState(() => jakartaTime(new Date()))
  const [selectedDay, setSelectedDay] = useState<number>()
  const day = selectedDay ?? clock.weekday
  const now = day === clock.weekday && clock.minute >= openingMinute && clock.minute < closingMinute ? clock.minute : undefined
  const [selectedRoom, setSelectedRoom] = useState<Room>('pink')
  const [highlightTeacher, setHighlightTeacher] = useState<TeacherReadinessRow | null>(null)
  const availabilityDate = new Date(jakartaDate() + 'T00:00:00Z')
  availabilityDate.setUTCDate(availabilityDate.getUTCDate() + (day - clock.weekday + 7) % 7)
  const [loaded, setLoaded] = useState<{ rows: SavedClass[]; error?: string }>()
  const [reload, setReload] = useState(0)
  const [catalog, setCatalog] = useState<{ teachers: Teacher[]; modules: Module[] }>({ teachers: [], modules: [] })
  const [editor, setEditor] = useState<Editor>()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [dragSaving, setDragSaving] = useState(false)
  const [preview, setPreview] = useState<{ slot: Slot; id?: string }>()
  const drag = useRef<Drag>(null)
  const suppressClick = useRef(false)
  const returnFocus = useRef<HTMLElement>(null)
  const newButton = useRef<HTMLButtonElement>(null)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const hasScrolled = useRef(false)
  const data = loaded ? { ...loaded, rows: loaded.rows.filter((row) => row.weekday === day) } : undefined
  const ready = data && !data.error
  useAcademicRealtime(client, () => setReload((value) => value + 1))

  useEffect(() => {
    let timer: number
    function update() {
      window.clearTimeout(timer)
      setClock(jakartaTime(new Date()))
      timer = window.setTimeout(update, 60_000 - Date.now() % 60_000)
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', update) }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const [rows, teachers, modules] = await Promise.all([
          readAcademicRows(client, table, savedClassesSchema.element, { signal: controller.signal }),
          readAcademicRows(client, 'muc_teachers', teacherSchema, { signal: controller.signal }),
          readAcademicRows(client, 'muc_modules', moduleSchema, { signal: controller.signal }),
        ])
        if (controller.signal.aborted) return
        setLoaded({ rows })
        setCatalog({ teachers, modules })
      } catch {
        if (!controller.signal.aborted) setLoaded((previous) => ({ rows: previous?.rows ?? [], error: 'Could not sync the schedule. Try again.' }))
      }
    }
    void load()
    return () => controller.abort()
  }, [client, reload])

  useEffect(() => {
    if (!ready || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const layers = surface.current?.querySelectorAll<HTMLElement>('.schedule-room-content')
    const animations = Array.from(layers ?? [])
      .filter((layer) => layer.offsetWidth && layer.childElementCount)
      .map((layer) => layer.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 170, easing: 'ease-out' }))
    return () => animations.forEach((animation) => animation.cancel())
  }, [day, ready, selectedRoom])

  useEffect(() => {
    function refreshOnReturn() {
      if (document.visibilityState === 'visible') setReload((previous) => previous + 1)
    }
    document.addEventListener('visibilitychange', refreshOnReturn)
    return () => document.removeEventListener('visibilitychange', refreshOnReturn)
  }, [])

  useEffect(() => {
    if (hasScrolled.current || !scroll.current || !surface.current) return
    hasScrolled.current = true
    if (now !== undefined) {
      const fraction = (now - openingMinute) / (closingMinute - openingMinute)
      scroll.current.scrollTop = Math.max(0, surface.current.clientHeight * fraction - scroll.current.clientHeight / 3)
    }
  }, [now])

  useEffect(() => {
    const viewport = scroll.current
    const grid = surface.current
    if (!viewport || !grid) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let current = grid.getBoundingClientRect().height / slotCount
    let target = current
    let anchorSlot = 0
    let anchorScroll = 0
    let anchorHeight = current
    let frame = 0
    let previousFrame = 0

    function renderZoom(now: number) {
      frame = 0
      if (!viewport || drag.current) { target = current; return }
      const elapsed = previousFrame ? Math.min(32, now - previousFrame) : 16
      const remaining = target - current
      const step = reducedMotion.matches || Math.abs(remaining) < .08
        ? remaining : remaining * (1 - Math.exp(-elapsed / 42))
      current += step
      viewport.style.setProperty('--slot-height', `${current}px`)
      const hourly = viewport.hasAttribute('data-hourly')
      if (hourly ? current > 26 : current < 24) viewport.toggleAttribute('data-hourly', !hourly)
      viewport.scrollTop = anchorScroll + anchorSlot * (current - anchorHeight)
      previousFrame = now
      if (Math.abs(target - current) > .001) frame = window.requestAnimationFrame(renderZoom)
    }

    function zoom(event: WheelEvent) {
      if (!event.ctrlKey || !viewport || !grid) return
      event.preventDefault()
      if (drag.current || !event.deltaY) return

      const bounds = grid.getBoundingClientRect()
      const mode = event.deltaMode
      const delta = event.deltaY * (mode === 1 ? 16 : mode === 2 ? viewport.clientHeight : 1)
      target = Math.max(12, Math.min(68, target * Math.exp(-delta / 400)))
      anchorSlot = Math.max(0, Math.min(slotCount, (event.clientY - bounds.top) / current))
      anchorScroll = viewport.scrollTop
      anchorHeight = current
      if (!frame && current !== target) {
        previousFrame = 0
        frame = window.requestAnimationFrame(renderZoom)
      }
    }

    viewport.addEventListener('wheel', zoom, { passive: false })
    return () => {
      viewport.removeEventListener('wheel', zoom)
      window.cancelAnimationFrame(frame)
    }
  }, [])

  function refresh() { setReload((value) => value + 1) }

  function restoreFocus() {
    const trigger = returnFocus.current
    if (trigger?.isConnected) trigger.focus()
    else newButton.current?.focus()
  }

  function openNew(slot?: Slot) {
    const start = now === undefined ? openingMinute : Math.floor(now / slotMinutes) * slotMinutes
    returnFocus.current = newButton.current
    setEditor({ initial: {
      weekday: day, room: selectedRoom, start_minute: start, end_minute: start + slotMinutes,
      ...slot, module: '', teacher: '', term: '', lesson: '', status: 'Reguler', students: [],
    } })
  }

  async function save(details: ClassDetails, original?: SavedClass): Promise<string | undefined> {
    try {
      const request = original
        ? client.from(table).update({ ...details, revision: crypto.randomUUID() }).eq('id', original.id).eq('revision', original.revision)
        : client.from(table).insert(details)
      const { data: stored, error } = await request.select('id').maybeSingle()
      if (error?.code === '23P01') {
        refresh()
        if (error.message.includes('muc_schedule_teacher_overlap')) return `${details.teacher} already has a class during that time.`
        return `${roomLabel(details.room)} already has a class during that time.`
      }
      if (error) return 'Could not save the class. Try again.'
      if (!stored) {
        refresh()
        return 'This class changed in another session. Close and reopen it to see the latest schedule.'
      }
      refresh()
      return undefined
    } catch {
      return 'Could not save the class. Check your connection and try again.'
    }
  }

  async function remove(original: SavedClass) {
    setDeleting(true)
    try {
      const { data: removed, error } = await client.from(table).delete().eq('id', original.id)
        .eq('revision', original.revision).select('id').maybeSingle()
      if (error) throw error
      refresh()
      setConfirmDelete(false)
      setEditor(undefined)
      if (removed) toast.success('Class deleted.')
      else toast.error('The class changed in another session. The schedule has been refreshed.')
    } catch {
      toast.error('Could not delete the class. Try again.')
    } finally {
      setDeleting(false)
    }
  }

  function clearDrag() {
    drag.current = null
    setPreview(undefined)
  }

  function startPointer(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false
    if (!ready || dragSaving || !event.isPrimary || event.button !== 0) return
    const target = event.target as HTMLElement
    const column = target.closest<HTMLElement>('[data-room]')
    const room = rooms.find((value) => value === column?.dataset.room)
    if (!column || !room) return
    const original = data.rows.find(({ id }) => id === target.closest<HTMLElement>('[data-class]')?.dataset.class)
    const handle = target.closest<HTMLElement>('[data-handle]')?.dataset.handle
    const mode = handle === 'start' || handle === 'end' ? handle : original ? 'move' : 'create'
    if (event.pointerType === 'touch' && (mode === 'create' || mode === 'move')) return
    const bounds = column.getBoundingClientRect()
    const index = pointerIndex(event.clientY, bounds)
    const start = openingMinute + index * slotMinutes
    drag.current = { mode, slot: original ?? { room, start_minute: start, end_minute: start + slotMinutes }, original,
      pointer: event.pointerId, x: event.clientX, y: event.clientY, index, bounds, active: false }
    const capture = target.closest('button') ?? column
    capture.setPointerCapture(event.pointerId)
  }

  function pointerSlot(event: PointerEvent<HTMLDivElement>, gesture: Drag) {
    const delta = gesture.mode === 'create'
      ? pointerIndex(event.clientY, gesture.bounds) - gesture.index
      : Math.round((event.clientY - gesture.y) / gesture.bounds.height * slotCount)
    const column = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-room]')).find((element) => {
      const rect = element.getBoundingClientRect()
      return rect.width && event.clientX >= rect.left && event.clientX < rect.right
    })
    const room = rooms.find((value) => value === column?.dataset.room) ?? gesture.slot.room
    return dragSlot(gesture.mode, gesture.slot, delta * slotMinutes, room)
  }

  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    if (!gesture.active && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 5) return
    gesture.active = true
    const slot = pointerSlot(event, gesture)
    setPreview((previous) => previous?.slot.room === slot.room &&
      previous.slot.start_minute === slot.start_minute && previous.slot.end_minute === slot.end_minute
      ? previous : { slot, id: gesture.original?.id })
  }

  async function finishPointer(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    clearDrag()
    if (!gesture.active && gesture.mode !== 'create') return
    suppressClick.current = gesture.active
    const slot = pointerSlot(event, gesture)
    if (!gesture.original) { openNew(slot); return }
    const { original } = gesture
    if (slot.room === original.room && slot.start_minute === original.start_minute && slot.end_minute === original.end_minute) return
    const { id: _id, revision: _revision, ...details } = original
    setDragSaving(true)
    const error = await save({ ...details, ...slot }, original)
    setDragSaving(false)
    if (error) toast.error(error)
    else toast.success('Class updated.')
  }

  return <section aria-label="Weekly class schedule" className="weekly-schedule">
    <div className="schedule-toolbar">
      <div role="group" aria-label="Day of the week" className="schedule-days">
        {days.map((label, index) => <Button key={label} type="button" variant="ghost" aria-label={label + (clock.weekday === index + 1 ? ', Today' : '')}
          aria-pressed={day === index + 1} disabled={dragSaving} onClick={() => setSelectedDay(clock.weekday === index + 1 ? undefined : index + 1)}>
          {label.slice(0, 3)}
          {clock.weekday === index + 1 && <span className="schedule-today">Today</span>}
        </Button>)}
      </div>
      <div className="schedule-actions">
        <div className="schedule-room-picker">
          <Select value={selectedRoom} onValueChange={(value) => {
            const room = rooms.find((room) => room === value)
            if (room) setSelectedRoom(room)
          }}>
            <SelectTrigger aria-label="Visible room"><SelectValue /></SelectTrigger>
            <SelectContent>{rooms.map((room) => <SelectItem key={room} value={room}>{roomLabel(room)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Button ref={newButton} type="button" disabled={!ready || dragSaving} onClick={() => openNew()}><Plus /> New Class</Button>
      </div>
    </div>
    <TeacherReadiness client={client} date={availabilityDate.toISOString().slice(0, 10)} revision={reload} onSelect={setHighlightTeacher} />
    {data?.error && <div className="flex items-center gap-2">
      <p role="alert" className="field-error">{data.error}</p>
      <Button variant="outline" size="sm" onClick={refresh}>Retry</Button>
    </div>}
    <div ref={scroll} className="schedule-scroll" tabIndex={0} aria-label={`${days[day - 1]} schedule, 09:00–19:00 WIB`}>
      <div className="schedule-head schedule-columns">
        <span className="schedule-zone">WIB</span>
        {rooms.map((room) => <span key={room} className="schedule-room-heading" data-color={room} data-visible={room === selectedRoom}>{roomLabel(room)}</span>)}
      </div>
      <div ref={surface} className="schedule-surface schedule-columns" onPointerDown={startPointer} onPointerMove={movePointer}
        onPointerUp={(event) => void finishPointer(event)} onPointerCancel={clearDrag} onLostPointerCapture={clearDrag}
        onClickCapture={(event) => {
          if (!suppressClick.current || event.detail === 0) return
          suppressClick.current = false
          event.stopPropagation()
        }}>
        <div className="schedule-times" aria-hidden="true">
          {minutes.map((minute) => <span key={minute} className={minute % 60 === 0 ? 'schedule-hour' : undefined}
            style={{ top: position(minute) }}>{timeLabel(minute)}</span>)}
        </div>
        {rooms.map((room) => <div key={room} className="schedule-room" data-room={room} data-color={room} data-visible={room === selectedRoom}>
          <div className="schedule-room-content">
            {data?.rows.filter((row) => row.room === room).map((row) => {
              const active = now !== undefined && scheduledAt(row, now)
              const compact = row.end_minute - row.start_minute === slotMinutes
              const time = `${timeLabel(row.start_minute)}–${timeLabel(row.end_minute)}`
              return <button type="button" className="schedule-block" key={row.id} data-class={row.id}
                data-active={active} data-compact={compact} data-dragging={preview?.id === row.id}
                data-filtered={!!highlightTeacher && highlightTeacher.name !== row.teacher}
                style={{ top: position(row.start_minute), bottom: `calc(100% - ${position(row.end_minute)})` }}
                aria-label={`${row.module}, ${roomLabel(room)}, ${time}, ${row.teacher}, ${row.status}${active ? ', Scheduled now' : ''}`}
                disabled={dragSaving}
                onClick={(event) => { returnFocus.current = event.currentTarget; setEditor({ initial: row, original: row }) }}>
                <span className="schedule-resize schedule-resize-top" data-handle="start" aria-hidden="true"><GripHorizontal /></span>
                <strong>{row.module}</strong>
                {!compact && <span className="schedule-class-meta"><span>{time}</span><span>{row.status}</span></span>}
                {!compact && <span className="schedule-class-teacher">{row.teacher}</span>}
                {!compact && highlightTeacher?.name === row.teacher && <span className="schedule-class-meta">{highlightTeacher.status} at selected time</span>}
                <span className="schedule-resize schedule-resize-bottom" data-handle="end" aria-hidden="true"><GripHorizontal /></span>
              </button>
            })}
          </div>
          {preview?.slot.room === room && <div className="schedule-drag-preview" aria-hidden="true"
            style={{ top: position(preview.slot.start_minute), bottom: `calc(100% - ${position(preview.slot.end_minute)})` }}>
            {timeLabel(preview.slot.start_minute)}–{timeLabel(preview.slot.end_minute)}
          </div>}
        </div>)}
        {now !== undefined && <div className="schedule-now" style={{ top: position(now) }}>
          <time dateTime={timeLabel(now)} aria-label={`Current time ${timeLabel(now)} WIB`}>{timeLabel(now)} WIB</time>
        </div>}
      </div>
    </div>
    {editor && <ScheduleClassDialog catalog={catalog} initial={editor.initial} original={editor.original} restoreFocus={restoreFocus}
      onClose={() => setEditor(undefined)} onDelete={() => setConfirmDelete(true)} deleteButton={deleteButton}
      onSave={async (details) => {
        const error = await save(details, editor.original)
        if (error) return error
        setSelectedDay(details.weekday === clock.weekday ? undefined : details.weekday)
        setSelectedRoom(details.room)
        setEditor(undefined)
        toast.success(editor.original ? 'Class updated.' : 'Class added.')
      }} />}
    {editor?.original && <AlertDialog open={confirmDelete} onOpenChange={(open) => { if (!deleting) setConfirmDelete(open) }}>
      <AlertDialogContent onCloseAutoFocus={(event) => { event.preventDefault(); deleteButton.current?.focus() }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this class?</AlertDialogTitle>
          <AlertDialogDescription>This removes {editor.original.module} from the recurring {days[editor.original.weekday - 1]} schedule.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <Button variant="destructive" disabled={deleting} onClick={() => { if (editor.original) void remove(editor.original) }}>
            {deleting ? 'Deleting…' : 'Delete Class'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>}
  </section>
}

function pointerIndex(y: number, bounds: DOMRect) {
  return Math.max(0, Math.min(slotCount - 1, Math.floor((y - bounds.top) / bounds.height * slotCount)))
}
