import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { EvaluationHistory } from './history'
import { ReportPreview } from './report-preview'
import { EvaluationForm } from './evaluation-form'
import { Summary } from './summary'
import { ShareEvaluation } from './share-evaluation'
import { loadEvaluationHistory, savePrivateEvaluations } from '@/lib/shared-history'
import { reportData } from '@/lib/report'
import type { Report } from '@/lib/report'
import { assess, defaultThresholds, evaluationSchema } from '@/lib/evaluation'
import type { Evaluation, SavedEvaluation } from '@/lib/evaluation'

export function HistoricalMucResults({ client }: { client: SupabaseClient }) {
  const [records, setRecords] = useState<SavedEvaluation[]>()
  const [report, setReport] = useState<Report | null>(null)
  const [editing, setEditing] = useState<SavedEvaluation | null>(null)
  const [sharing, setSharing] = useState<SavedEvaluation | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const { data: { user }, error } = await client.auth.getUser()
      if (error || !user) { setFailed(true); return }
      const [shared, own] = await Promise.all([
        loadEvaluationHistory(client, controller.signal),
        loadEvaluationHistory(client, controller.signal, user.id),
      ])
      if (controller.signal.aborted) return
      if (shared.incomplete || own.incomplete) setFailed(true)
      const merged = new Map<string, SavedEvaluation>()
      for (const row of [...shared.records, ...own.records]) merged.set(row.id, row)
      setRecords([...merged.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt)))
    })()
    return () => controller.abort()
  }, [client])

  async function reload() {
    const { data: { user } } = await client.auth.getUser()
    if (!user) return
    const controller = new AbortController()
    const [shared, own] = await Promise.all([loadEvaluationHistory(client, controller.signal), loadEvaluationHistory(client, controller.signal, user.id)])
    const merged = new Map<string, SavedEvaluation>()
    for (const row of [...shared.records, ...own.records]) merged.set(row.id, row)
    setRecords([...merged.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt)))
  }

  async function saveEdit(evaluation: Evaluation) {
    if (!editing) return
    const parsed = evaluationSchema.safeParse(evaluation)
    const { data: { user } } = await client.auth.getUser()
    if (!parsed.success || !user) { toast.error('Complete the evaluation fields and all rubric ratings.'); return }
    const updated = { ...editing, savedAt: new Date().toISOString(), evaluation: parsed.data }
    const { error } = await client.from('muc_private_evaluations').upsert({ id: updated.id, owner_id: user.id, saved_at: updated.savedAt, evaluation: updated.evaluation, thresholds: updated.thresholds }, { onConflict: 'owner_id,id' })
    if (error) { toast.error('Could not save the historical evaluation.'); return }
    const { data: shared } = await client.from('muc_shared_evaluations').select('id').eq('id', updated.id).maybeSingle()
    if (shared) {
      const result = await client.from('muc_shared_evaluations').update({ evaluation: updated.evaluation, thresholds: updated.thresholds, shared_at: updated.savedAt }).eq('id', updated.id)
      if (result.error) toast.error('Private copy saved, but the shared report could not be updated.')
    }
    setEditing(null)
    await reload()
    toast.success('Historical evaluation updated.')
  }

  async function duplicate(record: SavedEvaluation) {
    const { data: { user } } = await client.auth.getUser()
    if (!user) return
    const copy = { ...record, id: crypto.randomUUID(), savedAt: new Date().toISOString() }
    const { error } = await client.from('muc_private_evaluations').insert({ id: copy.id, owner_id: user.id, saved_at: copy.savedAt, evaluation: copy.evaluation, thresholds: copy.thresholds })
    if (error) { toast.error('Could not duplicate this evaluation.'); return }
    await reload()
    toast.success('Evaluation duplicated as a private report.')
  }

  async function remove(record: SavedEvaluation) {
    if (!window.confirm(`Delete the historical MUC evaluation for ${record.evaluation.candidate}?`)) return
    const { data: { user } } = await client.auth.getUser()
    if (!user) return
    const { error } = await client.rpc('muc_delete_trainer_evaluation', { evaluation_id: record.id, expected_owner: user.id })
    if (error) { toast.error('Could not delete this historical evaluation.'); return }
    await reload()
    toast.success('Historical evaluation deleted.')
  }

  return <section className="space-y-4 min-w-0">
    <header><h1>Historical MUC Results</h1><p className="text-sm text-muted-foreground">Previous MUC evaluations saved before Teach Lab.</p></header>
    {failed && <p role="status" className="text-sm text-muted-foreground">Some historical reports could not be loaded.</p>}
    {!records ? <p role="status">Loading historical evaluations…</p> : <EvaluationHistory title="Historical MUC Results" records={records} onPreview={row => setReport(reportData(row.evaluation, row.thresholds))} onEdit={setEditing} onDuplicate={row => void duplicate(row)} onDelete={row => void remove(row)} onShare={setSharing} />}
    <ReportPreview report={report} onClose={() => setReport(null)} />
    {editing && <HistoricalEdit record={editing} onClose={() => setEditing(null)} onSave={saveEdit} />}
    {sharing && <ShareEvaluation client={client} record={sharing} onBeforeUnpublish={async () => {
      const { data: { user } } = await client.auth.getUser()
      return !!user && savePrivateEvaluations(client, user.id, [sharing], 'preserve')
    }} onUpdated={() => void reload()} onClose={() => setSharing(null)} />}
  </section>
}

function HistoricalEdit({ record, onClose, onSave }: { record: SavedEvaluation; onClose: () => void; onSave: (value: Evaluation) => Promise<void> }) {
  const form = useForm<Evaluation>({ defaultValues: record.evaluation })
  const values = useWatch({ control: form.control }) as Evaluation
  const result = assess(values, record.thresholds ?? defaultThresholds)
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-6xl">
    <DialogHeader><DialogTitle>Edit historical evaluation</DialogTitle><DialogDescription>Update the saved MUC report and its recommendation.</DialogDescription></DialogHeader>
    <div className="evaluation-layout"><EvaluationForm form={form} result={result} notes={values.notes}/><Summary result={result} notes={values.notes} override={values.override}/></div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => void onSave(form.getValues())}>Save changes</Button></DialogFooter>
  </DialogContent></Dialog>
}
