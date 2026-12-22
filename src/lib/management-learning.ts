import { z } from 'zod'

export const curriculumSchema = z.enum(['regular', 'hc', 'general'])
export const learningCatalogSchema = z.array(z.object({
  id: z.uuid(), name: z.string(), age: z.string().nullable(), category: curriculumSchema.nullable(), version:z.number().nullable().optional(),
  units: z.array(z.object({
    id: z.uuid(), code: z.string(), group: z.string().nullable(), qualified: z.boolean(),
    group_status: z.string().nullable(), assignment_id: z.uuid().nullable(), assignment_month: z.string().nullable(),
    assignment_state: z.enum(['open', 'completed']).nullable(), learning_status: z.string(),
  })),
}))
export const monthlyTasksSchema = z.array(z.object({
  id: z.uuid(), revision: z.number().int().positive(), module: z.string(), unit: z.string(),
  group: z.string().nullable(), original_month: z.string(), current_month: z.string(),
  version_id: z.uuid(), booking_start: z.string().nullable(), muc_status: z.string(), revision_required: z.boolean(), state: z.enum(['open', 'completed']), qualified: z.boolean(),
  learning_status: z.string(), task_status: z.enum(['Open', 'Completed','Paused']), task_completed_at: z.string().nullable(), carry_over_reason: z.string().nullable(),
}))
export type LearningModule = z.infer<typeof learningCatalogSchema>[number]
export type MonthlyTask = z.infer<typeof monthlyTasksSchema>[number]
export function currentManagementMonth() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).format(new Date())
}
export function isAssignable(unit: LearningModule['units'][number]) {
  return !unit.qualified && unit.assignment_id === null
}
