import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calendarPayload, runManagementDelivery } from '../server/management-delivery.ts'
import workerHandler from '../api/management-worker.ts'

const config={url:'http://localhost:54381',serviceKey:'test-key',clientId:'test-client',clientSecret:'test-secret',refreshToken:'test-refresh',appUrl:'http://localhost:5184',staging:true,testRecipient:'teacher@example.com'}
const base={kind:'MUC',id:1,entity:'00000000-0000-4000-8000-000000000001',action:'Booked',starts:'2027-01-04T01:00:00Z',ends:'2027-01-04T03:00:00Z',mode:'Online',title:'Teacher · Roblox · L1-L4',attendees:['teacher@example.com'],group:'L1-L4'}
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}})

test('worker endpoint rejects unauthenticated requests and mismatched bearer tokens',async()=>{
  const previous=process.env.CRON_SECRET;
  try{process.env.CRON_SECRET='staging-test-secret';for(const authorization of [undefined,'Bearer incorrect-secret','Bearer staging-test-secreX']){let status;await workerHandler({headers:{authorization}},{writeHead(code){status=code},end(){}});assert.equal(status,401)}}finally{if(previous===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=previous}
})

test('calendar payload includes online Meet request, offline location, participants and lesson plan preparation',()=>{
  const online=calendarPayload(base,true)
  assert.equal(online.conferenceData.createRequest.conferenceSolutionKey.type,'hangoutsMeet')
  assert.match(online.description,/lesson plans/)
  assert.deepEqual(online.attendees,[{email:'teacher@example.com'}])
  assert.equal(online.start.timeZone,'Asia/Jakarta')
  const offline=calendarPayload({...base,kind:'Training',mode:'Offline'},false)
  assert.equal(offline.location,'Koding Next Yogyakarta')
  assert.equal(offline.conferenceData,undefined)
})

test('delivery worker books, reschedules, cancels, sends confirmation and retries safely with simulated Google and Supabase',async()=>{
  const original=globalThis.fetch
  let job=base, remote=null, mail={id:'00000000-0000-4000-8000-000000000002',to:'teacher@example.com',title:'Monthly tasks',body:'Roblox · L1'}, updates=[], calls=[]
  globalThis.fetch=async(input,init={})=>{
    const url=String(input),method=init.method??'GET',body=typeof init.body==='string'?JSON.parse(init.body):null
    if(url.includes('/rest/v1/rpc/')){
      const name=url.split('/rpc/')[1].split('?')[0]
      if(name==='muc_management_maintenance')return json(null)
      if(name==='muc_management_expired_photos')return json([])
      if(name==='muc_management_claim_calendar')return json(job)
      if(name==='muc_management_claim_email')return json(mail)
      if(name.endsWith('_result')){updates.push(body);return json(null)}
      throw new Error('Unexpected RPC '+name)
    }
    if(url.startsWith('https://oauth2.googleapis.com/'))return json({access_token:'mock'})
    if(url.includes('gmail.googleapis.com')){calls.push(['mail',body]);return json({id:'mail'})}
    if(url.includes('googleapis.com/calendar')){
      calls.push([method,body])
      if(method==='GET')return remote?json(remote):json({},404)
      if(method==='POST'){remote={...body,hangoutLink:'https://meet.google.com/abc-defg-hij',htmlLink:'https://calendar.google.com/calendar/event?eid=mock'};return json(remote)}
      if(method==='PATCH'){remote={...remote,...body};return json(remote)}
      if(method==='DELETE'){remote=null;return new Response(null,{status:204})}
    }
    throw new Error('Unexpected fetch '+url)
  }
  try{
    assert.deepEqual(await runManagementDelivery(config),{calendars:1,emails:1})
    assert.ok(calls.some(([m])=>m==='POST'))
    assert.ok(calls.some(([m])=>m==='mail'))
    assert.ok(updates.every(u=>u.success))
    mail=null;calls=[];job={...base,id:2,action:'Rescheduled',starts:'2027-01-04T03:00:00Z',ends:'2027-01-04T05:00:00Z'}
    assert.equal((await runManagementDelivery(config)).calendars,1)
    assert.ok(calls.some(([m])=>m==='PATCH'))
    calls=[];assert.equal((await runManagementDelivery(config)).calendars,1);assert.deepEqual(calls.map(c=>c[0]),['GET'])
    job={...job,id:3,attendees:[]};assert.equal((await runManagementDelivery(config)).calendars,1);assert.deepEqual(remote.attendees,[])
    job={...job,id:4,action:'Cancelled'};assert.equal((await runManagementDelivery(config)).calendars,1);assert.equal(remote,null)
    job={...base,attendees:['outside@example.com']};calls=[];assert.equal((await runManagementDelivery(config)).calendars,0);assert.equal(calls.length,0);assert.equal(updates.at(-1).success,false)
  }finally{globalThis.fetch=original}
})
