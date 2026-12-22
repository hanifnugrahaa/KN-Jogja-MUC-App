import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'

const schema=z.object({center_configured:z.boolean(),teachers:z.array(z.object({id:z.uuid(),name:z.string()})),units:z.array(z.object({id:z.uuid(),label:z.string(),eligible:z.boolean()})),activities:z.array(z.object({id:z.uuid(),kind:z.enum(['Training','Self Learning']),starts:z.string(),ends:z.string(),mode:z.string(),status:z.string(),reason:z.string().nullable(),participants:z.array(z.object({id:z.uuid(),name:z.string(),present:z.boolean()})),units:z.array(z.string()),checked_in:z.string().nullable(),checked_out:z.string().nullable(),verified:z.boolean().nullable()}))})
type Activity=z.infer<typeof schema>['activities'][number]
const formatTime=(s:string)=>new Date(s).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'})+' WIB'
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta'}).format(new Date())
const position=()=>new Promise<GeolocationCoordinates>((resolve,reject)=>navigator.geolocation.getCurrentPosition(p=>resolve(p.coords),reject,{enableHighAccuracy:true,timeout:15000,maximumAge:0}))

export function ManagementActivities({client,coordinator,onTasks}:{client:SupabaseClient;coordinator:boolean;onTasks:()=>void}) {
  const [data,setData]=useState<z.infer<typeof schema>|null>()
  const [refresh,setRefresh]=useState(0)
  const [kind,setKind]=useState<'Training'|'Self Learning'>('Training')
  const [date,setDate]=useState(today)
  const [start,setStart]=useState('08:00')
  const [end,setEnd]=useState('10:00')
  const [mode,setMode]=useState('Offline')
  const [teachers,setTeachers]=useState<string[]>([])
  const [units,setUnits]=useState<string[]>([])
  const [search,setSearch]=useState('')
  const [busy,setBusy]=useState(false)
  const [dialog,setDialog]=useState<{activity:Activity;operation:string}>()
  const [reason,setReason]=useState('')
  const [present,setPresent]=useState<string[]>([])
  const [location,setLocation]=useState<GeolocationCoordinates>()
  const [photo,setPhoto]=useState<Blob>()
  const [consent,setConsent]=useState(false)
  const [camera,setCamera]=useState(false)
  const [centerLat,setCenterLat]=useState('')
  const [centerLon,setCenterLon]=useState('')
  const [links,setLinks]=useState<{id:string;calendar:string;meet:string|null;calendar_url:string|null}[]>([])
  const video=useRef<HTMLVideoElement>(null)
  const stream=useRef<MediaStream>(null)
  useEffect(()=>{let active=true;async function load(){const [activity,calendar]=await Promise.all([client.rpc('muc_management_activities'),client.rpc('muc_management_training_links')]);if(active){setData(activity.error?null:schema.safeParse(activity.data).data??null);setLinks(z.array(z.object({id:z.uuid(),calendar:z.string(),meet:z.url().nullable(),calendar_url:z.url().nullable()})).safeParse(calendar.data).data??[])}}void load();const timer=setInterval(load,15000);return()=>{active=false;clearInterval(timer)}},[client,refresh])
  useEffect(()=>{if(!camera||!video.current)return;let active=true;void navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false}).then(s=>{if(!active){s.getTracks().forEach(t=>t.stop());return}stream.current=s;if(video.current)video.current.srcObject=s}).catch(()=>{toast.error('Camera unavailable. Allow camera access and retry.');setCamera(false)});return()=>{active=false;stream.current?.getTracks().forEach(t=>t.stop());stream.current=null}},[camera])
  function toggle(list:string[],id:string,set:(v:string[])=>void){set(list.includes(id)?list.filter(x=>x!==id):[...list,id])}
  async function execute(fn:()=>PromiseLike<{error:{message:string}|null}>,message:string){setBusy(true);try{const {error}=await fn();if(error)throw error;toast.success(message);setRefresh(x=>x+1);return true}catch(e){toast.error((e as {message?:string}).message??'Request failed.');return false}finally{setBusy(false)}}
  async function create(){const begins=new Date(`${date}T${start}:00+07:00`);const ends=kind==='Training'?new Date(+begins+7200000):new Date(`${date}T${end}:00+07:00`);if(!Number.isFinite(+begins)||!Number.isFinite(+ends))return;const target=coordinator?teachers:data?.teachers.map(t=>t.id)??[];if(await execute(()=>client.rpc('muc_management_create_activity',{activity_kind:kind,starts_at:begins.toISOString(),ends_at:ends.toISOString(),session_mode:kind==='Self Learning'?'Offline':mode,teachers:target,units}),kind==='Training'&&!coordinator?'Training requested.':'Session scheduled.'))setUnits([])}
  function open(a:Activity,operation:string){setReason('');setPresent(a.participants.filter(p=>p.present).map(p=>p.id));setLocation(undefined);setPhoto(undefined);setConsent(false);setCamera(false);setDialog({activity:a,operation})}
  function close(){setCamera(false);setDialog(undefined)}
  async function locate(){try{setLocation(await position());toast.success('Location captured.')}catch{toast.error('Could not obtain location. Allow access or contact your Coordinator.')}}
  function capture(){const el=video.current;if(!el?.videoWidth)return;const canvas=document.createElement('canvas');canvas.width=Math.min(el.videoWidth,1280);canvas.height=Math.round(el.videoHeight*canvas.width/el.videoWidth);canvas.getContext('2d')?.drawImage(el,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>{if(blob){setPhoto(blob);setCamera(false)}},'image/jpeg',.85)}
  async function confirm(){if(!dialog)return;const {activity:a,operation}=dialog;if(a.kind==='Self Learning'&&operation==='checkin'&&photo){const upload=await execute(()=>client.storage.from('self-learning-checkin').upload(a.id+'/checkin.jpg',photo,{contentType:'image/jpeg'}),'Photo uploaded.');if(!upload)return;setPhoto(undefined)}
    if(await execute(()=>client.rpc('muc_management_activity_action',{target:a.id,operation,reason,present_teachers:present,lat:location?.latitude??null,lon:location?.longitude??null}),'Session updated.'))close()}
  return <section className="space-y-5 min-w-0"><h1>Training &amp; Self Learning</h1>
    {data===null?<p role="alert">Could not load activities. <Button onClick={()=>setRefresh(n=>n+1)}>Retry</Button></p>:!data?<p>Loading activities…</p>:<>
      {coordinator&&<Card><CardHeader><CardTitle>Center location</CardTitle></CardHeader><CardContent className="flex flex-wrap gap-3 items-end"><Badge>{data.center_configured?'Configured':'Setup required'}</Badge><Label>Latitude<Input type="number" step="any" value={centerLat} onChange={e=>setCenterLat(e.target.value)}/></Label><Label>Longitude<Input type="number" step="any" value={centerLon} onChange={e=>setCenterLon(e.target.value)}/></Label><Button variant="outline" onClick={async()=>{try{const p=await position();setCenterLat(String(p.latitude));setCenterLon(String(p.longitude))}catch{toast.error('Location unavailable.')}}}>Use current location</Button><Button disabled={busy||!centerLat||!centerLon} onClick={()=>void execute(()=>client.rpc('muc_management_center',{lat:Number(centerLat),lon:Number(centerLon)}),'Center location saved.')}>Save location</Button></CardContent></Card>}
      <Card><CardHeader><CardTitle>New activity</CardTitle></CardHeader><CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Label>Activity<select className="management-select" value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setUnits([])}}><option>Training</option>{!coordinator&&<option>Self Learning</option>}</select></Label><Label>Date<Input type="date" min={today()} value={date} onChange={e=>setDate(e.target.value)}/></Label><Label>Start{kind==='Training'?<select className="management-select" value={start} onChange={e=>setStart(e.target.value)}>{['08:00','10:00','13:00','15:00','17:00','19:00'].map(s=><option key={s}>{s}</option>)}</select>:<Input type="time" value={start} onChange={e=>setStart(e.target.value)}/>}</Label>{kind==='Training'?<Label>Mode<select className="management-select" value={mode} onChange={e=>setMode(e.target.value)}><option>Offline</option><option>Online</option></select></Label>:<Label>End<Input type="time" value={end} onChange={e=>setEnd(e.target.value)}/></Label>}</div>
        {coordinator&&<fieldset><legend>Participants</legend><div className="flex flex-wrap gap-4">{data.teachers.map(t=><label key={t.id}><input type="checkbox" checked={teachers.includes(t.id)} onChange={()=>toggle(teachers,t.id,setTeachers)}/> {t.name}</label>)}</div></fieldset>}
        <Label>Lessons<Input placeholder="Search module or lesson" value={search} onChange={e=>setSearch(e.target.value)}/></Label><div className="max-h-56 overflow-y-auto grid gap-2 sm:grid-cols-2">{data.units.filter(u=>(kind!=='Self Learning'||u.eligible)&&u.label.toLowerCase().includes(search.toLowerCase())).map(u=><label key={u.id} className="flex gap-2"><input type="checkbox" checked={units.includes(u.id)} onChange={()=>toggle(units,u.id,setUnits)}/>{u.label}</label>)}</div>
        <Button disabled={busy||!units.length||(coordinator&&!teachers.length)} onClick={()=>void create()}>{kind==='Training'&&!coordinator?'Request Training':'Schedule activity'} ({units.length} lessons)</Button>
      </CardContent></Card>
      {data.activities.map(a=><Card key={a.id}><CardContent className="py-4 space-y-2"><Badge>{a.status}</Badge><h2 className="font-semibold">{a.kind} · {a.mode}</h2><p>{formatTime(a.starts)} – {formatTime(a.ends)}</p><p>{a.participants.map(p=>p.name).join(', ')}</p><p className="text-sm">{a.units.join(', ')}</p>{a.reason&&<p>{a.reason}</p>}
        {links.filter(l=>l.id===a.id).map(l=><div key={l.id} className="flex flex-wrap gap-3 text-sm"><span>Google Calendar · {l.calendar}</span>{l.calendar_url&&<a className="underline text-primary" href={l.calendar_url} target="_blank" rel="noreferrer">Open Calendar</a>}{l.meet&&<a className="underline text-primary" href={l.meet} target="_blank" rel="noreferrer">Join Meet</a>}</div>)}
        {a.kind==='Self Learning'&&a.status==='In Progress'&&!coordinator&&<Button variant="outline" onClick={onTasks}>Add lesson evidence</Button>}
        <div className="flex flex-wrap gap-2">{coordinator&&a.status==='Requested'&&<><Button onClick={()=>open(a,'approve')}>Approve</Button><Button variant="outline" onClick={()=>open(a,'decline')}>Decline</Button></>}
        {a.status==='Scheduled'&&((a.kind==='Training'&&coordinator)||(a.kind==='Self Learning'&&!coordinator))&&<Button onClick={()=>open(a,'checkin')}>{a.kind==='Training'?'Check In All':'Check In'}</Button>}
        {a.status==='In Progress'&&((a.kind==='Training'&&coordinator)||(a.kind==='Self Learning'&&!coordinator))&&<Button onClick={()=>open(a,'checkout')}>{a.kind==='Training'?'Check Out All':'Check Out'}</Button>}
        {['Requested','Scheduled'].includes(a.status)&&<Button variant="outline" onClick={()=>open(a,'cancel')}>Cancel</Button>}</div>
      </CardContent></Card>)}
    </>}
    <Dialog open={!!dialog} onOpenChange={open=>{if(!open&&!busy)close()}}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>{dialog?.operation==='checkin'?'Check in':dialog?.operation==='checkout'?'Check out':dialog?.operation}</DialogTitle><DialogDescription>{dialog?.activity.kind}</DialogDescription></DialogHeader>
      {dialog?.operation==='checkin'&&dialog.activity.kind==='Training'&&dialog.activity.participants.map(p=><label key={p.id}><input type="checkbox" checked={present.includes(p.id)} onChange={()=>toggle(present,p.id,setPresent)}/> {p.name}</label>)}
      {dialog?.activity.kind==='Self Learning'&&['checkin','checkout'].includes(dialog.operation)&&<>{dialog.operation==='checkin'&&<label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>I understand that the camera photo and location at check-in and check-out are used to verify attendance. Only authorized participants and the Coordinator can access the photo. Raw photos and coordinates are retained for up to 90 days. Contact the Coordinator if a device fails.</label>}<Button variant="outline" disabled={dialog.operation==='checkin'&&!consent} onClick={()=>void locate()}>{location?'Location captured':'Get current location'}</Button>{dialog.operation==='checkin'&&<><Button variant="outline" disabled={!consent} onClick={()=>setCamera(true)}>{photo?'Retake photo':'Open camera'}</Button>{camera&&<><video ref={video} autoPlay muted playsInline className="w-full rounded-md"/><Button onClick={capture}>Take photo</Button></>}{photo&&<Badge>Photo captured</Badge>}</>}</>}
      {['cancel','decline'].includes(dialog?.operation??'')&&<Label>Reason<Input value={reason} onChange={e=>setReason(e.target.value)}/></Label>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={close}>Back</Button><Button disabled={busy||(['cancel','decline'].includes(dialog?.operation??'')&&!reason.trim())||(dialog?.activity.kind==='Self Learning'&&['checkin','checkout'].includes(dialog.operation)&&(!location||(dialog.operation==='checkin'&&!consent)))} onClick={()=>void confirm()}>Confirm</Button></DialogFooter></DialogContent></Dialog>
  </section>
}
