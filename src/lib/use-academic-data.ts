import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  activitySchema, attendanceSchema, availabilitySchema, emptyAcademicData, enrollmentSchema, moduleSchema,
  monthRange, readAcademicRows, sessionSchema, studentSchema, teacherSchema,
} from '@/lib/academic'
import type { AcademicData } from '@/lib/academic'
import { useAcademicRealtime } from '@/lib/use-academic-realtime'

export function useAcademicData(client: SupabaseClient, month: string) {
  const [result, setResult] = useState<{ month: string; data: AcademicData }>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  const connected = useAcademicRealtime(client, refresh)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const range = monthRange(month)
        const dateOptions = { ...range, dateColumn: 'session_date', signal: controller.signal }
        const common = { signal: controller.signal }
        const [teachers, modules, students, enrollments, sessions, attendance, availability, activities] = await Promise.all([
          readAcademicRows(client, 'muc_teachers', teacherSchema, common),
          readAcademicRows(client, 'muc_modules', moduleSchema, common),
          readAcademicRows(client, 'muc_students', studentSchema, common),
          readAcademicRows(client, 'muc_enrollments', enrollmentSchema, common),
          readAcademicRows(client, 'muc_sessions', sessionSchema, dateOptions),
          readAcademicRows(client, 'muc_attendance_detail', attendanceSchema, dateOptions),
          readAcademicRows(client, 'muc_teacher_availability', availabilitySchema, { ...common, ...range, dateColumn: 'available_date' }),
          readAcademicRows(client, 'muc_teacher_activity', activitySchema, { ...dateOptions, order: 'session_id' }),
        ])
        if (controller.signal.aborted) return
        setResult({ month, data: { teachers, modules, students, enrollments, sessions, attendance, availability, activities } })
        setError('')
      } catch {
        if (!controller.signal.aborted) setError('Could not sync academic data. Your previous view is retained. Try again.')
      }
    }
    void load()
    return () => controller.abort()
  }, [client, month, revision])
  return { data: result?.month === month ? result.data : emptyAcademicData, loading: result?.month !== month, error, refresh, connected }
}
