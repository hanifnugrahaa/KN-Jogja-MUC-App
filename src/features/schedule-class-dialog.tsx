import { useLayoutEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { ArrowRight, ChevronDown, ChevronRight, Trash2, X } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DirectoryField } from '@/features/directory-field'
import { AcademicPicker } from '@/features/academic-fields'
import type { Module, Teacher } from '@/lib/academic'
import { classSchema, classStatuses, closingMinute, days, roomLabel, rooms, slotMinutes, timeOptions } from '@/lib/weekly-schedule'
import type { ClassDetails, SavedClass } from '@/lib/weekly-schedule'

type Choice = { value: string; label: string }
const dayChoices = days.map((label, index) => ({ label, value: String(index + 1) }))
const roomChoices = rooms.map((value) => ({ value, label: roomLabel(value) }))
const statusChoices = classStatuses.map((value) => ({ value, label: value }))

function ScheduleSelect({ id, label, value, options, onChange }: {
  id: string; label: string; value: string | number; options: Choice[]; onChange: (value: string) => void
}) {
  return <div className="grid gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Select value={String(value)} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  </div>
}

export function ScheduleClassDialog({ initial, original, onClose, onSave, onDelete, restoreFocus, deleteButton, catalog }: {
  initial: ClassDetails; original?: SavedClass; onClose: () => void; restoreFocus: () => void
  onSave: (details: ClassDetails) => Promise<string | undefined>; onDelete: () => void; deleteButton: Ref<HTMLButtonElement>
  catalog?: { teachers: Teacher[]; modules: Module[] }
}) {
  const [draft, setDraft] = useState(initial)
  const [studentName, setStudentName] = useState('')
  const studentInput = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const detailsCard = useRef<HTMLElement>(null)
  const stackOpen = useRef<HTMLButtonElement>(null)
  const mobileDetails = useRef<HTMLButtonElement>(null)
  const detailsClose = useRef<HTMLButtonElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [showDetails, setShowDetails] = useState(!original)
  const [discard, setDiscard] = useState(false)
  const [timeNotice, setTimeNotice] = useState('')
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial) || !!studentName.trim()

  useLayoutEffect(() => {
    if (!showDetails || !dialog.current || !detailsCard.current || window.matchMedia('(min-width: 768px)').matches) return
    const viewport = dialog.current
    const offset = detailsCard.current.getBoundingClientRect().top - viewport.getBoundingClientRect().top
    viewport.scrollBy({
      top: Math.max(0, offset - 12),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }, [showDetails])

  function requestClose() {
    if (saving) return
    if (original && dirty) setDiscard(true)
    else onClose()
  }

  function openDetails() {
    setShowDetails(true)
    requestAnimationFrame(() => detailsClose.current?.focus({ preventScroll: true }))
  }

  function closeDetails() {
    setShowDetails(false)
    requestAnimationFrame(() => {
      const trigger = stackOpen.current?.offsetWidth ? stackOpen.current : mobileDetails.current
      trigger?.focus()
    })
  }

  function change<K extends keyof ClassDetails>(field: K, value: ClassDetails[K]) {
    setDraft((previous) => ({ ...previous, [field]: value }))
    setError('')
    if (field === 'end_minute') setTimeNotice('')
  }

  function changeStart(start: number) {
    if (!original) { change('start_minute', start); return }
    const duration = Math.max(slotMinutes, draft.end_minute - draft.start_minute)
    const end = start + duration
    setDraft({ ...draft, start_minute: start, end_minute: Math.min(end, closingMinute) })
    setError('')
    setTimeNotice(end > closingMinute ? 'End time adjusted to 19:00 WIB.' : '')
  }

  function addStudents(value: string) {
    const incoming = value.split(/\r\n?|\n/).map((name) => name.trim()).filter(Boolean)
    if (!incoming.length) return
    const students = [...draft.students, ...incoming]
    if (students.length > 100 || incoming.some((name) => name.length > 120)) {
      setError('Enter up to 100 student names, with at most 120 characters per name.')
      return
    }
    change('students', students)
    setStudentName('')
    studentInput.current?.focus()
  }

  const detailFields = <>
    <div className="grid gap-1.5">
      <Label htmlFor="class-term">Term</Label>
      <Input id="class-term" value={draft.term} maxLength={80} onChange={(event) => change('term', event.target.value)} />
    </div>
    <div className="grid gap-1.5">
      <Label htmlFor="class-lesson">Lesson</Label>
      <Input id="class-lesson" value={draft.lesson} maxLength={120} onChange={(event) => change('lesson', event.target.value)} />
    </div>
    <div className="col-span-2 grid gap-1.5">
      <Label htmlFor="class-students">Students</Label>
      <div className="overflow-hidden rounded-lg border border-border bg-white">
        <Table aria-label="Student roster" className="table-fixed">
          <TableHeader className="bg-muted">
            <TableRow>
              <TableHead scope="col" className="h-9 w-10 text-center text-xs">No.</TableHead>
              <TableHead scope="col" className="h-9 text-xs">Student Name</TableHead>
              <TableHead scope="col" className="h-9 w-11"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {draft.students.map((name, index) => <TableRow key={`${index}-${name}`} className="odd:bg-white even:bg-muted/35">
              <TableCell className="text-center text-xs text-muted-foreground tabular-nums">{index + 1}</TableCell>
              <TableCell className="whitespace-normal wrap-anywhere">{name}</TableCell>
              <TableCell className="px-1 py-0 text-center">
                <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-destructive"
                  aria-label={`Remove ${name}`} onClick={() => {
                    change('students', draft.students.filter((_, entry) => entry !== index))
                    studentInput.current?.focus()
                  }}><Trash2 aria-hidden="true" /></Button>
              </TableCell>
            </TableRow>)}
            {!draft.students.length && <TableRow><TableCell colSpan={3}
              className="p-3 text-center text-xs text-muted-foreground">No students added yet.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Input ref={studentInput} id="class-students" value={studentName} placeholder="Add a student name"
          className="min-w-0 flex-1"
          onChange={(event) => { setStudentName(event.target.value); setError('') }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            addStudents(studentName)
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData('text')
            if (!/[\r\n]/.test(text)) return
            event.preventDefault()
            addStudents(studentName.slice(0, event.currentTarget.selectionStart ?? 0) +
              text + studentName.slice(event.currentTarget.selectionEnd ?? studentName.length))
          }} />
        <Button type="button" variant="outline" className="h-10 w-32 shrink-0" disabled={!studentName.trim()} onClick={() => addStudents(studentName)}>
          Press Enter
        </Button>
      </div>
    </div>
  </>

  return <><Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
    <DialogContent ref={dialog} data-details-open={!!original && showDetails}
      className={original ? 'schedule-edit-dialog' : 'max-h-[90dvh] overflow-y-auto sm:max-w-lg'} showCloseButton={!original && !saving}
      onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus() }}>
      <form className={original ? 'schedule-edit-form' : 'grid gap-4'} onSubmit={async (event) => {
        event.preventDefault()
        if (saving) return
        const students = studentName.trim() ? [...draft.students, studentName.trim()] : draft.students
        const result = classSchema.safeParse({ ...draft, students })
        if (!result.success) {
          if (result.error.issues[0].path[0] === 'students') setShowDetails(true)
          setError(result.error.issues[0].path[0] === 'students'
            ? 'Enter up to 100 student names, with at most 120 characters per name.' : result.error.issues[0].message)
          return
        }
        setSaving(true)
        const failure = await onSave(result.data)
        if (failure) { setError(failure); setSaving(false) }
      }}>
        <div className={original ? 'schedule-edit-card schedule-edit-main' : 'contents'}>
          <DialogHeader>
            <DialogTitle>{original ? 'Edit Class' : 'New Class'}</DialogTitle>
            <DialogDescription>{original ? original.module : `Repeats every ${days[draft.weekday - 1]}.`}</DialogDescription>
            {original && !saving && <Button type="button" variant="ghost" size="icon-sm" className="absolute top-2 right-2"
              aria-label="Close Edit Class" onClick={requestClose}><X aria-hidden="true" /></Button>}
          </DialogHeader>
          <fieldset className={`grid min-w-0 grid-cols-2 gap-3${original ? ' schedule-edit-fields' : ''}`} disabled={saving}>
            {original && <h3 className="col-span-2 text-sm font-bold">Schedule</h3>}
            <ScheduleSelect id="class-day" label="Day" value={draft.weekday} options={dayChoices} onChange={(value) => change('weekday', Number(value))} />
            <ScheduleSelect id="class-room" label="Room" value={draft.room} options={roomChoices} onChange={(value) => {
              const room = rooms.find((room) => room === value)
              if (room) change('room', room)
            }} />
            <div className={original ? 'schedule-edit-time-range col-span-2' : 'contents'}>
            <ScheduleSelect id="class-start" label="Start (WIB)" value={draft.start_minute} options={timeOptions.slice(0, -1)} onChange={(value) => changeStart(Number(value))} />
              {original && <ArrowRight aria-hidden="true" />}
            <ScheduleSelect id="class-end" label="End (WIB)" value={draft.end_minute} options={timeOptions.slice(1)} onChange={(value) => change('end_minute', Number(value))} />
            </div>
            <div className="schedule-class-duration col-span-2 flex flex-wrap items-center gap-2" role="group" aria-label="Class duration">
              <span className="text-xs text-muted-foreground">Duration</span>
              <div className="schedule-duration-options flex flex-wrap gap-1">
                {[45, 60, 90].map((duration) => {
                  const end = draft.start_minute + duration
                  return <Button key={duration} type="button" variant={draft.end_minute === end ? 'secondary' : 'outline'}
                    size="sm" aria-pressed={draft.end_minute === end} disabled={end > closingMinute}
                    onClick={() => change('end_minute', end)}>{duration} min</Button>
                })}
              </div>
            </div>
            {timeNotice && <p className="col-span-2 text-xs text-muted-foreground" role="status">{timeNotice}</p>}
            {original && <h3 className="col-span-2 mt-1 border-t border-border pt-3 text-sm font-bold">Class</h3>}
            <div className="col-span-2 grid gap-1.5">
              {catalog ? <AcademicPicker id="field-class-module" label="Module" value={draft.module}
                options={catalog.modules.filter((entry) => entry.active || entry.name === draft.module).map((entry) => ({ id: entry.name, name: entry.name, hint: entry.track ?? 'Set JK/LK in Academic Directory' }))}
                onChange={(value) => change('module', value)} /> : <>
                <Label htmlFor="field-class-module">Module</Label>
                <DirectoryField id="class-module" directory="module" value={draft.module} onChange={(value) => change('module', value)} />
              </>}
            </div>
            <div className={`${original ? 'col-span-2 sm:col-span-1' : 'col-span-2'} grid min-w-0 gap-1.5`}>
              {catalog ? <AcademicPicker id="field-class-teacher" label="Teacher" value={draft.teacher}
                options={catalog.teachers.filter((entry) => entry.active || entry.name === draft.teacher).map((entry) => ({ id: entry.name, name: entry.name }))}
                onChange={(value) => change('teacher', value)} /> : <>
                <Label htmlFor="field-class-teacher">Teacher</Label>
                <DirectoryField id="class-teacher" directory="teacher" searchable value={draft.teacher} onChange={(value) => change('teacher', value)} />
              </>}
            </div>
            <ScheduleSelect id="class-status" label="Class Status" value={draft.status} options={statusChoices} onChange={(value) => {
              const status = classStatuses.find((status) => status === value)
              if (status) change('status', status)
            }} />
            {original && <Button ref={mobileDetails} type="button" variant="ghost" className="schedule-details-toggle col-span-2 w-full justify-between"
              aria-expanded={showDetails} aria-controls="schedule-class-details" onClick={showDetails ? closeDetails : openDetails}>
              Class details <ChevronDown aria-hidden="true" className={showDetails ? 'rotate-180' : undefined} />
            </Button>}
            {!original && <div className="col-span-2 grid grid-cols-2 gap-3">{detailFields}</div>}
          </fieldset>
          {error && <p role="alert" className="field-error">{error}</p>}
          <DialogFooter className="gap-2">
            {original && <Button ref={deleteButton} type="button" variant="ghost" className="schedule-delete-class text-destructive sm:mr-auto" disabled={saving} onClick={onDelete}><Trash2 aria-hidden="true" /> <span>Delete class</span></Button>}
            <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>Cancel</Button>
            <Button type="submit" disabled={saving || (!!original && !dirty)}>{saving ? 'Saving…' : original ? 'Save Changes' : 'Save Class'}</Button>
          </DialogFooter>
        </div>
        {original && <section ref={detailsCard} className="schedule-edit-card schedule-details-card"
          aria-labelledby={showDetails ? 'schedule-class-details-title' : undefined}>
          {!showDetails && <button ref={stackOpen} type="button" className="schedule-stack-open"
            aria-label="Open Class details" aria-controls="schedule-class-details" aria-expanded={false} disabled={saving}
            onClick={openDetails}><ChevronRight aria-hidden="true" /></button>}
          <div className="schedule-panel-heading" inert={!showDetails}>
            <h2 id="schedule-class-details-title" className="font-medium">Class details</h2>
            <Button ref={detailsClose} type="button" variant="ghost" size="icon-sm" className="absolute top-2 right-2"
              aria-label="Close Class details" onClick={closeDetails}><X aria-hidden="true" /></Button>
          </div>
          <fieldset id="schedule-class-details" className="schedule-edit-fields grid min-w-0 grid-cols-2 gap-3" disabled={saving} inert={!showDetails}>
            {detailFields}
          </fieldset>
        </section>}
      </form>
    </DialogContent>
  </Dialog>
  <AlertDialog open={discard} onOpenChange={setDiscard}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Discard changes?</AlertDialogTitle>
        <AlertDialogDescription>Your edits to this class will be lost.</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Keep editing</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={onClose}>Discard changes</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog></>
}
