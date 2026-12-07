// Is the generate-feedback Edge Function deployed? Checked once per page load with a
// plain GET (no headers, so the browser sends no CORS preflight, and nothing about the
// dancer is sent). The platform answers a function that doesn't exist with a readable
// 404; a deployed one refuses the unsigned request (401) or the method (405). A missing
// API key is only known after a request, so `markNotesNotConnected` records that answer
// for the rest of the page load too.

import { useEffect, useState } from 'react'

export type NotesConnection = 'checking' | 'not_connected' | 'available'

const FUNCTION_NAME = 'generate-feedback'

let known: 'not_connected' | 'available' | null = null
const listeners = new Set<(c: NotesConnection) => void>()

function set(c: 'not_connected' | 'available') {
  known = c
  for (const l of listeners) l(c)
}

/** 404 → not deployed. Anything else (401, 405, offline, busy) counts as available: errors then show as alerts. */
export async function probeFunction(
  baseUrl: string | undefined,
  name: string,
  fetchFn: typeof fetch = fetch,
): Promise<'not_connected' | 'available'> {
  if (!baseUrl) return 'available'
  try {
    const res = await fetchFn(`${baseUrl.replace(/\/+$/, '')}/functions/v1/${name}`, { method: 'GET', credentials: 'omit' })
    return res.status === 404 ? 'not_connected' : 'available'
  } catch {
    return 'available'
  }
}

export const probeNotes = (baseUrl: string | undefined, fetchFn: typeof fetch = fetch) => probeFunction(baseUrl, FUNCTION_NAME, fetchFn)

export const supabaseUrl = (): string | undefined => (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()

export function markNotesNotConnected(): void {
  set('not_connected')
}

export function useNotesConnection(): NotesConnection {
  const [state, setState] = useState<NotesConnection>(known ?? 'checking')
  useEffect(() => {
    listeners.add(setState)
    if (!known) {
      void probeNotes(supabaseUrl()).then((c) => {
        if (!known) set(c)
      })
    }
    return () => {
      listeners.delete(setState)
    }
    // One check per page load.
  }, [])
  return state
}
