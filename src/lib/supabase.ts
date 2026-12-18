import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

const isManagementRoute = window.location.pathname.replace(/\/$/, '') === '/teacher-management'
export const supabase = url && publishableKey ? createClient(url, publishableKey, {
  auth: { detectSessionInUrl: !isManagementRoute },
}) : null
