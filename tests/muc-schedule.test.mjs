import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDays, monthWeeks, scheduleDateLabel, scheduleWeekLabel, scheduleSlotDefault, slotIsPast } from '../src/lib/muc-schedule.ts'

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
test('calendar summaries show human dates and both years when a week crosses New Year', () => {
  assert.equal(scheduleDateLabel('2026-12-16'), '16 Dec 2026')
  assert.equal(scheduleWeekLabel('2026-12-14'), '14 Dec – 20 Dec 2026')
  assert.equal(scheduleWeekLabel('2026-12-28'), '28 Dec 2026 – 3 Jan 2027')
})
test('new slot defaults are future quarter-hours inside opening times', () => {
  assert.deepEqual(scheduleSlotDefault('2026-12-14', '2026-12-15', 615), {date:'2026-12-15',start:630,end:690})
  assert.deepEqual(scheduleSlotDefault('2026-12-14', '2026-12-15', 1135), {date:'2026-12-16',start:600,end:660})
  assert.deepEqual(scheduleSlotDefault('2026-12-14', '2026-12-15', 1120), {date:'2026-12-15',start:1125,end:1140})
  assert.deepEqual(scheduleSlotDefault('2026-12-21', '2026-12-15', 1200), {date:'2026-12-21',start:600,end:660})
})
