import type { SupabaseClient } from '@supabase/supabase-js'
import { useState } from 'react'
import { Plus, Pencil, Download, MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AcademicSelect } from '@/features/academic-fields'
import { academicError } from '@/lib/academic'
import type { AcademicData } from '@/lib/academic'
import { loadDirectory, moduleAgeLabels, moduleAgeOptions } from '@/lib/storage'
import { DirectoryImportDialog } from '@/features/directory-import-dialog'
import { directoryName } from '@/lib/directory-import'
import { whatsappLink } from '@/lib/whatsapp'

type Directory = 'teachers' | 'modules' | 'students'
type Entry = { id?: string; name: string; email?: string | null; track?: string | null; age_range?: keyof typeof moduleAgeLabels | null; employment_type?: string; parent_name?: string; phone?: string; active: boolean }

export function AcademicDirectory({ client, data, refresh }: { client: SupabaseClient; data: AcademicData; refresh: () => void }) {
  const [directory, setDirectory] = useState<Directory>('modules')
  const [editing, setEditing] = useState<Entry>()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const singular = { teachers: 'teacher', modules: 'module', students: 'student' }[directory]
  const rows = data[directory].filter((row) => row.name.toLowerCase().includes(query.toLowerCase()))
  const [page, setPage] = useState(0)
  const pageRows = rows.slice(page * 10, (page + 1) * 10)
  const whatsapp = whatsappLink(editing?.phone ?? '')

  async function importDirectory() {
    setBusy(true)
    try {
      const response = await client.rpc('muc_import_academic_directory', { teachers: loadDirectory('teacher'), modules: loadDirectory('module') })
      if (response.error) throw response.error
      refresh()
      toast.success('Browser directory imported. Classify each module as JK or LK.')
    } catch (error) { toast.error(academicError(error)) }
    finally { setBusy(false) }
  }

  return <div className="grid gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ToggleGroup type="single" value={directory} onValueChange={(value) => {
        if (value === 'teachers' || value === 'modules' || value === 'students') { setDirectory(value); setPage(0); setQuery('') }
      }} aria-label="Directory">
        <ToggleGroupItem value="modules">Modules</ToggleGroupItem>
        <ToggleGroupItem value="teachers">Teachers</ToggleGroupItem>
        <ToggleGroupItem value="students">Students</ToggleGroupItem>
      </ToggleGroup>
      <div className="flex flex-wrap gap-2">
        <DirectoryImportDialog key={directory} client={client} directory={directory} existing={data[directory]} onImported={refresh} />
        <Button onClick={() => { setEditing({ name: '', active: true }); setError('') }}><Plus /> Add {singular}</Button>
      </div>
    </div>
    {directory === 'modules' && data.modules.some((module) => !module.track) &&
      <p className="text-sm text-amber-800" role="status">Assign JK or LK to imported modules before generating their class sessions.</p>}
    {directory === 'teachers' && <p className="text-sm text-muted-foreground">
      Add a teacher email to enable access. The teacher can request a first-access email from the login page and set a password after signing in.
    </p>}
    <Input type="search" aria-label={'Search ' + directory} placeholder={'Search ' + directory} value={query}
      onChange={(event) => { setQuery(event.target.value); setPage(0) }} className="max-w-md" />
    <div className="overflow-hidden rounded-lg border bg-white">
      <Table><TableHeader><TableRow><TableHead>Name</TableHead><TableHead>{directory === 'modules' ? 'Category' : directory === 'teachers' ? 'Login email' : 'Parent / contact'}</TableHead>
        <TableHead>Status</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
        <TableBody>{pageRows.map((row) => <TableRow key={row.id}>
          <TableCell className="whitespace-normal">{row.name}</TableCell>
          <TableCell className="whitespace-normal">{'track' in row ? <>{row.track ?? 'Needs category'}{row.age_range && <span className="block text-xs text-muted-foreground">Ages {moduleAgeLabels[row.age_range]}</span>}</> : 'email' in row ? row.email ?? 'Access not configured' : [row.parent_name, row.phone].filter(Boolean).join(' · ') || '—'}</TableCell>
          <TableCell><Badge variant={row.active ? 'secondary' : 'outline'}>{row.active ? 'Active' : 'Archived'}</Badge></TableCell>
          <TableCell className="text-right"><Button variant="ghost" size="icon" aria-label={'Edit ' + row.name} onClick={() => { setEditing(row); setError('') }}><Pencil /></Button></TableCell>
        </TableRow>)}
          {!pageRows.length && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">No matching records.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    <div className="flex items-center justify-end gap-2">
      <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
      <span className="text-xs text-muted-foreground">{page + 1} / {Math.max(1, Math.ceil(rows.length / 10))}</span>
      <Button variant="outline" size="sm" disabled={(page + 1) * 10 >= rows.length} onClick={() => setPage(page + 1)}>Next</Button>
    </div>
    <details className="academic-directory-tools"><summary>Browser data tools</summary><Button variant="ghost" disabled={busy} onClick={() => void importDirectory()}><Download />Import browser directory</Button></details>
    <Dialog open={!!editing} onOpenChange={(open) => { if (!open && !busy) setEditing(undefined) }}>
      <DialogContent><DialogHeader><DialogTitle>{editing?.id ? 'Edit' : 'Add'} {singular}</DialogTitle>
        <DialogDescription className={editing?.id ? undefined : 'sr-only'}>{editing?.id ? 'Archived records remain available in historical sessions.' : `Enter the ${singular} details.`}</DialogDescription></DialogHeader>
        {editing && <form className="grid gap-4" onSubmit={async (event) => {
          event.preventDefault()
          const name = directoryName.safeParse(editing.name)
          if (!name.success) { setError(name.error.issues[0].message); return }
          const values: Record<string, unknown> = { name: name.data, active: editing.active }
          if (directory === 'modules') {
            if (editing.age_range && !moduleAgeOptions(editing.track).some(([key]) => key === editing.age_range)) { setError('Select an age range for this category.'); return }
            if (!['JK', 'LK'].includes(editing.track ?? '')) { setError('Select JK or LK.'); return }
            values.track = editing.track
            values.age_range = editing.age_range ?? null
          }
          if (directory === 'teachers') {
            const email = (editing.email ?? '').trim().toLowerCase()
            if (email && !z.email().max(254).safeParse(email).success) { setError('Enter a valid email.'); return }
            values.email = email || null
            if (!['part_time', 'full_time'].includes(editing.employment_type ?? '')) { setError('Select part-time or full-time.'); return }
            values.employment_type = editing.employment_type
          }
          if (directory === 'students') { values.parent_name = editing.parent_name ?? ''; values.phone = editing.phone ?? '' }
          setBusy(true)
          try {
            const response = editing.id ? await client.from('muc_' + directory).update(values).eq('id', editing.id).select('id').single()
              : await client.from('muc_' + directory).insert(values).select('id').single()
            if (response.error) throw response.error
            refresh(); setEditing(undefined); toast.success('Directory saved.')
          } catch (error) { setError(academicError(error)) }
          finally { setBusy(false) }
        }}>
          <fieldset disabled={busy} className="grid gap-3">
            <Label htmlFor="directory-name">Name</Label>
            <Input id="directory-name" required maxLength={120} value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
            {directory === 'teachers' && <><Label htmlFor="teacher-email">Login email</Label><Input id="teacher-email" type="email" maxLength={254}
              value={editing.email ?? ''} onChange={(event) => setEditing({ ...editing, email: event.target.value })} />
              <AcademicSelect id="teacher-employment" label="Employment" value={editing.employment_type ?? ''}
                options={[{ value: '', label: 'Select employment' }, { value: 'unspecified', label: 'Needs classification' }, { value: 'part_time', label: 'Part-time' }, { value: 'full_time', label: 'Full-time' }]}
                onChange={(value) => setEditing({ ...editing, employment_type: value })} />
            </>}
            {directory === 'modules' && <><AcademicSelect id="module-track" label="Category" value={editing.track ?? ''} options={[
              { value: '', label: 'Select category' }, { value: 'JK', label: 'JK' }, { value: 'LK', label: 'LK' },
            ]} onChange={(value) => setEditing({ ...editing, track: value })} />
              <AcademicSelect id="module-age" label="Age range" value={editing.age_range ?? ''} options={[{ value: '', label: 'Unspecified' }, ...moduleAgeOptions(editing.track).map(([value, label]) => ({ value, label }))]}
                onChange={(value) => setEditing({ ...editing, age_range: value as Entry['age_range'] || null })} /></>}
            {directory === 'students' && <>
              <Label htmlFor="parent-name">Parent name</Label><Input id="parent-name" maxLength={120} value={editing.parent_name ?? ''} onChange={(event) => setEditing({ ...editing, parent_name: event.target.value })} />
              <Label htmlFor="student-phone">Contact number</Label>
              <div className="flex items-center gap-2">
                <Input id="student-phone" type="tel" autoComplete="tel" className="min-w-0 flex-1" maxLength={40} value={editing.phone ?? ''} onChange={(event) => setEditing({ ...editing, phone: event.target.value })} />
                {whatsapp ? <Button type="button" variant="outline" className="shrink-0" asChild>
                  <a href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label="Open WhatsApp"><MessageCircle aria-hidden="true" />WhatsApp</a>
                </Button> : <Button type="button" variant="outline" className="shrink-0" disabled title="Enter a valid contact number to open WhatsApp"><MessageCircle aria-hidden="true" />WhatsApp</Button>}
              </div>
            </>}
            <AcademicSelect id="directory-active" label="Status" value={editing.active ? 'active' : 'archived'}
              options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]}
              onChange={(value) => setEditing({ ...editing, active: value === 'active' })} />
          </fieldset>
          {error && <p role="alert" className="field-error">{error}</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</Button><Button disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></DialogFooter>
        </form>}
      </DialogContent>
    </Dialog>
  </div>
}
