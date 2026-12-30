import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { CalendarDays, ChevronDown, Info, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller } from 'react-hook-form'
import type { UseFormReturn } from 'react-hook-form'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { assess, detailFields, formatDate, localDate, ratingLabels } from '@/lib/evaluation'
import type { Evaluation } from '@/lib/evaluation'
import { DirectoryField } from './directory-field'
import { supabase } from '@/lib/supabase'
import type { SupabaseClient } from '@supabase/supabase-js'
import './evaluation.css'

type Props = { detailsMode?: 'booking' | 'correction'; polishClient?: SupabaseClient; form: UseFormReturn<Evaluation>; result: ReturnType<typeof assess>; notes: string }

const calendarEnd = new Date(new Date().getFullYear() + 10, 11)
const placeholders = { candidate: 'Teacher name', topic: 'Module name', lesson: 'e.g. L1-L4', evaluator: 'e.g. Mr Hanif', branch: 'e.g. Yogyakarta' }

function DateField({ value, onChange, onBlur, invalid }: {
  value: string; onChange: (date: string) => void; onBlur: () => void; invalid: boolean
}) {
  const [open, setOpen] = useState(false)
  const selected = new Date(value + 'T00:00:00')
  const date = Number.isNaN(selected.valueOf()) ? undefined : selected
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id="field-date" type="button" variant="outline" className="detail-trigger" aria-invalid={invalid}
          aria-describedby={invalid ? 'error-date' : undefined} onBlur={onBlur}>
          <CalendarDays aria-hidden="true" />
          {date ? formatDate(value) : 'Select a date'}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar mode="single" selected={date} defaultMonth={date} autoFocus captionLayout="dropdown"
          startMonth={new Date(1900, 0)} endMonth={calendarEnd}
          onSelect={(next) => { if (next) { onChange(localDate(next)); setOpen(false) } }} />
        <div className="border-t p-2">
          <Button type="button" variant="outline" className="w-full" onClick={() => { onChange(localDate(new Date())); setOpen(false) }}>Today</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function ReportModule({ client, value, onChange, invalid }: {
  client: SupabaseClient; value: string; onChange: (name: string) => void; invalid: boolean
}) {
  const [open, setOpen] = useState(false)
  const [modules, setModules] = useState<string[] | null>()
  const [search, setSearch] = useState('')
  useEffect(() => {
    if (!open || modules !== undefined) return
    let active = true
    void client.rpc('muc_management_evaluation_groups').then(({ data, error }) => {
      if (!active) return
      if (error || !Array.isArray(data)) setModules(null)
      else setModules([...new Set<string>(data.map(row => row.module))])
    })
    return () => { active = false }
  }, [client, open, modules])

  const matches = modules?.filter(name => name.toLowerCase().includes(search.trim().toLowerCase()))
  return <div className="flex min-w-0">
    <Input id="field-topic" value={value} onChange={event => onChange(event.target.value)} maxLength={120}
      aria-required="true" aria-invalid={invalid} aria-describedby={invalid ? 'error-topic' : undefined}
      placeholder="Module name" className="min-w-0 rounded-r-none" />
    <Popover open={open} onOpenChange={next => {
      setOpen(next)
      if (!next) { setSearch(''); if (modules === null) setModules(undefined) }
    }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" aria-label="Choose module" className="h-auto rounded-l-none border-l-0"><ChevronDown /></Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Choose module" className="w-80 max-w-[calc(100vw-2rem)]">
        <Input type="search" aria-label="Search modules" placeholder="Search modules" value={search} onChange={event => setSearch(event.target.value)} />
        {modules === undefined ? <p role="status">Loading modules…</p> : modules === null ? <p role="alert">Could not load modules. Type the name in the report or reopen this list to retry.</p> :
          <div className="max-h-60 overflow-y-auto">
            {matches?.map(name => <Button key={name} type="button" variant="ghost" className="w-full justify-start h-auto whitespace-normal text-left"
              aria-pressed={name === value} onClick={() => { onChange(name); setOpen(false); setSearch('') }}>{name}</Button>)}
            {!matches?.length && <p role="status">No matching modules. You can type the name in the report.</p>}
          </div>}
      </PopoverContent>
    </Popover>
  </div>
}

export function EvaluationForm({ detailsMode, polishClient, form, result, notes }: Props) {
  const { control, register, formState: { errors } } = form
  const [polished, setPolished] = useState<string | null>(null)
  const [polishing, setPolishing] = useState(false)

  async function requestPolish() {
    if (polishing || !notes.trim()) return
    setPolishing(true)
    try {
      const token = (await (polishClient ?? supabase)?.auth.getSession())?.data.session?.access_token
      const response = await fetch('/api/polish-notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify({ notes, teacherName: form.getValues('candidate') }),
        signal: AbortSignal.timeout(35_000),
      })
      const result = await response.json()
      if (!response.ok || typeof result.notes !== 'string') {
        throw new Error(result.error || 'Gemini did not return polished notes.')
      }
      if (form.getValues('notes') !== notes) {
        toast.info('The notes changed. Run Polish Notes again to use the latest version.')
        return
      }
      setPolished(result.notes)
    } catch (error) {
      toast.error(error instanceof DOMException && error.name === 'TimeoutError' ? 'Polishing timed out. Please try again.'
        : error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'The notes service is unavailable. Please try again.')
    } finally {
      setPolishing(false)
    }
  }
  return (
    <div className="evaluation-fields">
      <Card className="workspace-card candidate-section">
        <CardHeader className="section-heading">
          <div>
            <CardTitle><h2>Candidate Information</h2></CardTitle>
          </div>
        </CardHeader>
        <CardContent className="details-grid">
          {detailFields.map(([name, label]) => (
            <div className="field" key={name} data-field={name}>
              <Label htmlFor={'field-' + name}>{label} {name !== 'lesson' && <span className="required" aria-hidden="true">*</span>}</Label>
              {name === 'topic' && detailsMode && polishClient ? (
                <Controller name="topic" control={control} render={({ field }) => (
                  <ReportModule client={polishClient} value={field.value} onChange={field.onChange} invalid={!!errors.topic} />
                )} />
              ) : detailsMode === 'booking' ? <Input id={'field-' + name} readOnly value={form.getValues(name) ?? ''} /> : detailsMode !== 'correction' && (name === 'candidate' || name === 'topic') ? (
                <Controller name={name} control={control} render={({ field }) => (
                  <DirectoryField id={name} directory={name === 'candidate' ? 'teacher' : 'module'} value={field.value}
                    onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref} invalid={!!errors[name]} />
                )} />
              ) : name === 'date' ? (
                <Controller name="date" control={control} render={({ field }) => (
                  <DateField value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.date} />
                )} />
              ) : (
                <Input id={'field-' + name} placeholder={placeholders[name]} maxLength={120} aria-required={name !== 'lesson' || undefined}
                  aria-invalid={!!errors[name]} aria-describedby={errors[name] ? 'error-' + name : undefined} {...register(name)} />
              )}
              {errors[name] && <p className="field-error" id={'error-' + name}>{errors[name]?.message}</p>}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="workspace-card rubric-card">
        <CardHeader className="section-heading">
          <div>
            <CardTitle><h2>Assessment Rubric</h2></CardTitle>

          </div>
          <span className="rubric-completion">{result.assessed} / {result.breakdown.length} assessed</span>
        </CardHeader>
        <CardContent>
          <ul className="rating-legend" aria-label="Rating scale">
            {ratingLabels.map((label, index) => <li key={label}><span>{index + 1}</span>{label}</li>)}
          </ul>
          <div className="rubric-grid rubric-head" aria-hidden="true"><span>Assessment Criterion</span><span>Weight</span><span>Rating</span><span>Score</span></div>
          {result.breakdown.map(({ id, label, guidance, weight, rating, weighted }) => (
            <div key={id} className="rubric-grid rubric-row" data-assessed={!!rating || undefined}>
              <div className="criterion-name">
                <span id={'criterion-' + id}>{label}</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button className="guidance" type="button" aria-label={label + ' guidance'}><Info size={14} /></button>
                  </TooltipTrigger>
                  <TooltipContent>{guidance}</TooltipContent>
                </Tooltip>
                <span className="mobile-weight">{weight} pts</span>
              </div>
              <span className="weight">{weight} pts</span>
              <Controller control={control} name={`ratings.${id}` as const} render={({ field }) => (
                <ToggleGroup type="single" value={String(field.value ?? '')} onValueChange={(value) => { if (value) field.onChange(Number(value)) }}
                  aria-labelledby={'criterion-' + id} className="rating-group" variant="outline">
                  {ratingLabels.map((description, index) => (
                    <ToggleGroupItem key={description} value={String(index + 1)} aria-label={(index + 1) + ' ' + description}>
                      {index + 1}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )} />
              <span className="row-score">{rating ? <>{rating}/5 <small>({weighted}/{weight})</small></> : '—'}</span>
            </div>
          ))}
          {errors.ratings && <p className="field-error rubric-error" role="alert">{errors.ratings.message}</p>}
        </CardContent>
      </Card>

      <Card className="workspace-card evaluation-notes-section">
        <CardHeader className="section-heading">
          <div>
            <CardTitle><h2><label htmlFor="evaluation-notes">Supervisor Notes</label></h2></CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <Textarea id="evaluation-notes" className="notes-input" placeholder="Add observations from the session…" maxLength={4000}
            aria-invalid={!!errors.notes} aria-describedby={errors.notes ? 'notes-error notes-count' : 'notes-count'} {...register('notes')} />
          {errors.notes && <p className="field-error" id="notes-error">{errors.notes.message}</p>}
          <div className="evaluation-notes-tools">
            {(detailsMode !== 'booking' || polishClient) && <Dialog open={polished !== null} onOpenChange={(open) => { if (!open) setPolished(null) }}>
                <Button type="button" variant="outline" aria-busy={polishing} disabled={polishing || !notes.trim()} onClick={() => void requestPolish()}>
                  {polishing ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <GeminiMark />} {polishing ? 'Polishing…' : 'Polish Notes'}
                </Button>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Review Polished Notes</DialogTitle>
                  <DialogDescription>Review and edit the suggested wording before applying it.</DialogDescription>
                </DialogHeader>
                <Textarea aria-label="Polished notes" className="min-h-40" value={polished ?? ''}
                  onChange={(event) => setPolished(event.target.value)} />
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setPolished(null)}>Cancel</Button>
                  <Button type="button" disabled={!polished?.trim() || polished.length > 4000}
                    onClick={() => {
                      if (polished === null) return
                      form.setValue('notes', polished.trim(), { shouldDirty: true, shouldValidate: true })
                      setPolished(null)
                    }}>Apply Notes</Button>
                </DialogFooter>
                {(polished?.length ?? 0) > 4000 && <p className="field-error" role="alert">Use 4,000 characters or fewer.</p>}
              </DialogContent>
            </Dialog>}
            <p className="notes-count" id="notes-count">{notes.length.toLocaleString('en-US')} / 4,000</p>
          </div>

        </CardContent>
      </Card>
    </div>
  )
}

function GeminiMark() {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none">
    <path d="M12 1.8c1.1 5.1 3.1 7.1 10.2 10.2C15.1 15.1 13.1 17.1 12 22.2 10.9 17.1 8.9 15.1 1.8 12 8.9 8.9 10.9 6.9 12 1.8Z" fill="url(#gemini-mark-gradient)"/>
    <defs><linearGradient id="gemini-mark-gradient" x1="2" y1="22" x2="22" y2="2" gradientUnits="userSpaceOnUse"><stop stopColor="#4285F4"/><stop offset=".5" stopColor="#9B72CB"/><stop offset="1" stopColor="#D96570"/></linearGradient></defs>
  </svg>
}
