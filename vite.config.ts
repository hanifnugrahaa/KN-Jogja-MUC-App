import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import { geminiNotes } from './server/gemini.ts'
import { localReportSignature } from './server/report-signature.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['GEMINI_API_KEY', 'MUC_SIGNATURE_PATH', 'VITE_SUPABASE_', 'VITE_TEACHER_MANAGEMENT_ENABLED'])
  const polish = geminiNotes(env.GEMINI_API_KEY ?? '')
  const signature = localReportSignature(env.MUC_SIGNATURE_PATH ?? '', env.VITE_SUPABASE_URL ?? '', env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '')
  return {
    plugins: [react(), tailwindcss(), {
      name: 'gemini-notes',
      configureServer(server) { server.middlewares.use('/api/polish-notes', async (req,res) => {
        if(env.VITE_TEACHER_MANAGEMENT_ENABLED==='true'){
          try{
            const access=await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/rpc/muc_management_identity`,{method:'POST',headers:{apikey:env.VITE_SUPABASE_PUBLISHABLE_KEY??'',Authorization:req.headers.authorization??'','Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)})
            const identity=access.ok?await access.json():null
            if(!identity||typeof identity!=='object'||!('role' in identity)||identity.role!=='coordinator')throw new Error('Unauthorized')
          }catch{res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Sign in with a coordinator account to use Polish Notes.'}));return}
        }
        return polish(req,res)
      }) },
      configurePreviewServer(server) { server.middlewares.use('/api/polish-notes', polish) },
    }, {
      name: 'local-report-signature',
      configureServer(server) { server.middlewares.use('/api/local-report-signature', signature) },
    }],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: { groups: [{ name: 'react', test: /[\\/]node_modules[\\/]react(?:-dom)?[\\/]/ }] },
        },
      },
    },
  }
})
