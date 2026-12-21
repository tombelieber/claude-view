import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequestPost } from '../functions/api/waitlist'

afterEach(() => vi.unstubAllGlobals())
describe('signup attribution persists with the successful registration', () => {
  it.each([false, true])(
    'preserves attribution through invalid referral retry=%s',
    async (retry) => {
      const inserts: Record<string, unknown>[] = []
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (url.includes('turnstile'))
          return Response.json({ success: true, hostname: 'claudeview.ai' })
        if (url.includes('select=position')) return Response.json([])
        if (init?.method === 'POST' && url.endsWith('/waitlist')) {
          inserts.push(JSON.parse(String(init.body)))
          if (retry && inserts.length === 1)
            return Response.json({ code: '23503' }, { status: 409 })
          return Response.json([{ position: 219, referral_code: 'Abcd1234' }])
        }
        if (url.includes('increment_referral_count')) return Response.json(null)
        return new Response('[]', { headers: { 'Content-Range': '0-0/219' } })
      })
      const pending: Promise<unknown>[] = []
      const response = (await onRequestPost({
        env: {
          SUPABASE_URL: 'https://db.test',
          SUPABASE_SECRET_KEY: 'secret',
          TURNSTILE_SECRET_KEY: 'test',
        },
        request: new Request('https://claudeview.ai/api/waitlist', {
          method: 'POST',
          body: JSON.stringify({
            email: 'test@example.com',
            ref: retry ? 'Invalid1' : undefined,
            turnstile_token: 'test',
            attribution: {
              attribution_source: 'github',
              attribution_method: 'utm',
              referrer_domain: 'google.com',
            },
          }),
        }),
        waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      } as never)) as Response
      await Promise.all(pending)
      expect(response.status).toBe(200)
      for (const insert of inserts) {
        expect(insert).toMatchObject({
          attribution_source: 'github',
          attribution_method: 'utm',
          referrer_domain: 'google.com',
        })
        expect(JSON.stringify(insert)).not.toContain('q=private')
      }
      expect(inserts).toHaveLength(retry ? 2 : 1)
    },
  )
  it('does not overwrite an existing registration or its original attribution', async () => {
    const writes: unknown[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('turnstile'))
        return Response.json({ success: true, hostname: 'claudeview.ai' })
      if (init?.method === 'POST') writes.push(url)
      if (url.includes('select=position'))
        return Response.json([{ position: 12, referral_code: 'Abcd1234' }])
      return new Response('[]', { headers: { 'Content-Range': '0-0/218' } })
    })
    const response = (await onRequestPost({
      env: {
        SUPABASE_URL: 'https://db.test',
        SUPABASE_SECRET_KEY: 'secret',
        TURNSTILE_SECRET_KEY: 'test',
      },
      request: new Request('https://claudeview.ai/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({
          email: 'existing@example.com',
          turnstile_token: 'test',
          attribution: {
            attribution_source: 'reddit',
            attribution_method: 'utm',
            referrer_domain: null,
          },
        }),
      }),
      waitUntil: () => {},
    } as never)) as Response
    expect(response.status).toBe(200)
    expect(writes).toEqual([])
  })

  it.each(['null', '[]', '"text"'])(
    'returns 400 Invalid JSON for non-object payload %s instead of throwing 500',
    async (rawPayload) => {
      const response = (await onRequestPost({
        env: {
          SUPABASE_URL: 'https://db.test',
          SUPABASE_SECRET_KEY: 'secret',
          TURNSTILE_SECRET_KEY: 'test',
        },
        request: new Request('https://claudeview.ai/api/waitlist', {
          method: 'POST',
          body: rawPayload,
        }),
        waitUntil: () => {},
      } as never)) as Response
      expect(response.status).toBe(400)
    },
  )

  it('returns 403 when Turnstile upstream responds non-OK instead of throwing 500', async () => {
    vi.stubGlobal('fetch', async () => new Response('upstream error', { status: 502 }))
    const response = (await onRequestPost({
      env: {
        SUPABASE_URL: 'https://db.test',
        SUPABASE_SECRET_KEY: 'secret',
        TURNSTILE_SECRET_KEY: 'test',
      },
      request: new Request('https://claudeview.ai/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({ email: 'valid@example.com', turnstile_token: 'tok' }),
      }),
      waitUntil: () => {},
    } as never)) as Response
    expect(response.status).toBe(403)
  })
})
