import { managementError } from '@/lib/management-errors'
import { useWorkspaceDraft } from '@/lib/workspace-draft'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { MonthlyTask } from '@/lib/management-learning'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'

const limit = 5 * 1024 * 1024
const drivePattern = /^https:\/\/(drive\.google\.com\/(file\/d\/|drive\/(u\/\d+\/)?folders\/|open\?id=)|docs\.google\.com\/(document|spreadsheets|presentation|forms|drawings)\/d\/)[\w-]+([/?#&][^\s\\]*)?$/
const files = z.array(z.object({ path: z.string(), size: z.number() }))
const timestamp = (date: string) => new Date(date).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) + ' WIB'
const schema = z.object({
  revision: z.number(), drive: z.string(), submitted: z.boolean(),
  files, submitted_at: z.string().nullable(),
  editing: z.boolean().optional(), keep_files: z.boolean().optional(), retained_files: files.optional(),
  versions: z.array(z.object({ revision:z.number(), drive:z.string(), files, submitted_at:z.string() })).optional(),
  history: z.array(z.object({ files, drive: z.string(), reason: z.string(), refused_at: z.string(), submitted_at: z.string() })),
})
type Props = { client: SupabaseClient; task: MonthlyTask; teacher: string; coordinator: boolean; close: (submitted: boolean | 'refused') => void }

export function LessonSubmission({ client, task, teacher, coordinator, close }: Props) {
  const [reason, setReason] = useWorkspaceDraft('lesson.refusal.'+task.id,'')
  const [pending,setPending]=useWorkspaceDraft<{link:string;revision:number;base:string}|null>('lesson.link.'+task.id,null)
  const [initialPending]=useState(()=>z.object({link:z.string(),revision:z.number(),base:z.string()}).safeParse(pending).data)
  const [conflict,setConflict]=useState(false)
  const [reviewTime, setReviewTime] = useState(0)
  const [refusing, setRefusing] = useState(false)
  const [draft, setDraft] = useState<z.infer<typeof schema>>()
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [saveFailed, setSaveFailed] = useState(false)
  const [uploadFailed, setUploadFailed] = useState(false)
  const bucket = client.storage.from('lesson-evidence')
  const target_assignment = task.id
  const total = draft?.files.reduce((sum, file) => sum + file.size, 0) ?? 0
  const dirty = !!draft && link.trim() !== draft.drive
  const valid = drivePattern.test(link.trim())
  const locked = coordinator || (draft?.submitted && !draft.editing) || task.qualified

  useEffect(() => {
    let active = true
    void client.rpc('muc_management_submission', { target_assignment }).then(({ data, error }) => {
      if (!active) return
      const result = schema.safeParse(data)
      if (error || !result.success) return setError('Could not open this lesson. Close and try again.')
      setDraft(result.data)
      setLink(result.data.drive)
      if(!coordinator&&!task.qualified&&(!result.data.submitted||result.data.editing)&&initialPending){
        if(initialPending.link.trim()===result.data.drive)setPending(null)
        else if(initialPending.revision===result.data.revision&&initialPending.base===result.data.drive)setLink(initialPending.link)
        else setConflict(true)
      }
    })
    return () => { active = false }
  }, [client, target_assignment, coordinator, task.qualified, initialPending, setPending])

  useEffect(() => {
    if (!dirty || busy || saveFailed || locked || !draft || conflict) return
    const timer = window.setTimeout(async () => {
      setBusy('Saving draft…')
      const { data, error } = await client.rpc('muc_management_submission', {
        target_assignment, operation: draft.editing ? 'edit-save' : 'save', expected_revision: draft.revision, link,
      })
      const result = schema.safeParse(data)
      if (error || !result.success) setSaveFailed(true)
      else {setDraft(result.data);setPending(previous=>previous?.link===link?null:previous?{...previous,revision:result.data.revision,base:result.data.drive}:null)}
      setBusy('')
    }, 400)
    return () => window.clearTimeout(timer)
  }, [busy, client, dirty, draft, link, locked, saveFailed, target_assignment, conflict, setPending])

  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])

  async function changeFiles(files: File[], remove?: string) {
    if (files.some(f => !f.size || f.name.length > 160) || files.reduce((n, f) => n + f.size, total) > limit) {
      return setError('Choose non-empty files with names up to 160 characters and a combined size of 5 MB or less. For larger projects, use Google Drive.')
    }
    setBusy(remove ? 'Removing file…' : 'Uploading…')
    setError('')
    setUploadFailed(false)
    try {
      if (remove) {
        const result = await bucket.remove([remove])
        if (!result.data?.length) throw new Error()
      }
      for (const file of files) {
        const name = file.name.replace(/[^a-zA-Z0-9_. -]/g, '_')
        const result = await bucket.upload(target_assignment + '/' + crypto.randomUUID() + '/' + name, file, { contentType: 'application/octet-stream' })
        if (result.error) throw result.error
      }
    } catch {
      setError('File change failed. Check the list and try again.')
      setUploadFailed(true)
    } finally {
      const { data } = await client.rpc('muc_management_submission', { target_assignment })
      const result = schema.safeParse(data)
      if (!result.success || result.data.revision !== draft?.revision) {
        setError('Could not verify the current draft. Close and reopen this lesson.')
        setDraft(undefined)
      } else setDraft(result.data)
      setBusy('')
    }
  }

  async function download(path: string) {
    setBusy('Downloading…')
    const { data } = await bucket.download(path)
    setBusy('')
    if (!data) return setError('Download failed. Try again.')
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(data)
    anchor.download = path.split('/').pop()!
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
  }

  async function submit() {
    setBusy('Submitting…')
    const { data } = await client.rpc('muc_management_submission', {
      target_assignment, operation: draft?.editing ? 'edit-submit' : 'submit', expected_revision: draft?.revision, link, expected_files: draft?.files,
    })
    setBusy('')
    if (schema.safeParse(data).data?.submitted){setPending(null);close(true)}
    else setError('Submission could not be confirmed. Reopen this lesson to check the latest draft.')
  }

  async function changeEdit(operation: 'edit'|'replace-files'|'keep-files') {
    if(!draft)return
    setBusy('Saving draft…')
    const {data,error}=await client.rpc('muc_management_submission',{target_assignment,operation,expected_revision:draft.revision,link})
    const next=schema.safeParse(data)
    if(error||!next.success)setError(managementError(error,'Could not edit this submission. Check the evidence and reopen the latest revision before retrying.'))
    else {setDraft(next.data);setLink(next.data.drive)}
    setBusy('')
  }
  async function refuse() {
    setBusy('Requesting revision…')
    const result = await client.rpc('muc_refuse_submission', {
      target_assignment, expected_revision: draft?.revision, reason: reason.trim(),
    })
    setBusy('')
    if (result.error) setError(managementError(result.error,'Could not request a revision. Reopen the lesson to check its status.'))
    else {setReason('');close('refused')}
  }

  const canClose = !busy && (!dirty || saveFailed)
  return <Dialog open onOpenChange={open => { if (!open && canClose) close(false) }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Project Submission</DialogTitle>
        <DialogDescription>{teacher} · {task.module} · {task.unit}</DialogDescription>
      </DialogHeader>
      {draft && <>
        {coordinator && !!draft.versions?.length && <section className="space-y-2"><h3 className="font-semibold">Previous submissions</h3>{draft.versions.map(v=><details key={v.revision}><summary>Revision {v.revision} · {timestamp(v.submitted_at)}</summary>{v.drive&&<a className="block underline" href={v.drive} target="_blank" rel="noreferrer">Drive link</a>}{v.files.map(f=><button key={f.path} className="block underline" onClick={()=>void download(f.path)}>{f.path.split('/').pop()}</button>)}</details>)}</section>}
        {draft.history.length > 0 && <section className="space-y-2 text-sm">
          <h3 className="font-semibold">Revision history</h3>
          {draft.history.map((item, i) => <details key={item.refused_at} open={!draft.submitted && i === 0} className="rounded-lg border bg-muted/40 p-3">
            <summary className="cursor-pointer font-medium">Version {draft.history.length - i} · Revision requested {timestamp(item.refused_at)}</summary>
            <p className="mt-2 whitespace-pre-wrap break-words">{item.reason}</p>
            <p className="my-2 text-xs text-muted-foreground">Submitted {timestamp(item.submitted_at)}</p>
            {item.drive && <a href={item.drive} target="_blank" rel="noreferrer" className="block text-primary underline">Previous Drive link</a>}
            {item.files.map(file => <button key={file.path} className="block break-all text-primary underline" disabled={!!busy} onClick={() => void download(file.path)}>{file.path.split('/').pop()}</button>)}
          </details>)}
        </section>}
        {draft.submitted_at && <p className="text-sm font-medium">Version {draft.history.length + 1} · Submitted {timestamp(draft.submitted_at)}</p>}
        {!coordinator && draft.submitted && !task.qualified && !draft.editing && <Button variant="outline" disabled={!!busy} onClick={()=>void changeEdit('edit')}>Edit submission</Button>}
        {draft.editing && <p className="text-sm">Your previous submission remains valid until you submit this revision.</p>}
        {draft.editing && !!draft.retained_files?.length && <Button variant="outline" disabled={!!busy||dirty} onClick={()=>void changeEdit(draft.keep_files?'replace-files':'keep-files')}>{draft.keep_files?'Replace previous files':'Keep previous files'}</Button>}
        {!locked && <div className="space-y-2">
          <Label htmlFor="project-files">Project files</Label>
          <Input id="project-files" type="file" multiple disabled={!!busy || dirty} onChange={event => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (files.length) void changeFiles(files)
          }} />
          <p className="text-xs text-muted-foreground">{(total / 1048576).toFixed(2)} of 5 MB used · Use Drive for larger files.</p>
        </div>}
        {draft.files.map(file => <div key={file.path} className="flex items-center justify-between gap-2">
          <button className="break-all text-left text-sm text-primary underline" disabled={!!busy} onClick={() => void download(file.path)}>{file.path.split('/').pop()}</button>
          {!locked && !draft.retained_files?.some(f=>f.path===file.path) && <Button variant="ghost" size="sm" disabled={!!busy || dirty} onClick={() => void changeFiles([], file.path)}>Remove</Button>}
        </div>)}
        {locked ? valid && <a href={link} target="_blank" rel="noreferrer" className="text-primary underline">Open in Google Drive</a> :
          <div className="space-y-2">
            <Label htmlFor="project-drive">Google Drive link</Label>
            <Input id="project-drive" type="url" value={link} maxLength={2048} placeholder="https://drive.google.com/…" disabled={!!busy && busy !== 'Saving draft…'}
              onChange={event => { setLink(event.target.value); if(draft)setPending({link:event.target.value,revision:draft.revision,base:draft.drive});setConflict(false);setSaveFailed(false); setError('') }} />
            <p className="text-xs text-muted-foreground">{link.trim() && !valid ? 'Enter a Google Drive sharing link.' : 'Share the project with your Coordinator Teacher.'}</p>
          </div>}
      </>}
      {refusing && <div className="space-y-2">
         {task.booking_start && Date.parse(task.booking_start) > reviewTime && <p role="alert" className="text-sm text-destructive">This will cancel the group booking on {timestamp(task.booking_start)}.</p>}
        <Label htmlFor="revision-reason">What should the teacher revise?</Label>
        <Textarea id="revision-reason" required maxLength={1500} value={reason} disabled={!!busy} onChange={e => setReason(e.target.value)} />
        <p className="text-xs text-muted-foreground">Your feedback will appear in Monthly Task and in the notification email.</p>
      </div>}
      <p role="status"  className="text-sm text-muted-foreground">{busy || (!draft ? error ? '' : 'Loading…' : locked ? draft.submitted ? 'Complete' : 'Revision Required' : dirty ? saveFailed ? '' : 'Saving draft…' : draft.drive || total ? 'Draft saved' : 'Add a file or link to submit.')}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {uploadFailed && <div role="alert">Verify the attached files before submission. <Button variant="outline" onClick={()=>setUploadFailed(false)}>Confirm file list</Button></div>}
      {conflict&&pending&&<div role="alert" className="management-learning-error">This lesson changed since your local draft. Review the current link before restoring your previous input.<div className="flex flex-wrap gap-2 mt-2"><Button variant="outline" onClick={()=>{setPending(null);setConflict(false)}}>Keep current link</Button><Button onClick={()=>{if(draft){setLink(pending.link);setPending({...pending,revision:draft.revision,base:draft.drive});setConflict(false)}}}>Restore local link</Button></div></div>}
      {saveFailed && <div role="alert">Server save failed. Your link remains on this device. <Button variant="outline" onClick={() => setSaveFailed(false)}>Retry</Button></div>}
      <DialogFooter>
        <Button variant="outline" disabled={!canClose} onClick={() => close(false)}>Close</Button>
        {coordinator && draft?.submitted && !task.qualified && (refusing
          ? <Button disabled={!!busy || !reason.trim()} onClick={() => void refuse()}>Confirm revision request</Button>
          : <Button variant="outline" disabled={!!busy} onClick={() => { setReviewTime(Date.now()); setRefusing(true) }}>Request revision</Button>)}
        {!locked && <Button disabled={!draft || dirty || conflict || !!busy || uploadFailed || (link.trim() ? !valid : !total) || total > limit} onClick={() => void submit()}>{draft?.history.length || draft?.editing ? 'Resubmit' : 'Submit'}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}

