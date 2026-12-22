import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { Bell } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
const schema=z.array(z.object({id:z.uuid(),title:z.string(),body:z.string(),created_at:z.string(),read_at:z.string().nullable()}))
export function ManagementNotifications({client}:{client:SupabaseClient}){
 const [rows,setRows]=useState<z.infer<typeof schema>>([])
 const [error,setError]=useState(false)
 useEffect(()=>{let alive=true;async function load(){const r=await client.rpc('muc_management_notifications');const parsed=schema.safeParse(r.data);if(alive){setError(!!r.error||!parsed.success);if(parsed.success)setRows(parsed.data)}}void load();const timer=setInterval(load,15000);return()=>{alive=false;clearInterval(timer)}},[client])
 async function mark(id:string){const r=await client.rpc('muc_management_notifications',{mark_read:id});const parsed=schema.safeParse(r.data);if(parsed.success)setRows(parsed.data);else setError(true)}
 const unread=rows.filter(r=>!r.read_at).length
 return <Dialog><DialogTrigger asChild><Button variant="ghost" aria-label={`Notifications, ${unread} unread`}><Bell/>{unread>0&&<Badge>{unread}</Badge>}</Button></DialogTrigger><DialogContent className="max-h-[85dvh] overflow-y-auto"><DialogHeader><DialogTitle>Notifications</DialogTitle><DialogDescription>Recent teacher development updates</DialogDescription></DialogHeader>{error&&<p role="alert">Could not load notifications.</p>}{!rows.length&&!error&&<p>No notifications yet.</p>}{rows.map(r=><div key={r.id} className="border-b pb-3 space-y-1"><div className="flex items-center justify-between gap-2"><strong>{r.title}</strong>{!r.read_at&&<Button size="sm" variant="ghost" onClick={()=>void mark(r.id)}>Mark read</Button>}</div><p className="text-sm whitespace-pre-line">{r.body}</p><small className="text-muted-foreground">{new Date(r.created_at).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'})} WIB</small></div>)}</DialogContent></Dialog>
}
