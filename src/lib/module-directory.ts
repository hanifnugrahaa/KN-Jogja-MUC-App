import type { SupabaseClient } from '@supabase/supabase-js'
import { moduleSchema, readAcademicRows } from './academic'
import { loadDirectory } from './storage'
import type { DirectoryEntry } from './storage'

export type ModuleDirectoryEntry = DirectoryEntry & { id?: string; track?: 'JK' | 'LK' }

export async function syncBrowserModules(client: SupabaseClient) {
  // Only migrate an explicit browser catalog, never seed defaults over the shared catalog.
  if (localStorage.getItem('koding-next-muc-modules-v1') === null) return
  const { data, error } = await client.auth.getSession()
  if (error || !data.session) throw new Error('Sign in to load the shared module directory.')
  const key = 'koding-next-muc-modules-cloud-v1:' + data.session.user.id
  if (localStorage.getItem(key)) return
  const response = await client.rpc('muc_sync_browser_modules', { entries: loadDirectory('module') })
  if (response.error) throw response.error
  localStorage.setItem(key, 'synced')
}

export async function loadCloudModules(client: SupabaseClient, signal?: AbortSignal): Promise<ModuleDirectoryEntry[]> {
  const rows = await readAcademicRows(client, 'muc_modules', moduleSchema, { signal })
  return rows.filter((row) => row.active).map((row) => ({ id: row.id, name: row.name, age: row.age_range ?? undefined, track: row.track ?? undefined }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
