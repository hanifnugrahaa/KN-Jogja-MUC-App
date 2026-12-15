import { Check, ChevronDown, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { loadDirectory, moduleAgeLabels, moduleAgeOptions, saveDirectory } from '@/lib/storage'
import type { Directory } from '@/lib/storage'
import { supabase } from '@/lib/supabase'
import { loadCloudModules, syncBrowserModules } from '@/lib/module-directory'
import type { ModuleDirectoryEntry as DirectoryEntry } from '@/lib/module-directory'
import { academicError } from '@/lib/academic'

type Action = { type: 'add' } | { type: 'edit' | 'delete'; entry: DirectoryEntry }

function normalizeSearch(text: string) {
  return text.toLowerCase().trim().replace(/\s*[-–—]\s*/g, '-')
}

export function DirectoryField({ id, directory, value, onChange, onBlur, inputRef, invalid, searchable }: {
  id: string; directory: Directory
  value: string; onChange: (name: string) => void; onBlur?: () => void; inputRef?: Ref<HTMLButtonElement>; invalid?: boolean; searchable?: boolean
}) {
  const cloud = directory === 'module' ? supabase : null
  const [entries, setEntries] = useState<DirectoryEntry[]>(() => cloud ? [] : loadDirectory(directory))
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loaded, setLoaded] = useState(!cloud)
  const [revision, setRevision] = useState(0)
  const [open, setOpen] = useState(false)
  const [action, setAction] = useState<Action | null>(null)
  const [name, setName] = useState('')
  const [age, setAge] = useState<DirectoryEntry['age']>()
  const [track, setTrack] = useState<DirectoryEntry['track']>()
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const addButton = useRef<HTMLButtonElement>(null)
  const label = directory === 'teacher' ? 'Teacher' : 'Module'
  const inputId = id + '-directory-name'
  const terms = normalizeSearch(query).split(/\s+/)
  const matches = entries.filter((entry) => {
    const text = normalizeSearch(`${entry.name} ${entry.age ? moduleAgeLabels[entry.age] : ''}`)
    return terms.every((term) => text.includes(term))
  })

  useEffect(() => {
    if (!cloud || !open) return
    const controller = new AbortController()
    void (async () => {
      try {
        await syncBrowserModules(cloud)
        const rows = await loadCloudModules(cloud, controller.signal)
        if (!controller.signal.aborted) { setEntries(rows); setLoaded(true) }
      } catch { if (!controller.signal.aborted) setError('Could not load modules from Supabase. Please retry.') }
      finally { if (!controller.signal.aborted) setLoading(false) }
    })()
    return () => controller.abort()
  }, [cloud, open, revision])

  function start(next: Action | null) {
    setAction(next)
    setName(next?.type === 'edit' ? next.entry.name : '')
    setAge(next?.type === 'edit' ? next.entry.age : undefined)
    setTrack(next?.type === 'edit' ? next.entry.track : undefined)
    setError('')
  }

  function returnToList() {
    start(null)
    requestAnimationFrame(() => addButton.current?.focus())
  }

  async function save(next: DirectoryEntry[]) {
    if (saving || loading || !loaded) return
    if (directory === 'module' && action?.type !== 'delete' && age && !moduleAgeOptions(track).some(([key]) => key === age)) {
      setError('Select an age range for this module.'); return
    }
    setSaving(true)
    try {
      if (cloud) {
        if (!action) return
        if (action.type !== 'delete' && !track) { setError('Select JK or LK.'); return }
        const values = { name: name.trim().replace(/\s+/g, ' '), age_range: age ?? null, track }
        const response = action.type === 'add' ? await cloud.from('muc_modules').insert(values).select('id').single()
          : await cloud.from('muc_modules').update(action.type === 'delete' ? { active: false } : values).eq('id', action.entry.id!).select('id').single()
        if (response.error) throw response.error
        if (action.type === 'delete') setEntries((entries) => entries.filter((entry) => entry.id !== action.entry.id))
        else {
          const saved = { id: response.data.id, name: values.name, age, track }
          setEntries((entries) => [...entries.filter((entry) => entry.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)))
        }
      } else {
        saveDirectory(directory, next)
        setEntries(next)
      }
      setQuery('')
      returnToList()
    } catch (error) {
      setError(cloud ? academicError(error) : `Could not save the ${directory} list. Check your browser storage.`)
    } finally { setSaving(false) }
  }

  function toggle(next: boolean) {
    if (saving) return
    if (next && cloud) { setLoading(true); setLoaded(false); setError('') }
    setOpen(next)
    if (!next) {
      setQuery('')
      start(null)
    }
  }

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <Button id={'field-' + id} ref={inputRef} onBlur={onBlur} type="button" variant="outline"
          className="detail-trigger min-w-0" aria-invalid={invalid} aria-describedby={invalid ? 'error-' + id : undefined}>
          <span className={value ? 'truncate' : 'truncate text-muted-foreground'}>{value || `Select a ${directory}`}</span>
          <ChevronDown className="ml-auto" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={`${label} directory`}
        className="w-(--radix-popover-trigger-width) min-w-64 max-w-[calc(100vw-1.5rem)] gap-2">
        {!action ? <>
          {loading && <p role="status" className="text-xs text-muted-foreground">Loading modules…</p>}
          {error && <div role="alert"><p className="field-error">{error}</p><Button type="button" variant="outline" size="sm" onClick={() => { setLoading(true); setLoaded(false); setError(''); setRevision((value) => value + 1) }}>Retry</Button></div>}
          {(directory === 'module' || searchable) && <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input type="search" placeholder={`Search ${directory}s`} aria-label={`Search ${directory}s`} value={query}
              onChange={(event) => setQuery(event.target.value)} className="pl-8" />
          </div>}
          <ul className="max-h-[min(15rem,35dvh)] space-y-0.5 overflow-y-auto" aria-label={`${label}s`}>
            {matches.map((entry, index) => (
              <li key={entry.name} className="group/module-row flex items-center gap-0.5 rounded-md border border-transparent pr-1 transition-colors hover:border-border hover:bg-muted/60 has-aria-pressed:bg-accent">
                <Button type="button" variant="ghost" aria-pressed={value === entry.name} aria-label={entry.name}
                  disabled={loading || !loaded}
                  aria-describedby={entry.age ? `${id}-age-${index}` : undefined}
                  className="h-auto min-h-10 min-w-0 flex-1 justify-start gap-2 rounded-md px-2 py-2 text-left hover:bg-transparent"
                  onClick={() => { onChange(entry.name); toggle(false) }}>
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 break-words whitespace-normal text-xs font-medium leading-snug">{entry.name}</span>
                    {entry.age && <span id={`${id}-age-${index}`} className="shrink-0 rounded border border-border/70 bg-background px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums text-muted-foreground"><span className="sr-only">Ages </span>{moduleAgeLabels[entry.age]}</span>}
                  </span>
                  {value === entry.name && <Check className="ml-auto size-3.5 shrink-0 text-primary" aria-hidden="true" />}
                </Button>
                <div className="flex shrink-0 items-center gap-0.5 border-l border-border/60 pl-1 text-muted-foreground">
                  <Button type="button" variant="ghost" size="icon-xs" disabled={loading || !loaded} aria-label={`Edit ${entry.name}`} title="Edit" onClick={() => start({ type: 'edit', entry })}><Pencil /></Button>
                  <Button type="button" variant="ghost" size="icon-xs" className="hover:bg-destructive/10 hover:text-destructive" disabled={loading || !loaded} aria-label={`Remove ${entry.name}`} title="Archive" onClick={() => start({ type: 'delete', entry })}><Trash2 /></Button>
                </div>
              </li>
            ))}
          </ul>
          {!loading && !error && matches.length === 0 && <p role="status" className="px-2 text-muted-foreground">{query.trim() ? `No matching ${directory}s.` : `No ${directory}s yet.`}</p>}
          <Button ref={addButton} type="button" variant="outline" className="w-full" disabled={loading || !loaded} onClick={() => start({ type: 'add' })}><Plus /> Add {directory}</Button>
        </> : action.type === 'delete' ? (
          <div className="grid gap-2">
            <p className="break-words">Remove <strong>{action.entry.name}</strong> from the {directory} list?</p>
            {cloud && <p className="text-xs text-muted-foreground">The module will be archived. Historical records are kept.</p>}
            {error && <p role="alert" className="field-error">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={saving} autoFocus onClick={returnToList}>Cancel</Button>
              <Button type="button" variant="destructive" disabled={saving} onClick={() => void save(entries.filter((entry) => entry !== action.entry))}>Remove {directory}</Button>
            </div>
          </div>
        ) : (
          <form className="grid gap-2" onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            const next = { name: name.trim().replace(/\s+/g, ' '), age }
            if (!next.name) { setError(`Enter a ${directory} name.`); return }
            const previous = action.type === 'edit' ? action.entry : undefined
            if (entries.some((entry) => entry !== previous && entry.name.toLowerCase() === next.name.toLowerCase())) {
              setError(`This ${directory} name is already in the list.`)
              return
            }
            void save(previous ? entries.map((entry) => entry === previous ? next : entry) : [...entries, next])
          }}>
            <Label htmlFor={inputId}>{action.type === 'edit' ? 'Edit' : 'New'} {directory} name</Label>
            <Input id={inputId} value={name} maxLength={120} disabled={saving} autoFocus aria-invalid={!!error}
              onChange={(event) => { setName(event.target.value); setError('') }} />
            {directory === 'module' && <>
              <Label htmlFor={inputId + '-age'}>Age range</Label>
              <select id={inputId + '-age'} value={age ?? ''} disabled={saving} className="h-8 rounded-lg border border-input bg-background px-2"
                onChange={(event) => {
                  const next = event.target.value
                  setAge(moduleAgeOptions(track).some(([key]) => key === next) ? next as DirectoryEntry['age'] : undefined)
                }}>
                <option value="">Unspecified</option>
                {moduleAgeOptions(track).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
              {cloud && <><Label htmlFor={inputId + '-track'}>Category</Label><select id={inputId + '-track'} value={track ?? ''} disabled={saving} className="h-8 rounded-lg border border-input bg-background px-2" onChange={(event) => setTrack(event.target.value === 'JK' || event.target.value === 'LK' ? event.target.value : undefined)}><option value="">Select category</option><option value="JK">JK</option><option value="LK">LK</option></select></>}
            </>}
            {error && <p role="alert" className="field-error">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={saving} onClick={returnToList}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? 'Saving…' : `Save ${directory}`}</Button>
            </div>
          </form>
        )}
      </PopoverContent>
    </Popover>
  )
}
