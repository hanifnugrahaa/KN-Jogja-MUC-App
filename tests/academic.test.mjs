import assert from 'node:assert/strict'
import { test } from 'node:test'
import { academicStateLabel, moduleSchema, monthRange, readiness, readAcademicRows } from '../src/lib/academic.ts'
import { whatsappLink } from '../src/lib/whatsapp.ts'
import { moduleAgeOptions, normalizeModuleAge } from '../src/lib/module-ages.ts'

test('academic status display preserves domain meanings and handles unfamiliar server states', () => {
  assert.equal(academicStateLabel('no_show'), 'No students attended')
  assert.equal(academicStateLabel('in_progress'), 'In progress')
  assert.equal(academicStateLabel('awaiting_review'), 'Awaiting review')
})

test('module ages use the corrected LK and JK bands, including HC', () => {
  const module = { id: '55000000-0000-4000-8000-000000000001', name: 'HC AI Fitness Lab', track: 'JK', active: true }
  for (const age_range of ['4-6', '6-8', '8-12', '12-16']) assert.equal(moduleSchema.parse({ ...module, age_range }).age_range, age_range)
  assert.equal(moduleSchema.safeParse({ ...module, age_range: '9-15' }).success, false)
  assert.deepEqual(moduleAgeOptions('LK').map(([age]) => age), ['4-6', '6-8'])
  assert.deepEqual(moduleAgeOptions('JK').map(([age]) => age), ['8-12', '12-16'])
  assert.equal(normalizeModuleAge('Robot', '4-7'), '6-8')
  assert.equal(normalizeModuleAge('Coding Stories', '4-7'), '4-6')
  assert.equal(normalizeModuleAge('HC Little Champions', '4-7'), '4-6')
  assert.equal(normalizeModuleAge('HC Air App Inventor', '8-11'), '8-12')
  assert.equal(normalizeModuleAge('Python: First', '13-17'), '12-16')
})

test('WhatsApp links normalize Indonesian mobile numbers and reject malformed contacts', () => {
  for (const value of ['0812-3456-7890', '81234567890', '+62 812 3456 7890', '6281234567890']) {
    assert.equal(whatsappLink(value), 'https://wa.me/6281234567890')
  }
  assert.equal(whatsappLink('+44 7700 900123'), 'https://wa.me/447700900123')
  for (const value of ['', '123', '00000000000', '+081234567890', '0812 / 0813', 'call 081234567890', '1234567890123456', 'javascript:alert(1)', '081234567890?text=hello']) {
    assert.equal(whatsappLink(value), null)
  }
})

test('readiness requires the complete interval and includes facilitator assignments', () => {
  const data = { sessions: [], availability: [
    { teacher_id: 'teacher', available_date: '2026-12-09', start_minute: 540, end_minute: 600, confirmed: true },
    { teacher_id: 'teacher', available_date: '2026-12-09', start_minute: 600, end_minute: 660, confirmed: true },
  ] }
  assert.equal(readiness('teacher', '2026-12-09', 540, 660, data), 'Ready')
  assert.equal(readiness('teacher', '2026-12-09', 540, 675, data), 'Unavailable')
  assert.equal(readiness('teacher', '2026-12-10', 540, 600, data), 'Not confirmed')
  data.sessions.push({ teacher_id: 'other', facilitator_id: 'teacher', session_date: '2026-12-09', state: 'scheduled', start_minute: 600, end_minute: 660 })
  assert.equal(readiness('teacher', '2026-12-09', 540, 600, data), 'Ready')
  assert.equal(readiness('teacher', '2026-12-09', 600, 660, data), 'Busy')
  data.sessions[0].state = 'cancelled'
  assert.equal(readiness('teacher', '2026-12-09', 600, 660, data), 'Ready')
  data.availability.forEach((window) => { window.confirmed = false })
  assert.equal(readiness('teacher', '2026-12-09', 540, 600, data), 'Unavailable')
})

test('month boundaries include leap years', () => {
  assert.deepEqual(monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' })
  assert.deepEqual(monthRange('2026-12'), { from: '2026-12-01', to: '2026-12-31' })
})

test('academic queries retrieve every page and reject invalid persisted rows', async () => {
  const { z } = await import('zod')
  const rows = Array.from({ length: 1001 }, (_, id) => ({ id }))
  const query = { select() { return this }, order() { return this }, range(from, to) { return Promise.resolve({ data: rows.slice(from, to + 1), error: null }) } }
  const client = { from: () => query }
  assert.equal((await readAcademicRows(client, 'fixture', z.object({ id: z.number() }))).length, 1001)
  await assert.rejects(() => readAcademicRows(client, 'fixture', z.object({ id: z.string() })))
})
