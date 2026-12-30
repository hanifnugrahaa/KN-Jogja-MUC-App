import { managementError } from '@/lib/management-errors'
import { ManagementStatus } from '@/components/management-status'
import { useEffect, useLayoutEffect, useState } from 'react'
import { useWorkspaceDraft } from '@/lib/workspace-draft'
import { toast } from 'sonner'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ReportPreview } from './report-preview'
import { reportData } from '@/lib/report'
import { loadPublishedSignature } from '@/lib/report-signature'
import type { Report } from '@/lib/report'

import { TooltipProvider } from '@/components/ui/tooltip'
import { assess, defaultThresholds, draftSchema, evaluationSchema, formatDate, rubric } from '@/lib/evaluation'
import { EvaluationForm } from './evaluation-form'
import { Summary } from './summary'

const detailsSchema = draftSchema.extend({ assessed: z.string(), mode: z.string(), override: z.literal('automatic') })
const draft = z.object({ details: detailsSchema, revision: z.number(), choices: z.array(z.string()), groups: z.array(z.object({ module: z.string(), group_code: z.string(), lessons: z.array(z.string()) })), checked_out: z.boolean() })
const history = z.array(z.object({ id: z.uuid(), version: z.uuid(), group_code: z.string().optional(), details: detailsSchema, score: z.number(), publication_id: z.uuid().nullable().optional(), published_at: z.string().nullable().optional(), include_notes: z.boolean().optional(), recommendation: z.string().nullable().optional(), can_retake: z.boolean() }))
type EditorProps = { client: SupabaseClient; id: string; back: (message: string) => void }

export function BookingEvaluation(props: EditorProps) {
  const { client, id, back } = props
  const [loaded, setLoaded] = useState<z.infer<typeof draft> | null>()
  useEffect(() => {
    let active = true
    void client.rpc('muc_evaluate', { target: id }).then(({ data }) => {
      if (active) setLoaded(draft.safeParse(data).data ?? null)
    })
    return () => { active = false }
  }, [client, id])
  if (loaded === undefined) return <p>Opening evaluation…</p>
  if (!loaded) return <div role="alert">Could not open this evaluation. <Button onClick={() => back('')}>Back to schedule</Button></div>
  return <Editor {...props} initial={loaded} />
}

function useAssessedLesson(initial: z.infer<typeof draft>['details'], groups: z.infer<typeof draft>['groups'], topic: string, group?: string) {
  const choices = groups.find(g => g.module === topic && g.group_code === group)?.lessons ?? []
  const [selection, setSelection] = useState({ topic: initial.topic, lesson: initial.lesson, assessed: initial.assessed })
  const lesson = selection.topic === topic && selection.lesson === group && choices.includes(selection.assessed) ? selection.assessed : ''
  function setLesson(assessed: string, module = topic, lessonGroup = group) { setSelection({ topic: module, lesson: lessonGroup, assessed }) }
  const field = <label className="grid gap-1 text-sm font-medium">Assessed Lesson
    <select className="management-select" disabled={!choices.length} value={lesson} onChange={event => setLesson(event.target.value)}>
      <option value="">{choices.length ? 'Choose a lesson' : 'Select a lesson group first'}</option>
      {choices.map(code => <option key={code}>{code}</option>)}
    </select>
  </label>
  return { lesson, setLesson, field, validGroup: choices.length > 0 }
}

function rpcFields(payload: string) {
  const { lesson, ...fields } = JSON.parse(payload)
  return { ...fields, lesson_group: lesson }
}

function Editor({ client, id, back, initial }: EditorProps & { initial: z.infer<typeof draft> }) {
  const [local,setLocal]=useWorkspaceDraft<{revision:number;payload:string}|null>('evaluation.'+id,null)
  const serverPayload = JSON.stringify({ assessed: initial.details.assessed, topic: initial.details.topic, lesson: initial.details.lesson, notes: initial.details.notes, ratings: initial.details.ratings })
  const localDetails=(()=>{try{return local?detailsSchema.safeParse({...initial.details,...JSON.parse(local.payload)}).data:undefined}catch{return undefined}})()
  const recover=!!localDetails&&local?.revision===initial.revision
  const [conflict,setConflict]=useState(!!localDetails&&!recover&&local?.payload!==serverPayload)
  const form = useForm<Parameters<typeof assess>[0]>({ defaultValues: recover?localDetails:initial.details })
  const [ratings, notes, topic, group] = useWatch({ control: form.control, name: ['ratings', 'notes', 'topic', 'lesson'] })
  const values = { ...initial.details, ratings, notes, topic, lesson: group }
  const result = assess(values, defaultThresholds)
  const { lesson, setLesson, field, validGroup } = useAssessedLesson(recover ? localDetails! : initial.details, initial.groups, topic, group)
  const [revision, setRevision] = useState(initial.revision)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const payload = JSON.stringify({ assessed: lesson, topic, lesson: group, notes: values.notes, ratings: values.ratings })
  const [saved, setSaved] = useState(serverPayload)
  const dirty = saved !== payload

  useLayoutEffect(()=>{if(!conflict)setLocal(dirty?{revision,payload}:null)},[dirty,revision,payload,conflict,setLocal])

  useEffect(() => {
    if (!dirty || busy || error || conflict || !validGroup) return
    const timer = window.setTimeout(async () => {
      setBusy(true)
      const { data, error } = await client.rpc('muc_evaluate', {
        target: id, operation: 'draft', expected_revision: revision, ...rpcFields(payload),
      })
      if (error || !data) setError(managementError(error,'Draft not saved. Retry or reopen the latest version if another tab changed it.'))
      else {
        setSaved(payload)
        setRevision(data.revision)
      }
      setBusy(false)
    }, 350)
    return () => clearTimeout(timer)
  }, [client, id, payload, dirty, revision, busy, error, conflict, validGroup])

  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, dirty])

  async function save(operation: 'save' | 'finish') {
    setBusy(true)
    const { data, error } = await client.rpc('muc_evaluate', {
      target: id, operation, expected_revision: revision, ...rpcFields(payload),
    })
    if (error || !data) {
      setError(managementError(error,'Could not confirm the result. Check submissions and evaluation history before retrying.'))
      setBusy(false)
      return
    }
    setLocal(null)
    back(values.lesson + ' · ' + data.score + '/100 · ' + (data.score >= 60 ? 'Pass' : 'Retake MUC') +
      (operation === 'save' && !initial.checked_out ? ' · Check out when the session ends.' : ''))
  }
  const disabled = !validGroup || !lesson || result.assessed !== rubric.length || busy || dirty || conflict
  return <TooltipProvider><section className="evaluation-workspace min-w-0 space-y-4">
    <Button variant="outline" disabled={busy || (dirty && !error && validGroup)} onClick={() => back('')}>Back to schedule</Button>
    <h1>MUC Evaluation</h1>
    <p className="text-sm text-muted-foreground">A passing score qualifies the selected module and lesson group.</p>
    {field}
    <div className="evaluation-layout">
      <EvaluationForm detailsMode="booking" groups={initial.groups} polishClient={client} form={form} result={result} notes={values.notes} />
      <Summary result={result} notes={values.notes} override="automatic" />
    </div>
    {conflict&&localDetails&&<div role="alert" className="management-learning-error">The server evaluation changed while this device had a draft. Review before restoring your local ratings and notes.<div className="flex flex-wrap gap-2 mt-2"><Button variant="outline" onClick={()=>{setLocal(null);setConflict(false)}}>Keep latest version</Button><Button onClick={()=>{form.reset(localDetails);setLesson(localDetails.assessed,localDetails.topic,localDetails.lesson);setConflict(false)}}>Restore local draft</Button></div></div>}
    {error && <p role="alert" className="management-learning-error">{error} <Button variant="outline" onClick={() => setError('')}>Retry</Button></p>}
    <div className="flex flex-wrap items-center gap-3 border-t py-4">
      <span role="status" className="mr-auto text-sm">{error ? '' : !validGroup ? 'Choose a module and lesson group to save.' : dirty ? 'Saving draft…' : revision ? 'Draft saved' : 'Private draft'}</span>
      {!lesson && <span className="text-sm">Select the assessed lesson above.</span>}
      <Button disabled={disabled} variant={initial.checked_out ? 'default' : 'outline'} onClick={() => void save('save')}>{initial.checked_out ? 'Save Evaluation' : 'Save Evaluation Only'}</Button>
      {!initial.checked_out && <Button disabled={disabled} onClick={() => void save('finish')}>Save &amp; Check Out</Button>}
    </div>
  </section></TooltipProvider>
}

export function EvaluationHistory({ client, coordinator, book }: { client: SupabaseClient; coordinator: boolean; book?: (group: string) => void }) {
  const [rows, setRows] = useState<z.infer<typeof history> | null>()
  const [correction, setCorrection] = useState<string>()
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      const { data } = await client.rpc('muc_evaluation_history')
      if (active) setRows(history.safeParse(data).data ?? null)
    }
    void load()
    const timer = setInterval(load, 15000)
    return () => { active = false; clearInterval(timer) }
  }, [client, refresh])
  if (correction) return <CorrectionEvaluation client={client} id={correction} back={() => {setCorrection(undefined); setRefresh(n=>n+1)}} />
  return <section className="min-w-0 space-y-4">
    <h1>{coordinator ? 'Evaluation History' : 'My Evaluations'}</h1>
    {rows === null ? <p role="alert">Could not load evaluations.</p> : !rows ? <p>Loading evaluations…</p> : !rows.length && <p>No saved evaluations yet.</p>}
    {rows?.map(row => <ResultCard key={row.id} client={client} coordinator={coordinator} row={{
      ...row, publication_id:row.publication_id??null, include_notes:row.include_notes??false,
    }} book={book} correct={coordinator ? () => setCorrection(row.id) : undefined} onPublicationChange={() => setRefresh(n => n + 1)} />)}
  </section>
}


type ResultRow = z.infer<typeof history>[number]
function ResultCard({client,coordinator,row,book,correct,onPublicationChange}:{client:SupabaseClient;coordinator:boolean;row:ResultRow;book?: (group:string)=>void;correct?:()=>void;onPublicationChange:()=>void}) {
 const share=!!row.publication_id
 const [include,setInclude]=useState(row.include_notes)
 const [busy,setBusy]=useState(false)
 const [preview,setPreview]=useState<Report|null>(null)
 const result=assess(row.details,defaultThresholds)
 async function openPreview(){
  const report:Report=reportData({...row.details,notes:include?row.details.notes:''},defaultThresholds)
  try{if(report.evaluatorRole)report.signature=await loadPublishedSignature(client,row.id)}catch{}
  setPreview(report)
 }
 async function publish(){
  setBusy(true)
  const {error}=await client.rpc('muc_set_publication',{target:row.id,publish:!share,include_notes:include,expected_id:row.publication_id})
  setBusy(false)
  if(error){toast.error('Could not update publication. Reload and try again.');return}
  onPublicationChange()
 }
 return <Card><CardContent className="space-y-3 py-4">
  <h2 className="font-semibold">{row.details.candidate} · {row.details.topic} · {row.details.lesson}</h2>
  <p className="text-sm">{formatDate(row.details.date)} · {row.details.mode} · Assessed lesson {row.details.assessed} · {row.details.evaluator}</p>
  <div className="flex flex-wrap items-center gap-2"><strong className="text-xl tabular-nums">{row.score}<small className="text-muted-foreground text-sm">/100</small></strong><ManagementStatus>{row.score>=60?'Pass':'Retake MUC'}</ManagementStatus><span className="text-sm">{result.recommendation}</span></div>
  {coordinator && <>
   <ManagementStatus>{share?'Published':'Private'}</ManagementStatus>
   <label className="flex items-center gap-2 text-sm"><Input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)} className="size-4"/>Include Supervisor Notes</label>
   <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>void openPreview()}>Preview Report</Button>
   <Button disabled={busy||(!share&&row.score<60)} onClick={()=>void publish()}>{busy?'Saving…':share?'Unpublish':'Publish'}</Button><Button variant="outline" onClick={correct}>Correct evaluation</Button></div>
  </>}
  {book && row.can_retake && <Button onClick={()=>book(row.version+'/'+(row.group_code ?? row.details.lesson))}>Book Retake</Button>}
  <ReportPreview report={preview} onClose={()=>setPreview(null)}/>
 </CardContent></Card>
}

const correctionSchema = draft.omit({checked_out:true}).extend({history:z.array(z.object({previous_score:z.number(),next_score:z.number(),reason:z.string(),changed_at:z.string()}))})
function CorrectionEvaluation({client,id,back}:{client:SupabaseClient;id:string;back:()=>void}) {
  const [data,setData]=useState<z.infer<typeof correctionSchema>|null>()
  useEffect(()=>{let active=true;void client.rpc('muc_management_correction_details',{target:id}).then(r=>{if(active)setData(correctionSchema.safeParse(r.data).data??null)});return()=>{active=false}},[client,id])
  if(data===undefined)return <p>Loading evaluation…</p>
  if(!data)return <p role="alert">Could not load evaluation. <Button onClick={back}>Back</Button></p>
  return <CorrectionForm client={client} id={id} initial={data} back={back}/>
}
function CorrectionForm({client,id,initial,back}:{client:SupabaseClient;id:string;initial:z.infer<typeof correctionSchema>;back:()=>void}) {
  const form = useForm<Parameters<typeof assess>[0]>({
    defaultValues: initial.details,
    resolver: zodResolver(evaluationSchema),
  })
  const [ratings, notes, topic, group] = useWatch({ control: form.control, name: ['ratings', 'notes', 'topic', 'lesson'] })
  const { lesson, field } = useAssessedLesson(initial.details, initial.groups, topic, group)
  const moved = topic !== initial.details.topic || group !== initial.details.lesson
  const [reason,setReason]=useState('')
  const busy = form.formState.isSubmitting
  const result = assess({ ...initial.details, ratings, notes }, defaultThresholds)

  const save = form.handleSubmit(async ({ candidate, topic, lesson: group, evaluator, date, branch, ratings, notes }) => {
    const { error } = await client.rpc('muc_management_correct_evaluation', {
      target: id, expected_revision: initial.revision, assessed: lesson, ratings, notes, reason,
      report_fields: { candidate, topic, lesson: group ?? '', evaluator, date, branch },
    })
    if (error) {
      toast.error(managementError(error, 'Could not save the correction. Reopen the evaluation if another coordinator changed it.'))
      return
    }
    toast.success('Evaluation corrected.')
    back()
  })
  return <TooltipProvider><section className="space-y-4 min-w-0"><Button variant="outline" disabled={busy} onClick={back}>Back to history</Button><h1>Correct evaluation</h1>
    {field}
    {moved && <p role="status" className="text-sm text-muted-foreground">
      {initial.details.topic} · {initial.details.lesson} → {topic} · {group || 'Choose a lesson group'}.
      {' '}{result.score >= 60 ? 'Saving moves the pass to the selected group.' : 'The selected group will require a retake.'}
    </p>}
    <div className="evaluation-layout"><EvaluationForm detailsMode="correction" groups={initial.groups} polishClient={client} form={form} result={result} notes={notes}/><Summary result={result} notes={notes} override="automatic"/></div>
    <label className="grid gap-1">Reason for correction<Input value={reason} maxLength={1500} onChange={e=>setReason(e.target.value)}/></label>
    {!lesson && <p role="status" className="text-sm">Select the assessed lesson above to save the correction.</p>}
    <Button disabled={busy||!lesson||!reason.trim()||result.assessed!==rubric.length} onClick={()=>void save()}>Save correction</Button>
    {!!initial.history.length&&<section><h2>Correction history</h2>{initial.history.map((r,i)=><p key={i}>{formatDate(r.changed_at.slice(0,10))} · {r.previous_score} → {r.next_score} · {r.reason}</p>)}</section>}
  </section></TooltipProvider>
}

