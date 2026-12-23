import { managementError } from '@/lib/management-errors'
import { useWorkspaceDraft } from '@/lib/workspace-draft'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ManagementStatus } from '@/components/management-status'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { currentManagementMonth } from '@/lib/management-learning'

const rowSchema=z.object({id:z.uuid(),teacher_id:z.uuid(),teacher:z.string(),kind:z.enum(['MUC','Training','Self Learning']),activity_date:z.string(),starts:z.string(),ends:z.string(),details:z.string(),checked_in:z.string().nullable(),checked_out:z.string().nullable(),effective_in:z.string().nullable(),effective_out:z.string().nullable(),credit_status:z.string(),minutes:z.number(),adjustment_reason:z.string().nullable(),request_reason:z.string().nullable()})
const recapSchema=z.object({status:z.string(),rows:z.array(rowSchema)})
type Row=z.infer<typeof rowSchema>
const kinds=['MUC','Training','Self Learning'] as const
const minutes=(n:number)=>`${Math.floor(n/60)}h ${Number((n%60).toFixed(2))}m`
const time=(s:string|null)=>s?new Date(s).toLocaleTimeString('en-GB',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit'}):'—'
function toLocal(s:string|null){return s?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(s)).replace(' ','T'):''}
function summarize(rows:Row[]){return [...new Set(rows.map(r=>r.teacher_id))].map(id=>{const own=rows.filter(r=>r.teacher_id===id);return {teacher:own[0].teacher,values:kinds.map(kind=>own.filter(r=>r.kind===kind).reduce((n,r)=>n+r.minutes,0)),total:own.reduce((n,r)=>n+r.minutes,0)}})}

export function ManagementRecap({client,coordinator}:{client:SupabaseClient;coordinator:boolean}) {
 const [month,setMonth]=useWorkspaceDraft('recap.month',currentManagementMonth)
 const [data,setData]=useState<{month:string;value:z.infer<typeof recapSchema>|null}>()
 const [refresh,setRefresh]=useState(0)
 const [busy,setBusy]=useState(false)
 const [selection,setSelection]=useState<{row?:Row;operation:string}>()
 const [draftTarget,setDraftTarget]=useWorkspaceDraft('recap.target','')
 const [reason,setReason]=useWorkspaceDraft('recap.reason','')
 const [arrival,setArrival]=useWorkspaceDraft('recap.arrival','')
 const [departure,setDeparture]=useWorkspaceDraft('recap.departure','')
 const [teacher,setTeacher]=useWorkspaceDraft('recap.teacher','')
 useEffect(()=>{if(!/^\d{4}-\d{2}$/.test(month))return;let alive=true;void client.rpc('muc_management_recap',{period:month+'-01'}).then(r=>{if(alive)setData({month,value:r.error?null:recapSchema.safeParse(r.data).data??null})});return()=>{alive=false}},[client,month,refresh])
 const current=data?.month===month?data.value:undefined
 const rows=current?.rows.filter(r=>!teacher||r.teacher_id===teacher)??[]
 const summary=summarize(rows)
 const total=rows.reduce((n,r)=>n+r.minutes,0)
 const pending=rows.filter(r=>r.credit_status==='Needs Review'||r.request_reason).length
 function open(operation:string,row?:Row){setSelection({operation,row});const target=[month,operation,row?.id,row?.teacher_id,row?.effective_in,row?.effective_out].join('/');if(target!==draftTarget){setDraftTarget(target);setReason('');setArrival(toLocal(row?.effective_in??null));setDeparture(toLocal(row?.effective_out??null))}}
 async function save(){if(!selection)return;setBusy(true);const {operation,row}=selection;const result=row?await client.rpc('muc_management_attendance_action',{target:row.id,teacher:row.teacher_id,activity_kind:row.kind,operation,reason,arrival:arrival?new Date(arrival+':00+07:00').toISOString():null,departure:departure?new Date(departure+':00+07:00').toISOString():null}):await client.rpc('muc_management_recap_period',{period:month+'-01',operation,reason});setBusy(false);if(result.error)toast.error(managementError(result.error,'Could not update the recap. Check the attendance times and period status, then try again.'));else{toast.success('Recap updated.');setDraftTarget('');setReason('');setArrival('');setDeparture('');setSelection(undefined);setRefresh(n=>n+1)}}
 async function exportReport(format:'pdf'|'xlsx'){
  setBusy(true)
  try{
   if(format==='pdf'){
    const [{jsPDF},{default:autoTable}]=await Promise.all([import('jspdf'),import('jspdf-autotable')]);const pdf=new jsPDF();pdf.setFontSize(15);pdf.text('Koding Next Yogyakarta',14,17);pdf.setFontSize(11);pdf.text(`Monthly Activity Recap · ${month} · ${current?.status}`,14,24);autoTable(pdf,{startY:30,head:[['Teacher',...kinds,'Total']],body:summary.map(s=>[s.teacher,...s.values.map(minutes),minutes(s.total)]),headStyles:{fillColor:[28,69,114]}});autoTable(pdf,{head:[['Date','Teacher','Activity','Minutes','Status']],body:rows.map(r=>[r.activity_date,r.teacher,r.kind,r.minutes.toFixed(2),r.credit_status]),headStyles:{fillColor:[28,69,114]}});pdf.save(`KN-Activity-Recap-${month}.pdf`)
   }else{
    const {default:write}=await import('write-excel-file/browser');const [year,m]=month.split('-').map(Number);const days=new Date(year,m,0).getDate();const daily=Array.from({length:days},(_,i)=>i+1);const header=(s:string)=>({value:s,fontWeight:'bold' as const,backgroundColor:'#E2E8F0'});const val=(n:number)=>({value:n,format:'0.00'});
    await write([{sheet:'Monthly Summary',data:[['Teacher',...kinds.map(k=>k+' (min)'),'Total minutes','Decimal hours'].map(header),...summary.map(s=>[{value:s.teacher},...s.values.map(val),val(s.total),val(s.total/60)])]},
     {sheet:'Daily Breakdown',data:[['Teacher','Activity',...daily.map(String),'Total minutes'].map(header),...summary.flatMap(s=>kinds.map(k=>{const records=rows.filter(r=>r.teacher===s.teacher&&r.kind===k);return [{value:s.teacher},{value:k},...daily.map(d=>val(records.filter(r=>Number(r.activity_date.slice(-2))===d).reduce((n,r)=>n+r.minutes,0))),val(records.reduce((n,r)=>n+r.minutes,0))]}))]},
     {sheet:'Activity Log',data:[['Date','Teacher','Activity','Module / lessons','Original check-in','Original check-out','Effective check-in','Effective check-out','Minutes','Status','Correction reason'].map(header),...rows.map(r=>[{value:r.activity_date},{value:r.teacher},{value:r.kind},{value:r.details},{value:time(r.checked_in)},{value:time(r.checked_out)},{value:time(r.effective_in)},{value:time(r.effective_out)},val(r.minutes),{value:r.credit_status},{value:r.adjustment_reason??''}])]}]).toFile(`KN-Activity-Recap-${month}.xlsx`)
   }
  }catch(e){toast.error('Could not export recap.');console.error(e)}finally{setBusy(false)}
 }
 return <section className="space-y-5 min-w-0"><h1>Activity Recap</h1><Card><CardContent className="py-4 flex flex-wrap gap-3 items-end"><Label className="management-field">Month<Input type="month" value={month} onChange={e=>{setMonth(e.target.value);setTeacher('')}}/></Label>{coordinator&&<Label className="management-field">Teacher<select className="management-select" value={teacher} onChange={e=>setTeacher(e.target.value)}><option value="">All teachers</option>{[...new Map(current?.rows.map(r=>[r.teacher_id,r.teacher])).entries()].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></Label>}{current&&<><ManagementStatus>{current.status}</ManagementStatus><Button variant="outline" disabled={busy} onClick={()=>void exportReport('pdf')}>Export PDF</Button><Button variant="outline" disabled={busy} onClick={()=>void exportReport('xlsx')}>Export Excel</Button>{coordinator&&month<currentManagementMonth()&&<Button onClick={()=>open(current.status==='Finalized'?'reopen':'finalize')}>{current.status==='Finalized'?'Reopen period':'Finalize period'}</Button>}</>}</CardContent></Card>
 {current===null?<p role="alert">Could not load recap. <Button onClick={()=>setRefresh(n=>n+1)}>Retry</Button></p>:!current?<p role="status">Loading recap…</p>:<><div className="management-recap-summary">{kinds.map(k=><div key={k}><p>{k}</p><strong>{minutes(rows.filter(r=>r.kind===k).reduce((n,r)=>n+r.minutes,0))}</strong></div>)}<div className="management-recap-total"><p>Total verified</p><strong>{minutes(total)}</strong><p>{(total/60).toFixed(2)} hours · {pending} pending</p></div></div>
 <div className="overflow-x-auto"><table className="management-table"><thead><tr>{['Date','Teacher','Activity','Check-in / out','Minutes','Status','Action'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id+r.teacher_id+r.kind}><td data-label="Date">{r.activity_date}</td><td data-label="Teacher">{r.teacher}</td><td data-label="Activity"><div>{r.kind}<small className="block">{r.details}</small></div></td><td data-label="Check-in / out">{time(r.effective_in)} / {time(r.effective_out)}</td><td data-label="Minutes">{r.minutes.toFixed(2)}</td><td data-label="Status"><div><ManagementStatus>{r.credit_status}</ManagementStatus>{r.request_reason&&<p>{r.request_reason}</p>}{r.adjustment_reason&&<p>{r.adjustment_reason}</p>}</div></td><td data-label="Action"><div className="flex flex-wrap gap-2">{coordinator?<><Button size="sm" variant="outline" disabled={current.status==='Finalized'} onClick={()=>open('adjust',r)}>Adjust</Button><Button size="sm" variant="ghost" disabled={current.status==='Finalized'} onClick={()=>open('invalidate',r)}>Invalidate</Button></>:<Button size="sm" variant="outline" onClick={()=>open('request',r)}>Request correction</Button>}</div></td></tr>)}</tbody></table>{!rows.length&&<p>No activity records.</p>}</div></>}
 <Dialog open={!!selection} onOpenChange={open=>{if(!open&&!busy)setSelection(undefined)}}><DialogContent><DialogHeader><DialogTitle>{selection?.operation==='adjust'?'Adjust attendance':selection?.operation==='request'?'Request correction':selection?.operation}</DialogTitle><DialogDescription>{selection?.row?.teacher??month}</DialogDescription></DialogHeader>{selection?.operation==='adjust'&&<><Label className="management-field">Check-in (WIB)<Input type="datetime-local" value={arrival} onChange={e=>setArrival(e.target.value)}/></Label><Label className="management-field">Check-out (WIB)<Input type="datetime-local" value={departure} onChange={e=>setDeparture(e.target.value)}/></Label></>}<Label className="management-field">Reason<Input value={reason} onChange={e=>setReason(e.target.value)} maxLength={1500}/></Label><DialogFooter><Button variant="outline" disabled={busy} onClick={()=>{setDraftTarget('');setReason('');setArrival('');setDeparture('');setSelection(undefined)}}>Discard</Button><Button variant="outline" disabled={busy} onClick={()=>setSelection(undefined)}>Back</Button><Button disabled={busy||!reason.trim()||(selection?.operation==='adjust'&&(!arrival||!departure))} onClick={()=>void save()}>Confirm</Button></DialogFooter></DialogContent></Dialog>
 </section>
}
