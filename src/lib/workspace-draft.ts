import { createContext, useContext, useLayoutEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

export const WorkspaceDraftContext = createContext('')

const prefix = 'kn-teach-lab-draft:'
const backupPrefix = 'kn-teach-lab-draft-backup:'
const retention = 7*24*60*60*1000

export function clearWorkspaceDrafts(userId:string) {
  for(const [storageName,marker] of [['sessionStorage',prefix],['localStorage',backupPrefix]] as const){
    try {
      const storage=window[storageName]
      for(let index=storage.length-1;index>=0;index--){const key=storage.key(index);if(key?.startsWith(marker+userId+':'))storage.removeItem(key)}
    } catch { /* Storage may be disabled. */ }
  }
}

// The current tab owns its draft; a seven-day device backup supports reopening the browser.
export function useWorkspaceDraft<T>(field: string, initial: T | (() => T), override = false): [T, Dispatch<SetStateAction<T>>, boolean, boolean] {
  const scope = useContext(WorkspaceDraftContext)
  const key = scope ? prefix + scope + ':' + field : ''
  const backupKey=scope?backupPrefix+scope+':'+field:''
  const [saved,setSaved]=useState(false)
  const [initialDraft] = useState<{value:T;restored:boolean}>(() => {
    const fallback=typeof initial === 'function' ? (initial as () => T)() : initial
    if (key && !override) {
      try {
        let stored = sessionStorage.getItem(key)
        if(stored===null){
          const backup=JSON.parse(localStorage.getItem(backupKey)??'null') as {savedAt?:number;value?:unknown}|null
          if(backup&&typeof backup.savedAt==='number'&&Date.now()-backup.savedAt<retention)stored=JSON.stringify(backup.value)
          else localStorage.removeItem(backupKey)
        }
        if (stored !== null) {
          const parsed:unknown=JSON.parse(stored)
          if(fallback===null ? parsed===null||typeof parsed==='object' : Array.isArray(fallback) ? Array.isArray(parsed)&&parsed.every(v=>typeof v==='string') : typeof parsed===typeof fallback && parsed!==null)return {value:parsed as T,restored:true}
        }
      } catch { /* Recover with the form defaults. */ }
    }
    return {value:fallback,restored:false}
  })
  const [value,setValue]=useState(initialDraft.value)
  useLayoutEffect(() => {
    if (!key) return
    let backupSaved=false
    try { sessionStorage.setItem(key, JSON.stringify(value)) } catch { /* Try the persistent backup. */ }
    try { localStorage.setItem(backupKey,JSON.stringify({savedAt:Date.now(),value}));backupSaved=true } catch { /* Keep the tab-local draft. */ }
    setSaved(backupSaved)
  }, [key,backupKey,value])
  return [value, setValue, saved, initialDraft.restored]
}
