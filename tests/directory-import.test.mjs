import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateDirectoryImport } from '../src/lib/directory-import.ts'

test('student import rejects time fragments and keeps text phone numbers intact', () => {
  const rows = validateDirectoryImport('students', [
    ['student_name', 'phone', 'active'], ['Andi Pratama', '081234567890', 'true'],
    ['00', '', ''], ['00-14.00', '', ''], ['Budi', 8123456789, ''], ['Citra', '', 'archived'],
  ], [])
  assert.deepEqual(rows.map(row => row.status), ['ready', 'error', 'error', 'error', 'ready'])
  assert.equal(rows[0].entry.phone, '081234567890')
  assert.equal(rows[4].entry.active, false)
})

test('duplicate names are flagged across file and existing identities are never overwritten', () => {
  const rows = validateDirectoryImport('students', [['Student Name'], ['Andi Pratama'], ['  ANDI   PRATAMA '], ['Budi Santoso']], [{ name: 'BUDI SANTOSO' }])
  assert.deepEqual(rows.map(row => row.status), ['error', 'error', 'skip'])
  const distinct = validateDirectoryImport('students', [['student_name'], ['Hassan Maliq'], ['Hussein Maliq']], [])
  assert.deepEqual(distinct.map(row => row.status), ['ready', 'ready'])
})

test('headers, limits, blank rows and unsupported statuses are checked with source row numbers', () => {
  assert.throws(() => validateDirectoryImport('students', [['name'], ['Andi']], []), /Missing required/)
  assert.throws(() => validateDirectoryImport('students', [['student_name', 'notes'], ['Andi', '']], []), /Unknown columns/)
  assert.throws(() => validateDirectoryImport('students', [['student_name', 'Student Name']], []), /Duplicate column/)
  assert.throws(() => validateDirectoryImport('students', [['student_name'], ...Array.from({ length: 1001 }, () => ['Andi'])], []), /1,000/)
  const rows = validateDirectoryImport('students', [['\uFEFFstudent_name', 'active'], ['', ''], ['Andi', 'maybe']], [])
  assert.equal(rows[0].row, 3)
  assert.equal(rows[0].status, 'error')
})

test('teacher and module imports validate employment, email uniqueness and JK/LK category', () => {
  const teachers = validateDirectoryImport('teachers', [
    ['teacher_name', 'employment_type', 'email'], ['Mr A', 'part_time', 'a@example.com'], ['Ms B', 'full_time', 'a@example.com'],
    ['Ms C', 'full_time', 'taken@example.com'], ['Mr D', '', ''], ['Mr E', 'full_time', ''],
  ], [{ name: 'Existing', email: 'taken@example.com' }])
  assert.deepEqual(teachers.map(row => row.status), ['error', 'error', 'error', 'error', 'ready'])
  const modules = validateDirectoryImport('modules', [['module_name', 'category'], ['LK Robots', 'lk'], ['JK Agents', 'JK'], ['Unknown', 'XX']], [])
  assert.deepEqual(modules.map(row => row.status), ['ready', 'ready', 'error'])
  assert.equal(modules[0].entry.track, 'LK')
  const ages = validateDirectoryImport('modules', [['module_name', 'category', 'age_range'], ['Robot', 'LK', '6-8'], ['Python', 'JK', '12-16'], ['Mismatch', 'LK', '12-16'], ['Obsolete', 'JK', '13-17']], [])
  assert.deepEqual(ages.map(row => row.status), ['ready', 'ready', 'error', 'error'])
  assert.equal(ages[0].entry.age_range, '6-8')
})
