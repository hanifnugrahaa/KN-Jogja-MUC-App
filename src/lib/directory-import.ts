import { z } from 'zod'
import { moduleAges } from './module-ages.ts'

export type ImportDirectory = 'students' | 'teachers' | 'modules'
export type ImportField = { key: string; required?: boolean; example: string; description: string }
export const importFields: Record<ImportDirectory, ImportField[]> = {
  students: [
    { key: 'student_name', required: true, example: 'Andi Pratama', description: 'Full student name, up to 120 characters.' },
    { key: 'parent_name', example: 'Budi Pratama', description: 'Optional parent or guardian name.' },
    { key: 'phone', example: '081234567890', description: 'Optional contact, stored as text to preserve leading zeros.' },
    { key: 'active', example: 'true', description: 'true / false or active / archived. Blank defaults to true.' },
  ],
  teachers: [
    { key: 'teacher_name', required: true, example: 'Mr Hanif', description: 'Teacher name including the preferred title.' },
    { key: 'employment_type', required: true, example: 'full_time', description: 'part_time or full_time.' },
    { key: 'email', example: 'teacher@kodingnext.com', description: 'Optional unique login email. No invitation is sent.' },
    { key: 'active', example: 'true', description: 'true / false or active / archived. Blank defaults to true.' },
  ],
  modules: [
    { key: 'module_name', required: true, example: 'Computer Programming', description: 'Module name. Use age_range for the age band.' },
    { key: 'category', required: true, example: 'LK', description: 'JK or LK.' },
    { key: 'age_range', example: '4-6', description: 'LK: 4-6 or 6-8. JK: 8-12 or 12-16. Optional; blank leaves age unspecified.' },
    { key: 'active', example: 'true', description: 'true / false or active / archived. Blank defaults to true.' },
  ],
}

export const directoryName = z.string().trim().min(1, 'Name is required.').max(120, 'Name must be at most 120 characters.')
  .regex(/\p{L}/u, 'Name must contain letters; time values are not names.')
  .refine((value) => ![...value].some((character) => character.charCodeAt(0) < 32), 'Use one name per row.')
const base = { name: directoryName, active: z.boolean() }
const schemas = {
  students: z.object({ ...base, parent_name: z.string().max(120), phone: z.string().max(40) }),
  teachers: z.object({ ...base, employment_type: z.enum(['part_time', 'full_time']), email: z.email().max(254).nullable() }),
  modules: z.object({ ...base, track: z.enum(['JK', 'LK']), age_range: z.enum(moduleAges).nullable() })
    .refine((entry) => !entry.age_range || (entry.track === 'LK' ? ['4-6', '6-8'] : ['8-12', '12-16']).includes(entry.age_range), 'Age range must match the JK/LK category.'),
}
export type ImportEntry = z.infer<(typeof schemas)[ImportDirectory]>
export type ImportRow = { row: number; name: string; status: 'ready' | 'skip' | 'error'; message: string; entry?: ImportEntry }
export const normalizedName = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()

export function validateDirectoryImport(directory: ImportDirectory, matrix: unknown[][],
  existing: { name: string; email?: string | null }[]): ImportRow[] {
  if (!matrix.length) throw new Error('This sheet is empty.')
  const headers = matrix[0].map((value) => String(value ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, '_'))
  const fields = importFields[directory]
  if (new Set(headers.filter(Boolean)).size !== headers.filter(Boolean).length) throw new Error('Duplicate column headers. Use each header once.')
  for (const field of fields) if (field.required && !headers.includes(field.key)) throw new Error('Missing required column: ' + field.key)
  const unknown = headers.filter((header) => header && !fields.some((field) => field.key === header))
  if (unknown.length) throw new Error('Unknown columns: ' + unknown.join(', ') + '. Use the template for ' + directory + '.')
  const rows = matrix.slice(1).map((cells, index) => ({ cells, row: index + 2 }))
    .filter(({ cells }) => cells.some((value) => value !== null && value !== undefined && String(value).trim() !== ''))
  if (!rows.length || rows.length > 1000) throw new Error('Use between 1 and 1,000 non-empty data rows per import.')
  const names = new Set(existing.map((entry) => normalizedName(entry.name)))
  const emails = new Set(existing.flatMap((entry) => entry.email ? [entry.email.trim().toLowerCase()] : []))
  const fileNames = new Map<string, number[]>()
  const fileEmails = new Map<string, number[]>()
  const result: ImportRow[] = rows.map(({ cells, row }) => {
    const text = (key: string) => {
      const value = cells[headers.indexOf(key)]
      if (value === null || value === undefined) return ''
      if (typeof value !== 'string') throw new Error(key + ': format the cell as text.')
      return value.trim()
    }
    let name = ''
    try {
      name = text(directory === 'students' ? 'student_name' : directory === 'teachers' ? 'teacher_name' : 'module_name')
      if (cells.some((value, index) => !headers[index] && value !== null && value !== undefined && String(value).trim() !== '')) throw new Error('Data found in a column without a header.')
      const rawActive = cells[headers.indexOf('active')]
      const status = String(rawActive ?? '').trim().toLowerCase()
      if (!['', 'true', 'false', 'active', 'archived', '1', '0'].includes(status)) throw new Error('active: use true / false or active / archived.')
      const values = { name: name.replace(/\s+/g, ' '), active: !['false', 'archived', '0'].includes(status) }
      const entry = schemas[directory].parse(directory === 'students' ? { ...values, parent_name: text('parent_name'), phone: text('phone') }
        : directory === 'teachers' ? { ...values, employment_type: text('employment_type').toLowerCase(), email: text('email').toLowerCase() || null }
          : { ...values, track: text('category').toUpperCase(), age_range: text('age_range') || null })
      const key = normalizedName(entry.name)
      fileNames.set(key, [...(fileNames.get(key) ?? []), row])
      if (names.has(key)) return { row, name, entry, status: 'skip', message: 'Existing name — skipped. Use Edit to update or distinguish a different person.' }
      if ('email' in entry && entry.email) {
        if (emails.has(entry.email)) throw new Error('This login email belongs to an existing teacher.')
        fileEmails.set(entry.email, [...(fileEmails.get(entry.email) ?? []), row])
      }
      return { row, name, entry, status: 'ready', message: 'New record' }
    } catch (error) {
      return { row, name, status: 'error', message: error instanceof z.ZodError
        ? error.issues.map((issue) => issue.path.join('.') + ': ' + issue.message).join(' ') : error instanceof Error ? error.message : 'Invalid row.' }
    }
  })
  for (const group of [...fileNames.values(), ...fileEmails.values()]) {
    if (group.length > 1) for (const row of result) if (group.includes(row.row)) {
      row.status = 'error'; row.message = 'Duplicate name or email in file, rows ' + group.join(', ') + '. Keep one row or distinguish the names.'
    }
  }
  return result
}
