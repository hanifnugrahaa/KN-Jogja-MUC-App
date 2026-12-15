import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classSchema, dragSlot, jakartaTime, scheduledAt } from '../src/lib/weekly-schedule.ts'

const slot = { room: 'pink', start_minute: 600, end_minute: 660 }

test('Jakarta midnight rolls to the next weekday and adjacent classes do not run together', () => {
  assert.deepEqual(jakartaTime(new Date('2026-11-29T16:59:00Z')), { weekday: 7, minute: 1439 })
  assert.deepEqual(jakartaTime(new Date('2026-11-29T17:00:00Z')), { weekday: 1, minute: 0 })
  assert.equal(scheduledAt(slot, 600), true)
  assert.equal(scheduledAt(slot, 659), true)
  assert.equal(scheduledAt(slot, 660), false)
})

test('drag across rooms preserves duration and resizing clamps to the schedule', () => {
  assert.deepEqual(dragSlot('move', slot, 600, 'blue'), { room: 'blue', start_minute: 1080, end_minute: 1140 })
  assert.deepEqual(dragSlot('create', { ...slot, end_minute: 615 }, -30, 'yellow'), { ...slot, start_minute: 570, end_minute: 615 })
  assert.equal(dragSlot('start', slot, 120, 'pink').start_minute, 645)
  assert.equal(dragSlot('end', slot, -120, 'pink').end_minute, 615)
})

test('manual edits enforce quarter hours and preserve student names', () => {
  const details = { ...slot, weekday: 1, teacher: 'Mr Ahsan', module: 'Scratch', term: '2A', lesson: '', status: 'MU', students: ['  Siswa A  '] }
  assert.deepEqual(classSchema.parse(details).students, ['Siswa A'])
  assert.equal(classSchema.safeParse({ ...details, end_minute: 600 }).success, false)
  assert.equal(classSchema.safeParse({ ...details, start_minute: 602 }).success, false)
})
