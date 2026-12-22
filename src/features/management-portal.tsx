import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { Home, LockKeyhole, LogOut, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { brand } from '@/lib/brand'
import { accountRosterSchema, activationRosterSchema, managementIdentitySchema, managementMenus, managementPath } from '@/lib/management-access'
import type { ManagementIdentity, ManagementMenu } from '@/lib/management-access'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import './management-portal.css'
import { EvaluationHistory } from './booking-evaluation'
import { GroupSchedule } from './group-schedule'
import { ManagementLearning } from './management-learning'
import { ManagementActivities } from './management-activities'
import { ManagementRecap } from './management-recap'
import { ManagementNotifications } from './management-notifications'

type Access = Extract<ManagementIdentity, { role: 'coordinator' | 'teacher' }>
type Account = ReturnType<typeof accountRosterSchema.parse>[number]

function Gate({ title, children }: { title: string; children: ReactNode }) {
  return <main className="management-gate">
    <section className="management-brand-panel">
      <div><img src={brand.logo} alt="Koding Next" /><p>Koding Next Yogyakarta</p></div>
      <p className="management-brand-name">Teacher Management</p>
    </section>
    <div className="management-gate-content">
      <Card className="w-full max-w-lg">
        <CardHeader><h1 className="text-2xl font-bold">{title}</h1></CardHeader>
        <CardContent className="space-y-5">{children}</CardContent>
      </Card>
      <a className="management-link" href="/">MUC Result</a>
    </div>
  </main>
}

export function ManagementPortal({ client }: { client: SupabaseClient }) {
  const [session, setSession] = useState<Session | null>()
  const [snapshot, setSnapshot] = useState<{ token: string; identity: ManagementIdentity }>()
  const [failedToken, setFailedToken] = useState<string>()
  const [error, setError] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.has('error') || params.has('error_code') ? 'Google sign-in did not finish. Please try again.' : ''
  })
  const [signingIn, setSigningIn] = useState(false)
  const token = session?.access_token
  const [revision, refresh] = useState(0)
  const reload = useCallback(() => refresh((value) => value + 1), [])
  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [client])
  useEffect(() => {
    if (!token) return
    let current = true
    let request = 0
    const load = async () => {
      const sequence = ++request
      const result = await client.rpc('muc_management_identity')
      if (!current || sequence !== request) return
      const parsed = managementIdentitySchema.safeParse(result.data)
      if (result.error || !parsed.success) {
        setFailedToken(token)
        setSnapshot(undefined)
        return
      }
      setFailedToken(undefined)
      setSnapshot({ token, identity: parsed.data })
    }
    void load()
    const verify = () => { if (!document.hidden) void load() }
    window.addEventListener('focus', verify)
    const interval = window.setInterval(verify, 30_000)
    return () => {
      current = false
      window.removeEventListener('focus', verify)
      window.clearInterval(interval)
    }
  }, [client, token, revision])

  async function googleLogin() {
    setError('')
    setSigningIn(true)
    const result = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + managementPath, queryParams: { prompt: 'select_account' } },
    })
    if (result.error) {
      setSigningIn(false)
      setError('Could not start Google sign-in. Please try again.')
    }
  }
  async function signOut() {
    const result = await client.auth.signOut({ scope: 'local' })
    if (result.error) setError('Could not sign out. Please try again.')
    else {
      setSnapshot(undefined)
      setError('')
      setSigningIn(false)
    }
  }

  if (session === undefined) return <Gate title="Teacher Management"><p role="status">Checking your session…</p></Gate>
  if (!session) return <Gate title="Sign in">
    <p className="text-muted-foreground">Use your Google account to open your workspace.</p>
    {error && <p role="alert">{error}</p>}
    <Button className="w-full" disabled={signingIn} onClick={() => void googleLogin()}>{signingIn ? 'Opening Google…' : 'Continue with Google'}</Button>
  </Gate>
  if (failedToken === token) return <Gate title="Access check unavailable">
    <p role="alert">Could not verify your access. Try again or sign out.</p>
    <Button onClick={reload}>Try again</Button>{' '}
    <Button variant="outline" onClick={() => void signOut()}>Sign out</Button>
  </Gate>
  const identity = snapshot?.token === token ? snapshot?.identity : undefined
  if (!identity) return <Gate title="Teacher Management"><p role="status">Checking your access…</p></Gate>
  if (identity.role === 'google_required' || identity.role === 'inactive') return <Gate title="Access unavailable">
    <p role="alert">{identity.role === 'inactive' ? 'Your teacher profile is inactive. Contact your Coordinator Teacher.' : 'Sign in using a verified Google account to continue.'}</p>
    {error && <p role="alert">{error}</p>}
    <Button variant="outline" onClick={() => void signOut()}>Sign out</Button>
  </Gate>
  if (identity.role === 'activation_required') return <Gate title="Activate your account">
    <Activation key={session.user.id} client={client} onActivated={reload} />
    {error && <p role="alert">{error}</p>}
    <Button variant="ghost" onClick={() => void signOut()}>Sign out</Button>
  </Gate>
  return <Workspace key={identity.role === 'teacher' ? identity.teacher_id : session.user.id} client={client} identity={identity} signOut={signOut} error={error} />
}

function Activation({ client, onActivated }: { client: SupabaseClient; onActivated: () => void }) {
  const [roster, setRoster] = useState<ReturnType<typeof activationRosterSchema.parse> | null>(null)
  const [selected, setSelected] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let current = true
    void client.rpc('muc_management_roster').then((result) => {
      if (!current) return
      const parsed = activationRosterSchema.safeParse(result.data)
      if (result.error || !parsed.success) setError('Could not load teacher profiles.')
      else {
        setRoster(parsed.data)
        setSelected((previous) => parsed.data.some((profile) => profile.id === previous && !profile.linked) ? previous : '')
      }
    })
    return () => { current = false }
  }, [client, reload])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const result = await client.rpc('muc_management_activate', { target_teacher: selected, activation_code: code })
    setBusy(false)
    setCode('')
    if (result.data === 'activated' || result.data === 'already_linked') onActivated()
    else if (result.data === 'locked') setError('Too many attempts. Wait 15 minutes and try again.')
    else {
      setError(result.error ? 'Could not verify your activation. Please try again.' : 'Could not activate this profile. Check your code or contact your Coordinator Teacher.')
      setReload((value) => value + 1)
    }
  }
  return <form className="space-y-5" onSubmit={(event) => void submit(event)}>
    <p className="text-muted-foreground">Choose your teacher profile and enter the four digits from your coordinator.</p>
    {!roster && !error && <p role="status">Loading teacher profiles…</p>}
    {roster?.every((profile) => profile.linked) && <p>No profiles are available. Contact your Coordinator Teacher.</p>}
    <div className="space-y-2">
      <Label htmlFor="management-name">Teacher name</Label>
      <select className="management-select" id="management-name" value={selected} required disabled={busy || !roster}
        onChange={(event) => { setSelected(event.target.value); setCode(''); setError('') }}>
        <option value="">Choose your name</option>
        {roster?.map((profile) => <option key={profile.id} value={profile.id} disabled={profile.linked}>
          {profile.name}{profile.linked ? ' · Already linked' : ''}
        </option>)}
      </select>
    </div>
    <div className="space-y-2">
      <Label htmlFor="management-code">Activation code</Label>
      <Input id="management-code" className="tracking-[.45em]" type="password" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4}"
        maxLength={4} required value={code} onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))} />
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!roster && error && <Button type="button" variant="outline" onClick={() => { setError(''); setReload((value) => value + 1) }}>Reload profiles</Button>}
    <Button className="w-full" disabled={busy || !selected || code.length !== 4}>{busy ? 'Activating…' : 'Activate'}</Button>
  </form>
}

function Workspace({ client, identity, signOut, error }: { client: SupabaseClient; identity: Access; signOut: () => Promise<void>; error: string }) {
  const [page, setPage] = useState<'home' | 'accounts' | 'tracking' | 'tasks' | 'schedule' | 'evaluations' | 'activities' | 'recap'>('home')
  const [group, setGroup] = useState('')
  const canSchedule = identity.role === 'coordinator' || identity.menus.includes('schedule')
  const canTrack = identity.role === 'coordinator' || identity.menus.includes('module-tracking')
  const canViewTasks = identity.role === 'coordinator' || identity.menus.includes('monthly-task')
  const canEvaluate = identity.role === 'coordinator' || identity.menus.includes('my-evaluations')
  const canRecap = identity.role === 'coordinator' || identity.menus.includes('activity-recap')
  const visiblePage = page === 'evaluations' && !canEvaluate || (page === 'schedule' || page==='activities') && !canSchedule || page==='recap'&&!canRecap || page === 'tracking' && !canTrack || page === 'tasks' && !canViewTasks ? 'home' : page
  return <div className="management-shell">
    <aside className="management-sidebar">
      <img src={brand.logo} alt="Koding Next" width={112} />
      <nav aria-label="Teacher Management">
        <Button variant={page === 'home' ? 'secondary' : 'ghost'} aria-current={page === 'home' ? 'page' : undefined} onClick={() => setPage('home')}><Home /> Home</Button>
        {canSchedule && <Button variant={visiblePage === 'schedule' ? 'secondary' : 'ghost'} aria-current={visiblePage === 'schedule' ? 'page' : undefined} onClick={() => { setGroup(''); setPage('schedule') }}>MUC Schedule</Button>}
        {canSchedule && <Button variant={visiblePage === 'activities'?'secondary':'ghost'} onClick={()=>setPage('activities')}>Training &amp; Self Learning</Button>}
        {canRecap && <Button variant={visiblePage==='recap'?'secondary':'ghost'} onClick={()=>setPage('recap')}>Activity Recap</Button>}
        {canEvaluate && <Button variant={visiblePage === 'evaluations' ? 'secondary' : 'ghost'} onClick={() => setPage('evaluations')}>{identity.role === 'coordinator' ? 'Evaluation History' : 'My Evaluations'}</Button>}
        {canTrack && <Button variant={visiblePage === 'tracking' ? 'secondary' : 'ghost'} aria-current={visiblePage === 'tracking' ? 'page' : undefined} onClick={() => setPage('tracking')}>{identity.role === 'coordinator' ? 'Learning' : 'Module Tracking'}</Button>}
        {identity.role === 'teacher' && canViewTasks && <Button variant={visiblePage === 'tasks' ? 'secondary' : 'ghost'} aria-current={visiblePage === 'tasks' ? 'page' : undefined} onClick={() => setPage('tasks')}>Monthly Task</Button>}
        {identity.role === 'coordinator' && <Button variant={page === 'accounts' ? 'secondary' : 'ghost'} aria-current={page === 'accounts' ? 'page' : undefined} onClick={() => setPage('accounts')}><Settings2 /> Administration</Button>}
      </nav>
      <div className="management-account">
        <strong>{identity.name}</strong>
        <span>{identity.role === 'coordinator' ? 'Coordinator Teacher' : 'Teacher'}</span>
        <Button variant="ghost" onClick={() => void signOut()}><LogOut /> Sign out</Button>
      </div>
    </aside>
    <main className="management-main">
      <header><div className="flex items-center gap-3 ml-auto"><ManagementNotifications client={client}/><a className="management-link" href="/">MUC Result</a></div></header>
      {error && <p role="alert">{error}</p>}
      {visiblePage === 'recap' ? <ManagementRecap client={client} coordinator={identity.role==='coordinator'}/> : visiblePage === 'activities' ? <ManagementActivities client={client} coordinator={identity.role==='coordinator'} onTasks={()=>setPage('tasks')}/> : visiblePage === 'evaluations'
        ? <EvaluationHistory client={client} coordinator={identity.role === 'coordinator'} book={canSchedule && identity.role === 'teacher' ? value => { setGroup(value); setPage('schedule') } : undefined} />
        : visiblePage === 'schedule'
        ? <GroupSchedule client={client} name={identity.name} coordinator={identity.role === 'coordinator'} initialGroup={group} onTasks={canViewTasks ? () => setPage('tasks') : undefined} />
        : visiblePage === 'tracking' || visiblePage === 'tasks'
        ? <ManagementLearning schedule={canSchedule && identity.role === 'teacher' ? value => { setGroup(value); setPage('schedule') } : undefined} key={visiblePage} client={client} identity={identity} initialTab={visiblePage === 'tracking' ? 'tracking' : 'tasks'} />
        : identity.role === 'coordinator' && page === 'accounts'
        ? <Accounts client={client} />
        : <>
          <h1>Welcome, {identity.name}</h1>
          {identity.role === 'coordinator' ? <Card>
            <CardHeader><CardTitle>Account Management</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p>Set up teacher profiles, issue activation codes and manage menu access.</p>
              <Button onClick={() => setPage('accounts')}>Open Account Management</Button>
            </CardContent>
          </Card> : <Card>
            <CardHeader><CardTitle>Your workspace access</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p>Your Google account is linked to your teacher profile.</p>
              {identity.menus.length ? <ul className="flex flex-wrap gap-2" aria-label="Enabled menus">
                {identity.menus.map((menu) => <li key={menu}><Badge variant="secondary">{managementMenus[menu]}</Badge></li>)}
              </ul> : <p>Your coordinator has not enabled any menus for you.</p>}
              <p className="text-muted-foreground">Teacher workspace features will appear here as they become available.</p>
            </CardContent>
          </Card>}
        </>}
    </main>
  </div>
}

function Accounts({ client }: { client: SupabaseClient }) {
  const [activeReason,setActiveReason]=useState('')
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [query, setQuery] = useState('')
  const [menus, setMenus] = useState<ManagementMenu[]>([])
  const [revealed, setRevealed] = useState<{ id: string; code: string }>()
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const selected = accounts?.find((account) => account.id === selectedId)
  const fetchAccounts = useCallback(async () => {
    const result = await client.rpc('muc_management_roster')
    const parsed = accountRosterSchema.safeParse(result.data)
    if (result.error || !parsed.success) throw new Error('Could not load teacher profiles.')
    return parsed.data
  }, [client])
  useEffect(() => {
    let active = true
    void fetchAccounts().then((rows) => { if (active) setAccounts(rows) })
      .catch(() => { if (active) setError('Could not load teacher profiles.') })
    return () => { active = false }
  }, [fetchAccounts])

  async function action(operation: 'generate' | 'reveal' | 'unlink' | 'menus', account: Account) {
    setBusy(true)
    setRevealed(undefined)
    setError('')
    setStatus('')
    try {
      const result = await client.rpc('muc_management_update_access', {
        target_teacher: account.id,
        operation,
        ...(operation === 'menus' ? { allowed_menus: menus } : {}),
      })
      if (result.error) throw result.error
      if (operation === 'reveal' && typeof result.data?.code === 'string') {
        setRevealed({ id: account.id, code: result.data.code })
      } else {
        setStatus(operation === 'unlink' ? 'Account unlinked.' : operation === 'generate' ? 'Activation code generated.' : 'Menu access saved.')
        setAccounts(await fetchAccounts())
      }
    } catch {
      setError('Could not complete the action or refresh the list. Reload the profiles before trying again.')
    } finally { setBusy(false) }
  }

  const visible = accounts?.filter((account) => [account.name, account.email].some((value) => value?.toLowerCase().includes(query.trim().toLowerCase())))
  return <>
    <h1>Account Management</h1>
    <Card><CardContent className="space-y-4 pt-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-2"><Label htmlFor="account-search">Find a teacher</Label>
          <Input id="account-search" placeholder="Search name or email" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
        <Button variant="outline" disabled={busy} onClick={() => {
          setRevealed(undefined); setError(''); setStatus('')
          void fetchAccounts().then(setAccounts).catch(() => setError('Could not load teacher profiles.'))
        }}>Reload profiles</Button>
      </div>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!accounts && !error && <p role="status">Loading teacher profiles…</p>}
      {visible?.length === 0 && <p>No teacher profiles match your search.</p>}
      {!!visible?.length && <div className="overflow-x-auto"><table className="management-table">
        <thead><tr>{['Teacher', 'Google account', 'Status', 'Activation code', 'Access'].map((title) => <th key={title} scope="col">{title}</th>)}</tr></thead>
        <tbody>{visible.map((account) => <tr key={account.id}>
          <th scope="row">{account.name}</th>
          <td>{account.email ?? 'Not linked'}</td>
          <td><Badge variant="secondary">{!account.active ? 'Inactive' : account.linked ? 'Active' : 'Pending'}</Badge></td>
          <td>{account.linked || !account.active ? <span className="inline-flex items-center gap-2"><LockKeyhole size={14} /> Disabled</span>
            : account.has_code ? <div className="flex flex-wrap items-center gap-1">
              {revealed?.id === account.id ? <><code aria-label="Activation code">{revealed.code}</code><Button size="sm" variant="ghost" onClick={() => setRevealed(undefined)}>Hide</Button></>
                : <Button size="sm" variant="outline" disabled={busy} onClick={() => void action('reveal', account)}>Reveal</Button>}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void action('generate', account)}>Regenerate</Button>
            </div> : <Button size="sm" variant="outline" disabled={busy} onClick={() => void action('generate', account)}>Generate code</Button>}</td>
          <td><Button size="sm" variant="ghost" disabled={busy} aria-label={'Manage ' + account.name} onClick={() => {
            setRevealed(undefined); setSelectedId(account.id); setMenus(account.menus)
          }}>Manage</Button></td>
        </tr>)}</tbody>
      </table></div>}
    </CardContent></Card>
    {selected && <Card>
      <CardHeader><CardTitle>Menu access · {selected.name}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-2"><Label>Account status reason<Input value={activeReason} onChange={e=>setActiveReason(e.target.value)} maxLength={500}/></Label><AlertDialog><AlertDialogTrigger asChild><Button variant="outline" disabled={busy||!activeReason.trim()}>{selected.active?'Deactivate teacher':'Reactivate teacher'}</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{selected.active?'Deactivate':'Reactivate'} {selected.name}?</AlertDialogTitle><AlertDialogDescription>{selected.active?'Future bookings will be cancelled and access will be suspended. Academic history is retained.':'This restores access to the existing teacher identity.'}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Back</AlertDialogCancel><AlertDialogAction onClick={async()=>{setBusy(true);const r=await client.rpc('muc_management_set_teacher_active',{target_teacher:selected.id,active_state:!selected.active,reason:activeReason});setBusy(false);if(r.error)setError(r.error.message);else{setActiveReason('');setAccounts(await fetchAccounts())}}}>Confirm</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></div>
        <fieldset disabled={busy} className="flex flex-wrap gap-5"><legend className="sr-only">Enabled teacher menus</legend>
          {Object.entries(managementMenus).map(([key, label]) => {
            const menu = key as ManagementMenu
            return <label key={menu} className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={menus.includes(menu)} onChange={(event) => {
                const checked = event.target.checked
                setMenus((values) => checked ? [...values, menu] : values.filter((value) => value !== menu))
              }} />{label}
            </label>
          })}
        </fieldset>
        <div className="flex flex-wrap gap-3">
          <Button disabled={busy} onClick={() => void action('menus', selected)}>Save Access</Button>
          <Button variant="outline" disabled={busy} onClick={() => setSelectedId('')}>Cancel</Button>
          {selected.linked && <AlertDialog>
            <AlertDialogTrigger asChild><Button variant="outline" disabled={busy}>Unlink Google account</Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader><AlertDialogTitle>Unlink {selected.name}?</AlertDialogTitle>
                <AlertDialogDescription>{selected.email} will lose access to this profile. The teacher profile and its records will be kept. An active profile will receive a new activation code.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => void action('unlink', selected)}>Unlink account</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>}
        </div>
      </CardContent>
    </Card>}
  </>
}
