import Papa from 'papaparse'
import { importFields } from './directory-import'
import type { ImportDirectory, ImportRow } from './directory-import'

export type ImportSheet = { name: string; rows: unknown[][] }
export async function readDirectoryFile(file: File): Promise<ImportSheet[]> {
  if (!/\.(xlsx|csv)$/i.test(file.name)) throw new Error('Choose an .xlsx or .csv file. Save legacy .xls files as .xlsx first.')
  if (file.size > 5 * 1024 * 1024) throw new Error('File size must be 5 MB or less.')
  if (/\.csv$/i.test(file.name)) {
    const parsed = Papa.parse<string[]>(await file.text(), { dynamicTyping: false, skipEmptyLines: false })
    if (parsed.errors.some((error) => error.code !== 'UndetectableDelimiter')) throw new Error('Invalid CSV: check quotation marks and column separators.')
    return [{ name: 'CSV', rows: parsed.data }]
  }
  const { default: readXlsxFile } = await import('read-excel-file/browser')
  const sheets = await readXlsxFile(file)
  return sheets.map((sheet) => ({ name: sheet.sheet, rows: sheet.data }))
}

function downloadCsv(name: string, rows: string[][]) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + Papa.unparse(rows, { escapeFormulae: true })], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url; link.download = name; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function downloadDirectoryTemplate(directory: ImportDirectory) {
  downloadCsv('muc-' + directory + '-template.csv', [importFields[directory].map((field) => field.key)])
}
export function downloadImportIssues(directory: ImportDirectory, rows: ImportRow[]) {
  downloadCsv('muc-' + directory + '-issues.csv', [['source_row', 'name', 'status', 'message'],
    ...rows.filter((row) => row.status !== 'ready').map((row) => [String(row.row), row.name, row.status, row.message])])
}
