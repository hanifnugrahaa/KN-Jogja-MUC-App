import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { Portal } from './features/portal'
import { supabase } from './lib/supabase'
import { brand } from './lib/brand'
import { SmoothScrolling } from './components/smooth-scrolling'
import { ManagementPortal } from './features/management-portal'
import { createManagementClient, managementPath } from './lib/management-access'
import { PrivacyPolicy } from './features/privacy-policy'

for (const key of ['blue', 'navy', 'ink', 'muted', 'light', 'border'] as const) {
  document.documentElement.style.setProperty('--brand-' + key, '#' + brand[key])
}

const managementEnabled = import.meta.env.VITE_TEACHER_MANAGEMENT_ENABLED === 'true'
const pathname = window.location.pathname.replace(/\/$/, '')
if (managementEnabled && pathname === '/trainer') window.location.replace(managementPath)
const managementRoute = pathname === managementPath || (managementEnabled && pathname === '/trainer')
const managementClient = managementRoute && managementEnabled ? createManagementClient() : null
const privacyRoute = window.location.pathname.replace(/\/$/, '') === '/privacy'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SmoothScrolling />
    {privacyRoute ? <PrivacyPolicy /> : managementRoute ? managementClient
      ? <ManagementPortal client={managementClient} />
      : <main className="main-content"><h1>Teacher Management is unavailable</h1><a href="/">Back to MUC Result</a></main>
      : supabase ? <Portal client={supabase} /> : import.meta.env.DEV
      ? <App />
      : <main className="main-content"><p role="alert">MUC is not configured.</p></main>}
  </StrictMode>,
)
