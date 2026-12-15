import { z } from 'zod'

export const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const rooms = ['pink', 'purple', 'yellow', 'blue'] as const
export const classStatuses = ['Reguler', 'MU', 'CU', 'CC', 'HC', 'Trial', 'Training', 'MUC'] as const
export const openingMinute = 9 * 60
export const closingMinute = 19 * 60
export const slotMinutes = 15
export const slotCount = (closingMinute - openingMinute) / slotMinutes

const classFields = z.object({
  weekday: z.number().int().min(1).max(days.length),
  room: z.enum(rooms),
  start_minute: z.number().int().min(openingMinute).max(closingMinute - slotMinutes).multipleOf(slotMinutes),
  end_minute: z.number().int().min(openingMinute + slotMinutes).max(closingMinute).multipleOf(slotMinutes),
  module: z.string().trim().min(1, 'Select a module.').max(120),
  teacher: z.string().trim().min(1, 'Select a teacher.').max(120),
  term: z.string().trim().max(80),
  lesson: z.string().trim().max(120),
  status: z.enum(classStatuses),
  students: z.array(z.string().trim().min(1).max(120)).max(100),
})
export const classSchema = classFields.refine(({ start_minute, end_minute }) => end_minute > start_minute,
  { path: ['end_minute'], message: 'End time must be after start time.' })
export const savedClassesSchema = z.array(classFields.extend({ id: z.uuid(), revision: z.uuid() }))
export type ClassDetails = z.infer<typeof classSchema>
export type SavedClass = z.infer<typeof savedClassesSchema>[number]
export type Room = ClassDetails['room']
export type Slot = Pick<ClassDetails, 'room' | 'start_minute' | 'end_minute'>
export type DragMode = 'create' | 'move' | 'start' | 'end'

export function roomLabel(room: Room) {
  return room[0].toUpperCase() + room.slice(1) + ' Room'
}

export function timeLabel(minute: number) {
  return [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, '0')).join(':')
}

export const timeOptions = Array.from({ length: slotCount + 1 }, (_, index) => {
  const minute = openingMinute + index * slotMinutes
  return { value: String(minute), label: timeLabel(minute) }
})

const jakartaClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function jakartaTime(now: Date) {
  const parts = jakartaClock.formatToParts(now)
  const weekday = days.indexOf(parts.find(({ type }) => type === 'weekday')?.value ?? '') + 1
  const minute = Number(parts.find(({ type }) => type === 'hour')?.value) * 60 +
    Number(parts.find(({ type }) => type === 'minute')?.value)
  return { weekday, minute }
}

export function scheduledAt(slot: Slot, minute: number) {
  return slot.start_minute <= minute && minute < slot.end_minute
}

export function dragSlot(mode: DragMode, slot: Slot, offset: number, room: Room): Slot {
  const { start_minute: start, end_minute: end } = slot
  if (mode === 'create') {
    return { ...slot, start_minute: Math.min(start, start + offset), end_minute: Math.max(end, end + offset) }
  }
  if (mode === 'start') return { ...slot, start_minute: Math.max(openingMinute, Math.min(end - slotMinutes, start + offset)) }
  if (mode === 'end') return { ...slot, end_minute: Math.min(closingMinute, Math.max(start + slotMinutes, end + offset)) }
  const nextStart = Math.max(openingMinute, Math.min(closingMinute - (end - start), start + offset))
  return { room, start_minute: nextStart, end_minute: nextStart + (end - start) }
}
