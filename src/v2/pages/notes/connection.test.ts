import { describe, expect, it } from 'vitest'
import { probeNotes } from './connection'

const answer = (status: number) => (async () => new Response(null, { status })) as unknown as typeof fetch

describe('probeNotes', () => {
  it('reads the platform 404 as not connected, with a plain GET to the function', async () => {
    let seen: { url: string; init?: RequestInit } | null = null
    const spy = (async (url: string, init?: RequestInit) => {
      seen = { url, init }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch
    expect(await probeNotes('https://x.supabase.co/', spy)).toBe('not_connected')
    expect(seen).toEqual({ url: 'https://x.supabase.co/functions/v1/generate-feedback', init: { method: 'GET', credentials: 'omit' } })
  })
  it('treats a deployed function’s 401 / 405 as available', async () => {
    expect(await probeNotes('https://x.supabase.co', answer(401))).toBe('available')
    expect(await probeNotes('https://x.supabase.co', answer(405))).toBe('available')
  })
  it('leaves Generate available when the check itself fails or there is no URL', async () => {
    expect(await probeNotes('https://x.supabase.co', (async () => Promise.reject(new Error('offline'))) as unknown as typeof fetch)).toBe('available')
    expect(await probeNotes(undefined)).toBe('available')
  })
})
