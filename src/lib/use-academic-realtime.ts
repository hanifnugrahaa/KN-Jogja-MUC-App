import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'

const closingChannels = new WeakMap<SupabaseClient, Promise<void>>()

export function useAcademicRealtime(client: SupabaseClient, refresh: () => void) {
  const callback = useRef(refresh)
  useEffect(() => { callback.current = refresh }, [refresh])
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    let disposed = false
    let timer: number
    function reload() {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => { if (!disposed) callback.current() }, 80)
    }
    let channel: RealtimeChannel | undefined
    async function connect() {
      await closingChannels.get(client)
      await client.realtime.setAuth()
      if (disposed) return
      channel = client.channel('muc:academic', { config: { private: true } })
        .on('broadcast', { event: 'changed' }, reload)
      channel.subscribe((status) => {
        if (disposed) return
        setConnected(status === 'SUBSCRIBED')
        if (status === 'SUBSCRIBED') reload()
      })
    }
    void connect().catch(() => { if (!disposed) setConnected(false) })
    const onReturn = () => { if (document.visibilityState === 'visible') reload() }
    window.addEventListener('online', reload)
    document.addEventListener('visibilitychange', onReturn)
    const fallback = window.setInterval(onReturn, 30_000)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.clearInterval(fallback)
      window.removeEventListener('online', reload)
      document.removeEventListener('visibilitychange', onReturn)
      if (channel) closingChannels.set(client, client.removeChannel(channel).then(() => undefined))
    }
  }, [client])
  return connected
}
