import { z } from 'zod'

export const scheduleKinds = ['MUC', 'Training', 'Self Learning'] as const
export const scheduleBookingSchema = z.object({
  id: z.uuid(), revision: z.uuid(), teacher_id: z.uuid(), teacher: z.string(), module: z.string(),
  kind: z.enum(scheduleKinds), lesson: z.string(), state: z.enum(['scheduled', 'cancellation_requested', 'completed']),
})
export const scheduleSlotSchema = z.object({
  id: z.uuid(), revision: z.uuid(), date: z.iso.date(), start: z.number(), end: z.number(),
  kinds: z.array(z.enum(scheduleKinds)), supervisor_id: z.uuid().nullable(), supervisor: z.string().nullable(),
  status: z.enum(['open', 'completed']), bookings: z.array(scheduleBookingSchema),
})
export const scheduleRequestSchema = z.object({
  id: z.uuid(), revision: z.uuid(), teacher: z.string(), module: z.string(), lesson: z.string(),
  state: z.enum(['scheduled', 'cancellation_requested', 'cancelled', 'completed']), reason: z.string(), decision: z.string(),
  requested_at: z.string(), decided_at: z.string().nullable(), date: z.iso.date(), start: z.number(), end: z.number(),
})
export const scheduleCatalogSchema = z.object({
  teachers: z.array(z.object({ id: z.uuid(), name: z.string() })),
  modules: z.array(z.object({ id: z.uuid(), name: z.string(), age: z.string().nullable(), track: z.string().nullable() })),
})
export type ScheduleSlot = z.infer<typeof scheduleSlotSchema>
export type ScheduleBooking = z.infer<typeof scheduleBookingSchema>
export type ScheduleRequest = z.infer<typeof scheduleRequestSchema>
export type ScheduleCatalog = z.infer<typeof scheduleCatalogSchema>

export function dateKey(date: Date) {
  return [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0')].join('-')
}
export function addDays(date: string, count: number) {
  const next = new Date(date + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + count); return dateKey(next)
}
export function scheduleDateLabel(date: string) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'))
}
export function scheduleWeekLabel(week: string) {
  const end = addDays(week, 6)
  return week.slice(0, 4) === end.slice(0, 4)
    ? `${scheduleDateLabel(week).replace(/ \d{4}$/, '')} – ${scheduleDateLabel(end)}`
    : `${scheduleDateLabel(week)} – ${scheduleDateLabel(end)}`
}
export function scheduleSlotDefault(week: string, today: string, minute: number) {
  let date = week < today ? today : week
  let start = date === today ? Math.max(600, (Math.floor(minute / 15) + 1) * 15) : 600
  if (start >= 1140) { date = addDays(date, 1); start = 600 }
  return { date, start, end: Math.min(1140, start + 60) }
}
export function monthWeeks(month: string) {
  const first = month + '-01'
  const weekday = new Date(first + 'T12:00:00Z').getUTCDay()
  let monday = addDays(first, -((weekday + 6) % 7))
  const result: string[] = []
  while (monday.slice(0, 7) <= month) { result.push(monday); monday = addDays(monday, 7) }
  return result
}
export function slotIsPast(slot: Pick<ScheduleSlot, 'date' | 'start'>, today: string, minute: number) {
  return slot.date < today || (slot.date === today && slot.start <= minute)
}
export function scheduleError(error: unknown) {
  const value = error as { code?: string; message?: string }
  if (value.code === 'P0001' && value.message) return value.message
  if (value.code === '23P01') return 'This time overlaps another slot. Choose another time.'
  if (value.code === '23505') return 'This teacher is already booked in the slot.'
  if (value.code === '42501') return 'Sign in with the correct schedule account to continue.'
  if (value.code === '23514') return 'Use 09:00–19:00 WIB, in 15-minute increments.'
  return 'Could not save the schedule. Please try again.'
}
