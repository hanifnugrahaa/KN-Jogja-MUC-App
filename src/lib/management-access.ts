import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'

export const managementPath = '/teacher-management'
export const managementMenus = {
  'monthly-task': 'Monthly Task',
  'module-tracking': 'Module Tracking',
  schedule: 'Schedule',
  'my-evaluations': 'My Evaluations',
  'activity-recap': 'Activity Recap',
} as const
const menuKeys = Object.keys(managementMenus) as [keyof typeof managementMenus, ...(keyof typeof managementMenus)[]]
export const menuSchema = z.enum(menuKeys)
export type ManagementMenu = z.infer<typeof menuSchema>

export const managementIdentitySchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('coordinator'), name: z.string(), email: z.string() }),
  z.object({ role: z.literal('teacher'), teacher_id: z.uuid(), name: z.string(), menus: z.array(menuSchema) }),
  z.object({ role: z.literal('activation_required') }),
  z.object({ role: z.literal('google_required') }),
  z.object({ role: z.literal('inactive') }),
])
export type ManagementIdentity = z.infer<typeof managementIdentitySchema>
export const activationRosterSchema = z.array(z.object({
  id: z.uuid(),
  name: z.string(),
  linked: z.boolean(),
}))
export const accountRosterSchema = z.array(activationRosterSchema.element.extend({
  email: z.string().nullable(),
  has_code: z.boolean(),
  active: z.boolean(),
  menus: z.array(menuSchema),
}))

export function createManagementClient() {
  const url = import.meta.env.VITE_SUPABASE_URL
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
  return url && key ? createClient(url, key, {
    auth: { flowType: 'pkce', storageKey: 'kn-teacher-management-auth' },
  }) : null
}
