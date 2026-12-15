import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDays, monthWeeks, slotIsPast } from '../src/lib/muc-schedule.ts'

test('month weeks include spillover dates and preserve actual dates across year boundaries', () => {
  assert.equal(monthWeeks('2026-12')[0], '2026-11-30')
  assert.equal(monthWeeks('2026-12').at(-1), '2026-12-28')
  assert.equal(monthWeeks('2026-11').length, 6)
  assert.equal(addDays('2026-12-28', 6), '2027-01-03')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
})
test('a slot stops accepting bookings at its actual start time', () => {
  assert.equal(slotIsPast({ date: '2026-12-15', start: 600 }, '2026-12-15', 599), false)
  assert.equal(slotIsPast({ date: '2026-12-15', start: 600 }, '2026-12-15', 600), true)
  assert.equal(slotIsPast({ date: '2026-12-14', start: 600 }, '2026-12-15', 540), true)
})
