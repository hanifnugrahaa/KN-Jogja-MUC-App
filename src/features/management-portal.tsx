import { ConfirmDraftAction } from '@/components/confirm-draft-action'
import { WorkspaceDraftContext, clearWorkspaceDrafts, useWorkspaceDraft } from '@/lib/workspace-draft'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { ArrowUpRight, BookOpen, CalendarDays, ClipboardCheck, Clock3, CircleHelp, GraduationCap, Home, ListTodo, LockKeyhole, LogOut, Menu, Search, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { brand } from '@/lib/brand'
import { accountRosterSchema, activationRosterSchema, managementIdentitySchema, managementMenus, managementPath } from '@/lib/management-access'
import type { ManagementIdentity, ManagementMenu } from '@/lib/management-access'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import './management-portal.css'
import { EvaluationHistory } from './booking-evaluation'
import { HistoricalMucResults } from './historical-muc-results'
import { GroupSchedule } from './group-schedule'
import { ManagementLearning } from './management-learning'
import { ManagementActivities } from './management-activities'
import { ManagementRecap } from './management-recap'
import { ManagementNotifications } from './management-notifications'
import { ManagementStatus } from '@/components/management-status'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'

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
      if(session?.user.id)clearWorkspaceDrafts(session.user.id)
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
  return <WorkspaceDraftContext.Provider value={session.user.id + ':' + (identity.role === 'teacher' ? identity.teacher_id : 'coordinator')}><Workspace key={identity.role === 'teacher' ? identity.teacher_id : session.user.id} client={client} identity={identity} signOut={signOut} error={error} /></WorkspaceDraftContext.Provider>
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

const workspacePages=['home','accounts','tracking','tasks','schedule','evaluations','historical','activities','recap'] as const
type WorkspacePage=typeof workspacePages[number]
function readWorkspacePage():WorkspacePage {
 const value=window.location.hash.slice(1)
 return workspacePages.find(page=>page===value)??'home'
}
function Workspace({ client, identity, signOut, error }: { client: SupabaseClient; identity: Access; signOut: () => Promise<void>; error: string }) {
  const [page,setPageState]=useState<WorkspacePage>(readWorkspacePage)
  useEffect(()=>{const onPop=()=>setPageState(readWorkspacePage());window.addEventListener('popstate',onPop);return()=>window.removeEventListener('popstate',onPop)},[])
  function setPage(next:WorkspacePage){if(next!==readWorkspacePage())window.history.pushState(null,'','#'+next);setPageState(next)}
  const [group, setGroup] = useState('')
  const [mobileNavigation, setMobileNavigation] = useState(false)
  const [helpOpen,setHelpOpen]=useState(false)
  const [helpQuery,setHelpQuery]=useState('')
  const [quickOpen,setQuickOpen]=useState(false)
  const [quickSearch,setQuickSearch]=useState('')
  const [recentPages,setRecentPages]=useWorkspaceDraft<WorkspacePage[]>('workspace.recent',[])
  useEffect(()=>{const shortcut=(event:KeyboardEvent)=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();setQuickSearch('');setQuickOpen(true)}};window.addEventListener('keydown',shortcut);return()=>window.removeEventListener('keydown',shortcut)},[])
  const canSchedule = identity.role === 'coordinator' || identity.menus.includes('schedule')
  const canTrack = identity.role === 'coordinator' || identity.menus.includes('module-tracking')
  const canViewTasks = identity.role === 'coordinator' || identity.menus.includes('monthly-task')
  const canEvaluate = identity.role === 'coordinator' || identity.menus.includes('my-evaluations')
  const canRecap = identity.role === 'coordinator' || identity.menus.includes('activity-recap')
  const visiblePage = page==='accounts'&&identity.role!=='coordinator' || page==='historical'&&identity.role!=='coordinator' || page === 'evaluations' && !canEvaluate || (page === 'schedule' || page==='activities') && !canSchedule || page==='recap'&&!canRecap || page === 'tracking' && !canTrack || page === 'tasks' && !canViewTasks ? 'home' : page
  const navigation = [
    { id: 'home', label: 'Home', icon: Home, visible: true },
    { id: 'tracking', label: identity.role === 'coordinator' ? 'Learning' : 'Module Tracking', icon: BookOpen, visible: canTrack },
    { id: 'tasks', label: 'Monthly Task', icon: ListTodo, visible: identity.role === 'teacher' && canViewTasks },
    { id: 'schedule', label: 'MUC Schedule', icon: CalendarDays, visible: canSchedule },
    { id: 'activities', label: 'Training & Self Learning', icon: GraduationCap, visible: canSchedule },
    { id: 'evaluations', label: identity.role === 'coordinator' ? 'Evaluation History' : 'My Evaluations', icon: ClipboardCheck, visible: canEvaluate },
    { id: 'historical', label: 'Historical MUC Results', icon: ClipboardCheck, visible: identity.role === 'coordinator' },
    { id: 'recap', label: 'Activity Recap', icon: Clock3, visible: canRecap },
    { id: 'accounts', label: 'Administration', icon: Settings2, visible: identity.role === 'coordinator' },
  ] as const
  function navigate(id: typeof page) {
    if (id === 'schedule') setGroup('')
    setPage(id)
    setRecentPages(previous=>[id,...previous.filter(p=>p!==id)].slice(0,4))
    setMobileNavigation(false)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  const help:Record<WorkspacePage,string> = {
    home: identity.role==='coordinator'?'Choose Learning to assign tasks, then use MUC Schedule to supervise assessments.':'Start with Monthly Task, submit evidence for each lesson, then book a MUC when the group is ready.',
    tracking: identity.role==='coordinator'?'Choose a teacher and expand a module. Select unfinished lessons and assign them to a month. Use Module View to compare teachers.':'Expand a module to see learning and teaching qualification for each lesson. Pass means the lesson group is qualified.',
    tasks:'Complete each assigned lesson by submitting a Drive link or files totaling up to 5 MB. A complete lesson group becomes ready to book.',
    schedule:identity.role==='coordinator'?'Open available slots, book for a teacher or manage their requests. After check-in, open the evaluation. Evaluation Only records a score without attendance credit. All times use Western Indonesian Time (WIB).':'Choose a ready lesson group, available time and session mode. Review all lesson plans before your Mock-Up Class (MUC). Times are shown in Western Indonesian Time (WIB).',
    activities:'Choose an activity, date, time and lessons. Self Learning requires check-in photo, location and lesson evidence. Training requests require Coordinator approval.',
    evaluations:'Review saved scores and recommendations. A score of 60 or more qualifies the assessed lesson group.',
    historical:'Review previous MUC reports and open a print-ready preview for export.',
    recap:'Choose a month to review recorded attendance and verified minutes. Request or review corrections before the period is finalized.',
    accounts:'Generate an activation code for an unlinked teacher and share it privately. Use Manage to change menu access or account status.'
  }
  const quickResults=navigation.filter(item=>item.visible&&item.label.toLowerCase().includes(quickSearch.toLowerCase())).sort((a,b)=>quickSearch.trim()?0:(recentPages.includes(a.id)?recentPages.indexOf(a.id):99)-(recentPages.includes(b.id)?recentPages.indexOf(b.id):99))
  const currentLabel = navigation.find(item => item.id === visiblePage)?.label ?? 'Home'
  const navigationItems = <nav aria-label="Teacher Management">
    {navigation.filter(item => item.visible).map(({ id, label, icon: Icon }) => <Button key={id} variant={visiblePage === id ? 'secondary' : 'ghost'} aria-current={visiblePage === id ? 'page' : undefined} onClick={() => navigate(id)}><Icon aria-hidden="true" /> <span>{label}</span></Button>)}
  </nav>
  const account = <div className="management-account">
    <strong>{identity.name}</strong>
    <span>{identity.role === 'coordinator' ? 'Coordinator Teacher' : 'Teacher'}</span>
    <Button variant="ghost" className="management-mobile-public-link" asChild><a href="/"> <ArrowUpRight aria-hidden="true"/> MUC Result</a></Button>
    <ConfirmDraftAction title="Sign out?" description="Unsubmitted local drafts on this device will be cleared. Submitted work remains available." action="Sign out" variant="ghost" onConfirm={()=>void signOut()}><LogOut aria-hidden="true" /> Sign out</ConfirmDraftAction>
  </div>
  return <div className="management-shell">
    <aside className="management-sidebar">
      <div className="management-workspace-brand"><img src={brand.logo} alt="Koding Next" width={106} /><span>Teach Lab</span></div>
      {navigationItems}
      {account}
    </aside>
    <main className="management-main">
      <header className="management-topbar">
        <div className="management-mobile-navigation"><Sheet open={mobileNavigation} onOpenChange={setMobileNavigation}><SheetTrigger asChild><Button variant="outline" size="icon" aria-label="Open workspace menu"><Menu /></Button></SheetTrigger><SheetContent side="left" className="management-mobile-sheet"><SheetTitle>Teach Lab</SheetTitle><SheetDescription className="sr-only">Workspace navigation</SheetDescription>{navigationItems}{account}</SheetContent></Sheet><span>{currentLabel}</span></div>
        <div className="management-topbar-actions"><Button variant="ghost" className="min-h-11 min-w-11" aria-label="Find a workspace page (Ctrl+K)" onClick={()=>{setQuickSearch('');setQuickOpen(true)}}><Search/><span className="hidden sm:inline">Search</span><kbd className="hidden lg:inline text-xs text-muted-foreground">Ctrl K</kbd></Button><Button variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label="Help for this page" onClick={()=>{setHelpQuery('');setHelpOpen(true)}}><CircleHelp/></Button><ManagementNotifications client={client}/><a className="management-link" href="/" aria-label="MUC Result"><span className="management-public-label">MUC Result</span> <ArrowUpRight size={15} aria-hidden="true" /></a></div>
      </header>
      {error && <p role="alert">{error}</p>}
      {visiblePage === 'recap' ? <ManagementRecap client={client} coordinator={identity.role==='coordinator'}/> : visiblePage === 'historical' && identity.role==='coordinator' ? <HistoricalMucResults client={client}/> : visiblePage === 'activities' ? <ManagementActivities client={client} coordinator={identity.role==='coordinator'} onTasks={()=>setPage('tasks')}/> : visiblePage === 'evaluations'
        ? <EvaluationHistory client={client} coordinator={identity.role === 'coordinator'} book={canSchedule && identity.role === 'teacher' ? value => { setGroup(value); setPage('schedule') } : undefined} />
        : visiblePage === 'schedule'
        ? <GroupSchedule client={client} name={identity.name} coordinator={identity.role === 'coordinator'} initialGroup={group} onTasks={canViewTasks ? () => setPage('tasks') : undefined} />
        : visiblePage === 'tracking' || visiblePage === 'tasks'
        ? <ManagementLearning schedule={canSchedule && identity.role === 'teacher' ? value => { setGroup(value); setPage('schedule') } : undefined} key={visiblePage} client={client} identity={identity} initialTab={visiblePage === 'tracking' ? 'tracking' : 'tasks'} />
        : identity.role === 'coordinator' && page === 'accounts'
        ? <Accounts client={client} />
        : <>
          <h1>Welcome, {identity.name}</h1>
          <section className="management-home-panel"><h2>{identity.role === 'coordinator' ? 'Teacher development' : 'Your learning workspace'}</h2>
            <p>{identity.role === 'coordinator' ? 'Assign learning tasks, review teacher progress and manage MUC sessions.' : 'Continue your monthly tasks, track lesson readiness and book your MUC.'}</p>
            {(identity.role === 'coordinator' || canViewTasks || canTrack || canSchedule) && <Button onClick={() => navigate(identity.role === 'coordinator' ? 'tracking' : canViewTasks ? 'tasks' : canTrack ? 'tracking' : 'schedule')}>{identity.role === 'coordinator' ? 'Open Learning' : canViewTasks ? 'Open Monthly Task' : canTrack ? 'Open Module Tracking' : 'Open MUC Schedule'} <ArrowUpRight aria-hidden="true" /></Button>}
          </section>
          <section className="management-home-links"><h2>Workspace</h2>{navigation.filter(item=>item.visible && item.id!=='home').map(({id,label,icon:Icon})=><button key={id} onClick={()=>navigate(id)}><Icon aria-hidden="true"/><span>{label}</span><ArrowUpRight aria-hidden="true"/></button>)}</section><p className="text-sm text-muted-foreground">For help with learning tasks, MUC bookings or access, contact your Coordinator Teacher.</p>
        </>}
    </main><Dialog open={quickOpen} onOpenChange={setQuickOpen}><DialogContent><DialogHeader><DialogTitle>Find a workspace page</DialogTitle><DialogDescription>Search or choose a page you can access. Press Enter when one result matches.</DialogDescription></DialogHeader><Input autoFocus aria-label="Find a page" placeholder="Search workspace" value={quickSearch} onChange={e=>setQuickSearch(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&quickResults.length===1){e.preventDefault();setQuickOpen(false);navigate(quickResults[0].id)}else if(e.key==='ArrowDown'){e.preventDefault();document.querySelector<HTMLButtonElement>('[data-quick-result]')?.focus()}}}/><div className="grid gap-1">{quickResults.map(({id,label,icon:Icon})=><Button key={id} data-quick-result variant="ghost" className="justify-start min-h-11" onKeyDown={e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-quick-result]'));buttons[(buttons.indexOf(e.currentTarget)+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length]?.focus()}}} onClick={()=>{setQuickOpen(false);navigate(id)}}><Icon aria-hidden="true"/>{label}</Button>)}{!quickResults.length&&<p role="status" className="text-sm text-muted-foreground">No pages match your search.</p>}</div></DialogContent></Dialog><Dialog open={helpOpen} onOpenChange={setHelpOpen}><DialogContent><DialogHeader><DialogTitle>{currentLabel} help</DialogTitle><DialogDescription>How to use this part of Teach Lab</DialogDescription></DialogHeader><p className="text-sm">{help[visiblePage]}</p><Input aria-label="Search workflow help" placeholder="Search other workflows" value={helpQuery} onChange={e=>setHelpQuery(e.target.value)}/>{helpQuery.trim()&&<div className="space-y-3 max-h-60 overflow-y-auto">{navigation.filter(n=>n.visible&&[n.label,help[n.id]].some(v=>v.toLowerCase().includes(helpQuery.toLowerCase()))).map(n=><section key={n.id}><h3 className="font-semibold">{n.label}</h3><p className="text-sm">{help[n.id]}</p></section>)}{!navigation.some(n=>n.visible&&[n.label,help[n.id]].some(v=>v.toLowerCase().includes(helpQuery.toLowerCase())))&&<p role="status" className="text-sm text-muted-foreground">No matching workflow help.</p>}</div>}<p className="text-sm text-muted-foreground">For questions or access issues, contact your Coordinator Teacher.</p><Button onClick={()=>setHelpOpen(false)}>Done</Button></DialogContent></Dialog>
  </div>
}

function Accounts({ client }: { client: SupabaseClient }) {
  const [activeReason,setActiveReason]=useWorkspaceDraft('accounts.reason','')
  const [menuTarget,setMenuTarget]=useWorkspaceDraft('accounts.target','')
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [query, setQuery] = useWorkspaceDraft('accounts.query','')
  const [menus, setMenus] = useWorkspaceDraft<ManagementMenu[]>('accounts.menus',[])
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
        if(operation==='menus'||operation==='unlink'){setMenuTarget('');setActiveReason('')}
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
          <th scope="row" data-label="Teacher">{account.name}</th>
          <td data-label="Google account">{account.email ?? 'Not linked'}</td>
          <td data-label="Status"><ManagementStatus>{!account.active ? 'Inactive' : account.linked ? 'Active' : 'Pending'}</ManagementStatus></td>
          <td data-label="Activation code">{account.linked || !account.active ? <span className="inline-flex items-center gap-2"><LockKeyhole size={14} /> Disabled</span>
            : account.has_code ? <div className="flex flex-wrap items-center gap-1">
              {revealed?.id === account.id ? <><code aria-label="Activation code">{revealed.code}</code><Button size="sm" variant="ghost" onClick={() => setRevealed(undefined)}>Hide</Button></>
                : <Button size="sm" variant="outline" disabled={busy} onClick={() => void action('reveal', account)}>Reveal</Button>}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void action('generate', account)}>Regenerate</Button>
            </div> : <Button size="sm" variant="outline" disabled={busy} onClick={() => void action('generate', account)}>Generate code</Button>}</td>
          <td data-label="Access"><Button size="sm" variant="outline" disabled={busy} aria-label={'Manage ' + account.name} onClick={() => {
            setRevealed(undefined); setSelectedId(account.id); const target=account.id+'/'+account.active+'/'+account.menus.slice().sort().join(','); if(menuTarget!==target){setMenuTarget(target);setActiveReason('');setMenus(account.menus)}
          }}>Manage</Button></td>
        </tr>)}</tbody>
      </table></div>}
    </CardContent></Card>
    {selected && <Sheet open={!!selected} onOpenChange={open=>{if(!open&&!busy)setSelectedId('')}}><SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto p-5"><SheetTitle>Menu access · {selected.name}</SheetTitle><SheetDescription>Manage this teacher’s access and account status.</SheetDescription>{error&&<p role="alert" className="management-learning-error">{error}</p>}
      <div className="space-y-5">
        <div className="flex flex-wrap items-end gap-2"><Label>Account status reason<Input value={activeReason} onChange={e=>setActiveReason(e.target.value)} maxLength={500}/></Label><AlertDialog><AlertDialogTrigger asChild><Button variant="outline" disabled={busy||!activeReason.trim()}>{selected.active?'Deactivate teacher':'Reactivate teacher'}</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{selected.active?'Deactivate':'Reactivate'} {selected.name}?</AlertDialogTitle><AlertDialogDescription>{selected.active?'Future bookings will be cancelled and access will be suspended. Academic history is retained.':'This restores access to the existing teacher identity.'}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Back</AlertDialogCancel><AlertDialogAction onClick={async()=>{setBusy(true);const r=await client.rpc('muc_management_set_teacher_active',{target_teacher:selected.id,active_state:!selected.active,reason:activeReason});setBusy(false);if(r.error)setError('Could not change account status. Check the reason and reload the profile before retrying.');else{setActiveReason('');setAccounts(await fetchAccounts())}}}>Confirm</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></div>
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
          <ConfirmDraftAction title="Discard account access draft?" description="Your unsaved menu and reason changes will be cleared." action="Discard draft" disabled={busy} onConfirm={()=>{setMenuTarget('');setActiveReason('');setSelectedId('')}}>Discard draft</ConfirmDraftAction>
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
      </div>
    </SheetContent></Sheet>}
  </>
}
