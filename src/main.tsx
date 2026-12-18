import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { Portal } from './features/portal'
import { supabase } from './lib/supabase'
import { brand } from './lib/brand'
import { SmoothScrolling } from './components/smooth-scrolling'
import { PrivacyPolicy } from './features/privacy-policy'

for (const key of ['blue', 'navy', 'ink', 'muted', 'light', 'border'] as const) {
  document.documentElement.style.setProperty('--brand-' + key, '#' + brand[key])
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SmoothScrolling />
    {window.location.pathname.replace(/\/$/, '') === '/privacy' ? <PrivacyPolicy /> : supabase ? <Portal client={supabase} /> : import.meta.env.DEV
      ? <App />
      : <main className="main-content"><p role="alert">MUC is not configured.</p></main>}
  </StrictMode>,
)
