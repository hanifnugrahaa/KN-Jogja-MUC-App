import type { SupabaseClient } from '@supabase/supabase-js'
import { useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowRight, Check, ChevronDown, Download, FileSpreadsheet, Info, LoaderCircle, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AcademicSelect } from '@/features/academic-fields'
import { importFields, validateDirectoryImport } from '@/lib/directory-import'
import type { ImportDirectory } from '@/lib/directory-import'
import { downloadDirectoryTemplate, downloadImportIssues, readDirectoryFile } from '@/lib/directory-file'
import type { ImportSheet } from '@/lib/directory-file'
import { academicError } from '@/lib/academic'
import './directory-import.css'

export function DirectoryImportDialog({ client, directory, existing, onImported }: {
  client: SupabaseClient; directory: ImportDirectory; existing: { name: string; email?: string | null }[]; onImported: () => void
}) {
  const [open, setOpen] = useState(false)
  const [sheets, setSheets] = useState<ImportSheet[]>([])
  const [sheet, setSheet] = useState('')
  const [filename, setFilename] = useState('')
  const [busy, setBusy] = useState<'reading' | 'saving' | ''>('')
  const [error, setError] = useState('')
  const [page, setPage] = useState(0)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const preview = useMemo(() => {
    const selected = sheets.find((entry) => entry.name === sheet)
    if (!selected) return { rows: [], error: '' }
    try { return { rows: validateDirectoryImport(directory, selected.rows, existing), error: '' } }
    catch (error) { return { rows: [], error: error instanceof Error ? error.message : 'Could not validate this sheet.' } }
  }, [directory, sheets, sheet, existing])
  const ready = preview.rows.filter((row) => row.status === 'ready')
  const skipped = preview.rows.filter((row) => row.status === 'skip').length
  const invalid = preview.rows.filter((row) => row.status === 'error').length
  const totalPages = Math.max(1, Math.ceil(preview.rows.length / 10))
  const phase = !filename ? 1 : preview.rows.length && !invalid && !error && !preview.error && !busy ? 3 : busy === 'saving' ? 3 : 2
  const title = directory.charAt(0).toUpperCase() + directory.slice(1)

  async function readFile(file: File) {
    if (busy) return
    const current = ++request.current
    setSheets([]); setSheet(''); setPage(0); setError(''); setFilename(file.name); setBusy('reading')
    try {
      const next = await readDirectoryFile(file)
      if (current !== request.current) return
      setSheets(next); setSheet(next.find((entry) => entry.name.toLowerCase() === directory)?.name ?? next[0]?.name ?? '')
    } catch (error) {
      if (current === request.current) setError(error instanceof Error ? error.message : 'Could not read the file. Save it as .xlsx or UTF-8 CSV and try again.')
    } finally { if (current === request.current) setBusy('') }
  }

  function close(next: boolean) {
    if (busy === 'saving') return
    request.current++
    setOpen(next); setSheets([]); setSheet(''); setFilename(''); setError(''); setPage(0); setBusy(''); setDragging(false)
  }

  return <Dialog open={open} onOpenChange={close}>
    <Button variant="outline" onClick={() => close(true)}><FileSpreadsheet /> Import spreadsheet</Button>
    <DialogContent className="directory-import-dialog" onInteractOutside={(event) => { if (busy === 'saving') event.preventDefault() }}>
      <DialogHeader className="directory-import-header">
        <span className="directory-import-heading-icon"><FileSpreadsheet size={21} aria-hidden="true" /></span>
        <div className="flex items-center gap-1.5"><DialogTitle>Import {title}</DialogTitle>
          <Popover><PopoverTrigger asChild><Button type="button" variant="ghost" size="icon-sm" aria-label="Import information"><Info className="size-4 text-muted-foreground" /></Button></PopoverTrigger>
            <PopoverContent className="text-xs leading-relaxed" side="bottom" align="start">Only new records are added. Existing names are skipped and their data stays unchanged.</PopoverContent>
          </Popover>
          <DialogDescription className="sr-only">Upload and validate an Excel or CSV file before importing new {directory}.</DialogDescription></div>
      </DialogHeader>
      <ol className="directory-import-steps" aria-label="Import progress">
        {['File', 'Review', 'Import'].map((label, index) => <li key={label} aria-current={phase === index + 1 ? 'step' : undefined} data-complete={phase > index + 1 || undefined}>
          <span>{phase > index + 1 ? <Check size={13} aria-hidden="true" /> : index + 1}</span>{label}
        </li>)}
      </ol>
      <div className="directory-import-body">
        <div className="directory-import-setup">
          <section className="directory-import-file-section" aria-labelledby="directory-import-file-title">
            <h3 id="directory-import-file-title" className="sr-only">Source file</h3>
            <div className="directory-import-upload" data-dragging={dragging || undefined} data-selected={!!filename || undefined}
              onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault(); setDragging(false)
                if (busy) return
                if (event.dataTransfer.files.length !== 1) { setError('Choose one spreadsheet at a time.'); return }
                void readFile(event.dataTransfer.files[0])
              }}>
              <span className="directory-import-upload-icon">{busy === 'reading' ? <LoaderCircle className="animate-spin" size={26} aria-hidden="true" /> : filename ? <FileSpreadsheet size={26} aria-hidden="true" /> : <Upload size={26} aria-hidden="true" />}</span>
              <strong title={filename || undefined}>{busy === 'reading' ? 'Validating…' : filename || 'Drop file here'}</strong>
              <Button type="button" variant="outline" disabled={!!busy} onClick={() => fileInput.current?.click()}>{filename ? 'Replace file' : 'Browse files'}</Button>
              <span className="directory-import-file-limits">.xlsx or .csv <span aria-hidden="true">/</span> Up to 5 MB</span>
            </div>
          <Input ref={fileInput} id="directory-import-file" aria-label="Spreadsheet file" className="sr-only" tabIndex={-1} type="file" accept=".xlsx,.csv" disabled={!!busy} onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void readFile(file)
          }} />
          {busy === 'reading' && <span role="status" className="sr-only">Reading spreadsheet…</span>}
          {sheets.length > 1 && <div className="mt-3"><AcademicSelect id="directory-import-sheet" label="Worksheet" value={sheet} disabled={!!busy}
            options={sheets.map((entry) => ({ value: entry.name, label: entry.name }))} onChange={(value) => { setSheet(value); setPage(0); setError('') }} /></div>}
          </section>
          <aside className="directory-import-guide" aria-labelledby="directory-import-guide-title">
            <h3 id="directory-import-guide-title">Template</h3>
            <Button type="button" variant="outline" onClick={() => downloadDirectoryTemplate(directory)}><Download /> Download template</Button>
            <div className="directory-import-columns"><span>Required columns</span>
              {importFields[directory].filter((field) => field.required).map((field) => <code key={field.key}>{field.key}</code>)}
            </div>
            <details className="directory-import-specs">
              <summary>File requirements <ChevronDown size={14} aria-hidden="true" /></summary>
              <ul className="mt-3 grid list-disc gap-1.5 pl-4 text-muted-foreground"><li>Headers in row 1</li><li>One record per row; up to 1,000 rows</li><li>No merged cells or formulas</li><li>Names and phone numbers as text</li></ul>
              <dl>{importFields[directory].map((field) => <div key={field.key}>
                <dt>{field.key}<span>{field.required ? 'Required' : 'Optional'}</span></dt>
                <dd>{field.description}<span>Example: {field.example}</span></dd>
              </div>)}</dl>
            </details>
          </aside>
        </div>
        {(error || preview.error) && <div role="alert" className="directory-import-alert"><AlertCircle size={17} aria-hidden="true" /><div><strong>File needs attention</strong><p>{error || preview.error}</p></div></div>}
        {!!preview.rows.length && <section className="directory-import-review" aria-labelledby="directory-import-review-title">
          <div className="directory-import-review-heading">
            <div><h3 id="directory-import-review-title">Preview</h3><p>{preview.rows.length} rows{sheet !== 'CSV' ? ' / ' + sheet : ''}</p></div>
            {(invalid > 0 || skipped > 0) && <Button size="sm" variant="outline" onClick={() => downloadImportIssues(directory, preview.rows)}><Download /> Download issues</Button>}
          </div>
          <div className="directory-import-validation" aria-live="polite">
            <span><Check size={15} aria-hidden="true" /><strong>{ready.length}</strong> new</span>
            <span><strong>{skipped}</strong> skipped</span>
            <span data-errors={invalid > 0 || undefined}>{invalid > 0 && <AlertCircle size={15} aria-hidden="true" />}<strong>{invalid}</strong> errors</span>
          </div>
          <div className="directory-import-preview-table">
            <Table><TableHeader><TableRow><TableHead>Row</TableHead><TableHead>Name</TableHead><TableHead>Details</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
              <TableBody>{preview.rows.slice(page * 10, (page + 1) * 10).map((row) => <TableRow key={row.row}>
                <TableCell>{row.row}</TableCell><TableCell className="whitespace-normal">{row.name || '—'}</TableCell>
                <TableCell className="min-w-36 whitespace-normal text-xs text-muted-foreground">
                  {row.entry && <dl className="grid gap-1">{Object.entries(row.entry).filter(([key]) => key !== 'name').map(([key, value]) =>
                    <div key={key}><dt className="inline font-medium">{key.replaceAll('_', ' ')}: </dt><dd className="inline break-words">{value === null || value === '' ? '—' : String(value)}</dd></div>)}</dl>}
                </TableCell>
                <TableCell className="max-w-sm whitespace-normal text-xs">
                  {row.status === 'skip' ? <Popover><PopoverTrigger asChild><button type="button" className="rounded-full" aria-label={'Why ' + row.name + ' is skipped'}><Badge variant="outline">Skipped<Info className="size-3" aria-hidden="true" /></Badge></button></PopoverTrigger><PopoverContent className="text-xs leading-relaxed">{row.message}</PopoverContent></Popover>
                    : <Badge variant={row.status === 'error' ? 'destructive' : 'secondary'}>{row.status === 'ready' ? 'Ready' : 'Fix required'}</Badge>}
                  {row.status === 'error' && <p className="mt-1.5 text-destructive">{row.message}</p>}
                </TableCell>
              </TableRow>)}</TableBody>
            </Table>
          </div>
          <div className="directory-import-pagination">
            <span>Showing {page * 10 + 1}–{Math.min((page + 1) * 10, preview.rows.length)} of {preview.rows.length}</span>
            <div>
            <Button variant="outline" size="sm" disabled={page === 0 || !!busy} onClick={() => setPage(page - 1)}>Previous</Button>
            <span>{page + 1} / {totalPages}</span>
            <Button variant="outline" size="sm" disabled={page + 1 >= totalPages || !!busy} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </div>
          {!!invalid && <p role="status" className="directory-import-error-hint">Fix errors, then replace the file.</p>}
        </section>}
      </div>
      <DialogFooter className="directory-import-footer">
        <div className="directory-import-actions">
        <Button variant="outline" disabled={busy === 'saving'} onClick={() => close(false)}>Cancel</Button>
        <Button disabled={!!busy || !!error || !!preview.error || invalid > 0 || ready.length === 0} onClick={async () => {
          setBusy('saving'); setError('')
          try {
            const { data, error } = await client.rpc('muc_import_directory_file', { directory, entries: ready.map((row) => row.entry) })
            if (error) throw error
            toast.success(`${data.inserted} ${directory} imported; ${skipped + data.skipped} skipped.`)
            onImported()
            setBusy(''); setOpen(false); setSheets([]); setFilename(''); setSheet('')
          } catch (error) { setError(academicError(error)) }
          finally { setBusy('') }
        }}>{busy === 'saving' ? <LoaderCircle className="animate-spin" /> : <ArrowRight aria-hidden="true" />}{busy === 'saving' ? 'Importing…' : ready.length ? `Import ${ready.length} ${ready.length === 1 ? directory.slice(0, -1) : directory}` : `Import ${directory}`}</Button>
        </div>
      </DialogFooter>
      {filename && <span className="sr-only">Selected file: {filename}</span>}
    </DialogContent>
  </Dialog>
}
