import { useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type AcademicOption = { id: string; name: string; hint?: string }
export function AcademicPicker({ id, label, value, options, onChange, disabled }: {
  id: string; label: string; value: string; options: AcademicOption[]; onChange: (id: string) => void; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  return <div className="grid min-w-0 gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setQuery('') }}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" disabled={disabled} className="w-full min-w-0 justify-between font-normal">
          <span className="truncate">{options.find((option) => option.id === value)?.name ?? (value || 'Select')}</span>
          <ChevronDown className="shrink-0" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-60 max-w-[calc(100vw-2rem)]">
        <div className="relative">
          <Search className="absolute top-2.5 left-2 size-4 text-muted-foreground" aria-hidden="true" />
          <Input aria-label={'Search ' + label.toLowerCase()} placeholder="Search" className="pl-8" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <div className="mt-2 max-h-56 overflow-auto">
          {options.filter((option) => (option.name + ' ' + (option.hint ?? '')).toLowerCase().includes(query.trim().toLowerCase())).map((option) =>
            <Button key={option.id} type="button" variant="ghost" className="h-auto min-h-9 w-full justify-start whitespace-normal text-left"
              aria-pressed={value === option.id} onClick={() => { onChange(option.id); setOpen(false) }}>
              <span className="min-w-0 break-words">{option.name}{option.hint && <span className="block text-xs font-normal text-muted-foreground">{option.hint}</span>}</span>
              {value === option.id && <Check className="ml-auto shrink-0" aria-hidden="true" />}
            </Button>)}
        </div>
      </PopoverContent>
    </Popover>
  </div>
}
export function AcademicSelect({ id, label, value, options, onChange, disabled }: {
  id: string; label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; disabled?: boolean
}) {
  return <div className="grid min-w-0 gap-1.5"><Label htmlFor={id}>{label}</Label>
    <Select value={value || 'none'} onValueChange={(next) => onChange(next === 'none' ? '' : next)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value || 'none'}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  </div>
}
