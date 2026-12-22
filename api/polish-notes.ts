import type { IncomingMessage, ServerResponse } from 'node:http'
import { geminiNotes } from '../server/gemini.ts'

export const maxDuration = 40

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  function error(status: number, message: string) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ error: message }))
  }
  if (req.method !== 'POST') return error(405, 'POST required.')
  if (!req.headers.authorization?.startsWith('Bearer ')) return error(401, 'Sign in to use Polish Notes.')
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return error(503, 'The notes service is not configured.')
  try {
    const management = process.env.VITE_TEACHER_MANAGEMENT_ENABLED === 'true'
    const access = await fetch(url + '/rest/v1/rpc/' + (management ? 'muc_management_identity' : 'muc_is_trainer'), {
      method: 'POST',
      headers: { apikey: key, Authorization: req.headers.authorization, 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(5000),
    })
    const identity = access.ok ? await access.json() : null
    if (management ? !(identity && typeof identity==='object' && 'role' in identity && identity.role==='coordinator') : identity !== true) return error(403, 'Sign in with a coordinator account to use Polish Notes.')
  } catch { return error(503, 'Could not verify your session. Please try again.') }
  return geminiNotes(process.env.GEMINI_API_KEY ?? '')(req, res)
}
