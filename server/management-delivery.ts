import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'

const jobSchema=z.object({kind:z.enum(['MUC','Training']),id:z.number(),entity:z.uuid(),action:z.enum(['Booked','Rescheduled','Cancelled']),starts:z.string(),ends:z.string(),mode:z.string(),title:z.string(),attendees:z.array(z.email()),group:z.string()})
type Job=z.infer<typeof jobSchema>
type DeliveryConfig={url:string;serviceKey:string;clientId:string;clientSecret:string;refreshToken:string;appUrl:string;staging:boolean;testRecipient?:string}
const googleResponse=z.object({status:z.string().optional(),extendedProperties:z.object({private:z.record(z.string(),z.string()).optional()}).optional(),hangoutLink:z.string().optional(),htmlLink:z.string().optional()})

export function calendarPayload(job:Job,staging:boolean){
 const id=(staging?'abc':'kn')+job.entity.replaceAll('-','')
 return {id,summary:`${staging?'[STAGING] ':''}${job.kind} · ${job.title}`,
  start:{dateTime:new Date(job.starts).toISOString(),timeZone:'Asia/Jakarta'},end:{dateTime:new Date(job.ends).toISOString(),timeZone:'Asia/Jakarta'},
  description:`Hi everyone,\n\nThank you for making time for ${job.kind==='MUC'?'your mock teaching session':'our training session'}. ${job.kind==='MUC'?`Please review the lesson plans for all lessons in ${job.group} and prepare to explain the learning objectives, activities, and teaching materials. One lesson will be selected during the session.`:'Please review the assigned materials before the session.'}\n\nLooking forward to seeing you!\n\nMr Hanif\nCoordinator Teacher · Koding Next Yogyakarta${staging?'\n\nStaging test only. No attendance required.':''}`,
  attendees:job.attendees.map(email=>({email})),guestsCanInviteOthers:false,extendedProperties:{private:{knManagement:job.entity,change:String(job.id)}},
  ...(job.mode==='Online'?{conferenceData:{createRequest:{requestId:id,conferenceSolutionKey:{type:'hangoutsMeet'}}}}:{location:'Koding Next Yogyakarta'})}
}
async function token(config:DeliveryConfig){const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,refresh_token:config.refreshToken,grant_type:'refresh_token'}),signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error('Google OAuth refresh failed');return z.object({access_token:z.string()}).parse(await r.json()).access_token}
async function google(access:string,method:string,url:string,body?:unknown):Promise<z.infer<typeof googleResponse>|null>{const r=await fetch(url,{method,headers:{Authorization:`Bearer ${access}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});if(method==='GET'&&[404,410].includes(r.status))return null;if(!r.ok)throw new Error(`Google request failed (${r.status})`);return r.status===204?{}:googleResponse.parse(await r.json())}
function assertRecipients(config:DeliveryConfig,recipients:string[]){if(config.staging&&(!config.testRecipient||recipients.some(email=>email!==config.testRecipient&&email!=='hanif.ardiyanta@kodingnext.com')))throw new Error('Recipient outside staging test scope')}
function emailContent(to:string,title:string,body:string,id:string,config:DeliveryConfig){const safe=(value:string)=>value.replace(/[\r\n]/g,' ');return Buffer.from(`From: hanif.ardiyanta@kodingnext.com\r\nTo: ${safe(to)}\r\nSubject: =?UTF-8?B?${Buffer.from((config.staging?'[STAGING] ':'')+safe(title)).toString('base64')}?=\r\nMessage-ID: <kn-${id}@kodingnext.com>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nHi,\n\n${body}\n\nOpen your workspace: ${config.appUrl}/teacher-management\n\nWarm regards,\nMr Hanif\nCoordinator Teacher · Koding Next Yogyakarta${config.staging?'\nStaging test only.':''}`).toString('base64url')}
export async function runManagementDelivery(config:DeliveryConfig){
 const db=createClient(config.url,config.serviceKey,{auth:{persistSession:false,autoRefreshToken:false}})
 const maintenance=await db.rpc('muc_management_maintenance');if(maintenance.error)throw maintenance.error
 const expired=await db.rpc('muc_management_expired_photos');if(expired.error)throw expired.error
 for(const row of z.array(z.object({activity:z.uuid(),path:z.string().nullable()})).parse(expired.data)){if(row.path){const r=await db.storage.from('self-learning-checkin').remove([row.path]);if(r.error)continue}await db.rpc('muc_management_clear_photo',{target:row.activity})}
 let access:string|undefined;let calendars=0;let emails=0
 const accessToken=async()=>access??(access=await token(config))
 const claimed=await db.rpc('muc_management_claim_calendar');if(claimed.error)throw claimed.error
 if(claimed.data){const job=jobSchema.parse(claimed.data);try{assertRecipients(config,job.attendees);if(!job.attendees.length&&job.action==='Booked')throw new Error('Teacher account not linked');const auth=await accessToken();const payload=calendarPayload(job,config.staging);const base='https://www.googleapis.com/calendar/v3/calendars/primary/events';const url=`${base}/${payload.id}`;let event=await google(auth,'GET',url);if(event&&event.status==='cancelled')event=null
  if(event&&event.extendedProperties?.private?.knManagement!==job.entity&&!(config.staging&&event.extendedProperties?.private?.knStaging===job.entity))throw new Error('Calendar event ownership mismatch')
  if(job.action==='Cancelled'){if(event)await google(auth,'DELETE',url+'?sendUpdates=all');event={}}else if(!event){if(!job.attendees.length)throw new Error('Teacher account not linked');event=await google(auth,'POST',base+'?sendUpdates=all&conferenceDataVersion=1',payload)}else if(event.extendedProperties?.private?.change!==String(job.id)){const patch={start:payload.start,end:payload.end,attendees:payload.attendees,summary:payload.summary,description:payload.description,extendedProperties:payload.extendedProperties};event=await google(auth,'PATCH',url+'?sendUpdates=all&conferenceDataVersion=1',patch)}
  if(job.action!=='Cancelled'&&job.mode==='Online'&&!event?.hangoutLink)throw new Error('Waiting for Meet');const result=await db.rpc('muc_management_calendar_result',{job_kind:job.kind,target:job.id,success:true,meet_url:event?.hangoutLink??null,event_url:event?.htmlLink??null});if(result.error)throw result.error;calendars++
 }catch{await db.rpc('muc_management_calendar_result',{job_kind:job.kind,target:job.id,success:false})}}
 // Claim one email at a time so a retry cannot duplicate a queued batch under concurrent workers.
 const mail=await db.rpc('muc_management_claim_email');if(mail.error)throw mail.error
 if(mail.data){const item=z.object({id:z.uuid(),to:z.email(),title:z.string(),body:z.string()}).parse(mail.data);try{assertRecipients(config,[item.to]);await google(await accessToken(),'POST','https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{raw:emailContent(item.to,item.title,item.body,item.id,config)});const result=await db.rpc('muc_management_email_result',{target:item.id,success:true});if(result.error)throw result.error;emails++}catch{await db.rpc('muc_management_email_result',{target:item.id,success:false})}}
 return {calendars,emails}
}
