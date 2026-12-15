import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { scheduleCatalogSchema, scheduleRequestSchema, scheduleSlotSchema } from './muc-schedule'
import type { ScheduleCatalog, ScheduleRequest, ScheduleSlot } from './muc-schedule'

export function useMucSchedule(client: SupabaseClient, from: string, to: string) {
  const [slots, setSlots] = useState<ScheduleSlot[]>([])
  const [catalog, setCatalog] = useState<ScheduleCatalog>({ teachers: [], modules: [] })
  const [requests, setRequests] = useState<ScheduleRequest[]>([])
  const [role, setRole] = useState<'public' | 'teacher' | 'coordinator'>('public')
  const [authReady, setAuthReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [connected, setConnected] = useState(false)
  const [revision, setRevision] = useState(0)
  const [authRevision, setAuthRevision] = useState(0)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      if (!session) { setRole('public'); setCatalog({ teachers: [], modules: [] }); setRequests([]) }
      setAuthRevision((value) => value + 1)
    })
    return () => data.subscription.unsubscribe()
  }, [client])
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const session = await client.auth.getSession()
        if (session.error) throw session.error
        let nextRole: typeof role = 'public'
        if (session.data.session) {
          const identity = await client.rpc('muc_schedule_identity').abortSignal(controller.signal)
          if (identity.error) throw identity.error
          if (identity.data.coordinator) nextRole = 'coordinator'
          else if (identity.data.editor) nextRole = 'teacher'
        }
        const [publicData, protectedData, requestData] = await Promise.all([
          client.rpc('muc_schedule_view', { from_date: from, to_date: to }).abortSignal(controller.signal),
          nextRole !== 'public' ? client.rpc('muc_schedule_catalog').abortSignal(controller.signal) : null,
          nextRole !== 'public' ? client.rpc('muc_schedule_requests').abortSignal(controller.signal) : null,
        ])
        if (publicData.error) throw publicData.error
        if (protectedData?.error) throw protectedData.error
        if (requestData?.error) throw requestData.error
        const rows = z.array(scheduleSlotSchema).parse(publicData.data.slots)
        const nextCatalog = protectedData ? scheduleCatalogSchema.parse(protectedData.data) : { teachers: [], modules: [] }
        const nextRequests = requestData ? z.array(scheduleRequestSchema).parse(requestData.data) : []
        if (controller.signal.aborted) return
        setSlots(rows); setCatalog(nextCatalog); setRequests(nextRequests); setRole(nextRole); setAuthReady(true); setLoading(false); setError('')
      } catch {
        if (!controller.signal.aborted) { setError('Could not load MUC Schedule. Please retry.'); setLoading(false) }
      }
    }
    void load()
    return () => controller.abort()
  }, [client, from, to, revision, authRevision])
  useEffect(() => {
    let disposed = false
    let timer: number
    const reload = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { if (!disposed) refresh() }, 100) }
    const channel = client.channel('muc:booking-schedule')
      .on('broadcast', { event: 'changed' }, reload)
      .subscribe((status) => { if (disposed) return; setConnected(status === 'SUBSCRIBED'); if (status === 'SUBSCRIBED') reload() })
    const visible = () => { if (document.visibilityState === 'visible') reload() }
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('online', reload)
    // A bounded fallback keeps anonymous viewers current if Broadcast is unavailable.
    const fallback = window.setInterval(visible, 30_000)
    return () => {
      disposed = true
      window.clearTimeout(timer); window.clearInterval(fallback)
      document.removeEventListener('visibilitychange', visible); window.removeEventListener('online', reload)
      void client.removeChannel(channel)
    }
  }, [client, refresh])
  return { slots, catalog, requests, role, authReady, loading, error, connected, refresh }
}
