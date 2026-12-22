import type { IncomingMessage,ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { runManagementDelivery } from '../server/management-delivery.ts'

export const maxDuration=60
export default async function handler(req:IncomingMessage,res:ServerResponse){
 const secret=process.env.CRON_SECRET, supplied=req.headers.authorization??''
 const expected=secret?`Bearer ${secret}`:''
 if(!secret||Buffer.byteLength(supplied)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(expected))){res.writeHead(401);res.end();return}
 const env=process.env
 const url=env.VITE_SUPABASE_URL,serviceKey=env.SUPABASE_SERVICE_ROLE_KEY,clientId=env.GOOGLE_CALENDAR_CLIENT_ID,clientSecret=env.GOOGLE_CALENDAR_CLIENT_SECRET,refreshToken=env.GOOGLE_CALENDAR_REFRESH_TOKEN,appUrl=env.MANAGEMENT_APP_URL
 if(!url||!serviceKey||!clientId||!clientSecret||!refreshToken||!appUrl){res.writeHead(503);res.end('Worker configuration incomplete');return}
 try{const result=await runManagementDelivery({url,serviceKey,clientId,clientSecret,refreshToken,appUrl,staging:env.MANAGEMENT_WORKER_STAGING!=='false',testRecipient:env.MANAGEMENT_TEST_RECIPIENT});res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result))}catch{res.writeHead(500);res.end('Worker failed; retry required')}
}
