import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { moduleAges, legacyModuleAges, normalizeModuleAge } from './module-ages.ts'

export const activityKinds = ['Regular', 'MU', 'CU', 'Trial', 'Training', 'MUC', 'CC', 'HC'] as const
export const academicViews = ['daily', 'attendance', 'availability', 'parttime', 'directory'] as const
export type AcademicView = typeof academicViews[number]
export const academicLabels: Record<AcademicView, string> = {
  daily: 'Daily Schedule', attendance: 'Attendance', availability: 'Teacher Availability',
  parttime: 'Part-time Recap', directory: 'Academic Directory',
}
export const teacherSchema = z.object({ id: z.uuid(), name: z.string(), email: z.string().nullable(), active: z.boolean(), employment_type: z.enum(['part_time', 'full_time', 'unspecified']) })
export const moduleSchema = z.object({ id: z.uuid(), name: z.string(), track: z.enum(['JK', 'LK']).nullable(), age_range: z.enum([...moduleAges, ...legacyModuleAges]).nullable().optional(), active: z.boolean() })
  .transform((module) => ({ ...module, age_range: normalizeModuleAge(module.name, module.age_range) ?? null }))
export const studentSchema = z.object({ id: z.uuid(), name: z.string(), parent_name: z.string(), phone: z.string(), active: z.boolean() })
export const enrollmentSchema = z.object({
  id: z.uuid(), schedule_id: z.uuid().nullable(), student_id: z.uuid(), module_id: z.uuid(), term: z.string(), active: z.boolean(),
})
export const sessionSchema = z.object({
  id: z.uuid(), revision: z.uuid(), session_date: z.iso.date(), schedule_id: z.uuid().nullable(),
  teacher_id: z.uuid(), teacher_name: z.string(), facilitator_id: z.uuid().nullable(),
  module_id: z.uuid(), module_name: z.string(), track: z.enum(['JK', 'LK']).nullable(),
  room: z.enum(['pink', 'purple', 'yellow', 'blue']).nullable(), start_minute: z.number(), end_minute: z.number(),
  term: z.string(), lesson_number: z.number().nullable(), kind: z.enum(activityKinds),
  state: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled', 'no_show']),
  actual_minutes: z.number().nullable(), activity_attended: z.boolean(), notes: z.string(),
  cancellation_reason: z.string(), compensation_state: z.enum(['pending', 'approved', 'declined']),
  compensation_rupiah: z.number().nullable(), started_at: z.string().nullable(),
  completed_at: z.string().nullable(), cancelled_at: z.string().nullable(), updated_at: z.string(),
})
export const attendanceSchema = z.object({
  id: z.uuid(), session_id: z.uuid(), student_id: z.uuid(), student_name: z.string(),
  enrollment_id: z.uuid().nullable(), lesson_number: z.number().nullable(),
  mode: z.enum(['Regular', 'MU', 'CU', 'Trial', 'CC', 'HC']),
  presence: z.enum(['pending', 'present', 'absent', 'excused']), recorded_at: z.string().nullable(),
})
export const availabilitySchema = z.object({
  id: z.uuid(), teacher_id: z.uuid(), available_date: z.iso.date(),
  start_minute: z.number(), end_minute: z.number(), confirmed: z.boolean(),
})
export const activitySchema = z.object({
  session_id: z.uuid(), session_date: z.iso.date(), teacher_id: z.uuid(), teacher_name: z.string(),
  employment_type: z.enum(['part_time', 'full_time', 'unspecified']),
  module_name: z.string(), term: z.string(), kind: z.enum(activityKinds), state: z.string(), track: z.string().nullable(),
  category: z.string(), classes: z.number(), minutes: z.number(), cancellation: z.boolean(), needs_review: z.boolean(),
  compensation_state: z.enum(['pending', 'approved', 'declined']), compensation_rupiah: z.number().nullable(),
})
export type Teacher = z.infer<typeof teacherSchema>
export type Module = z.infer<typeof moduleSchema>
export type Student = z.infer<typeof studentSchema>
export type Enrollment = z.infer<typeof enrollmentSchema>
export type Session = z.infer<typeof sessionSchema>
export type Attendance = z.infer<typeof attendanceSchema>
export type Availability = z.infer<typeof availabilitySchema>
export type Activity = z.infer<typeof activitySchema>
export type AcademicData = {
  teachers: Teacher[]; modules: Module[]; students: Student[]; enrollments: Enrollment[]
  sessions: Session[]; attendance: Attendance[]; availability: Availability[]; activities: Activity[]
}
export const emptyAcademicData: AcademicData = {
  teachers: [], modules: [], students: [], enrollments: [], sessions: [], attendance: [], availability: [], activities: [],
}

export function jakartaDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}
export function monthRange(month: string) {
  const [year, value] = month.split('-').map(Number)
  return { from: month + '-01', to: month + '-' + new Date(Date.UTC(year, value, 0)).getUTCDate() }
}
export function readiness(teacher: string, date: string, start: number, end: number, data: Pick<AcademicData, 'availability' | 'sessions'>) {
  if (data.sessions.some((session) => (session.teacher_id === teacher || session.facilitator_id === teacher) && session.session_date === date &&
    !['cancelled', 'no_show'].includes(session.state) && session.start_minute < end && start < session.end_minute)) return 'Busy'
  const submitted = data.availability.filter((window) => window.teacher_id === teacher && window.available_date === date)
  if (!submitted.length) return 'Not confirmed'
  const windows = submitted.filter((window) => window.confirmed)
    .sort((a, b) => a.start_minute - b.start_minute)
  let coveredUntil = start
  for (const window of windows) {
    if (window.start_minute > coveredUntil) break
    coveredUntil = Math.max(coveredUntil, window.end_minute)
    if (coveredUntil >= end) return 'Ready'
  }
  return 'Unavailable'
}
export function sessionLabel(session: Session, today: string, minute: number) {
  if (session.state === 'scheduled' && (session.session_date < today ||
    (session.session_date === today && session.end_minute <= minute))) return 'Attendance pending'
  if (session.state === 'in_progress' && (session.session_date < today ||
    (session.session_date === today && session.end_minute <= minute))) return 'Completion pending'
  return academicStateLabel(session.state)
}
export function academicStateLabel(state: string) {
  const labels: Record<string, string> = { scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No students attended', pending: 'Pending', approved: 'Approved', declined: 'Declined' }
  return labels[state] ?? state.replaceAll('_', ' ').replace(/^\w/, (letter) => letter.toUpperCase())
}
export function academicError(error: unknown) {
  const failure = error as { code?: string; message?: string }
  if (failure.code === '23P01') return 'This time overlaps an existing room booking, teacher assignment, or availability window.'
  if (failure.code === '23505') return 'This record already exists. A student can complete each enrollment lesson once.'
  if (failure.code === '42501') return 'Your account does not have access to this action.'
  if (failure.code === 'P0001' && failure.message) return failure.message
  return 'Could not save changes. Check your connection and try again.'
}
export async function readAcademicRows<T>(client: SupabaseClient, table: string, schema: z.ZodType<T>,
  options: { dateColumn?: string; from?: string; to?: string; signal?: AbortSignal; order?: string } = {}): Promise<T[]> {
  const rows: T[] = []
  for (let offset = 0; ; offset += 500) {
    let query = client.from(table).select('*').order(options.order ?? 'id').range(offset, offset + 499)
    if (options.dateColumn && options.from && options.to) query = query.gte(options.dateColumn, options.from).lte(options.dateColumn, options.to)
    if (options.signal) query = query.abortSignal(options.signal)
    const result = await query
    if (result.error) throw result.error
    const page = z.array(schema).parse(result.data)
    rows.push(...page)
    if (page.length < 500) return rows
  }
}
