import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  parseConversionQueryParams,
  validateConversionContext,
} from '../functions/_lib/conversion-context'
import { onRequestPost } from '../functions/api/waitlist'

afterEach(() => vi.unstubAllGlobals())

describe('conversion context validation', () => {
  it('accepts valid closed-enum tier_interest and surface values', () => {
    expect(validateConversionContext({ tier_interest: 'PRO', surface: 'Share_Viewer' })).toEqual({
      tier_interest: 'pro',
      surface: 'share_viewer',
    })
    expect(validateConversionContext({ tier_interest: 'team', surface: 'pricing_page' })).toEqual({
      tier_interest: 'team',
      surface: 'pricing_page',
    })
  })

  it('clamps unknown, malformed, or PII-like inputs to safe defaults', () => {
    expect(
      validateConversionContext({
        tier_interest: 'user@example.com',
        surface: 'https://private.internal/path',
      }),
    ).toEqual({
      tier_interest: 'general',
      surface: 'unknown',
    })
    expect(validateConversionContext({ tier_interest: 123, surface: ['pro'] })).toEqual({
      tier_interest: 'general',
      surface: 'unknown',
    })
  })

  it('parses valid ?from=...&tier=... query params and ignores unknown ones', () => {
    expect(
      parseConversionQueryParams('?from=share_viewer&tier=team&email=ignore@example.com'),
    ).toEqual({
      surface: 'share_viewer',
      tier_interest: 'team',
    })
    expect(parseConversionQueryParams('?from=evil&tier=enterprise_custom')).toEqual({})
  })
})

describe('waitlist API conversion context & telemetry', () => {
  it('persists tier_interest and surface and emits zero-PII PostHog capture when configured', async () => {
    const inserts: Record<string, unknown>[] = []
    const posthogPayloads: Record<string, unknown>[] = []

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('turnstile'))
        return Response.json({ success: true, hostname: 'claudeview.ai' })
      if (url.includes('select=position')) return Response.json([])
      if (url.includes('posthog.com/capture')) {
        posthogPayloads.push(JSON.parse(String(init?.body)))
        return Response.json({ status: 1 })
      }
      if (init?.method === 'POST' && url.endsWith('/waitlist')) {
        inserts.push(JSON.parse(String(init.body)))
        return Response.json([{ position: 343, referral_code: 'Abcd1234' }])
      }
      return new Response('[]', { headers: { 'Content-Range': '0-0/343' } })
    })

    const pending: Promise<unknown>[] = []
    const response = (await onRequestPost({
      env: {
        SUPABASE_URL: 'https://db.test',
        SUPABASE_SECRET_KEY: 'secret',
        TURNSTILE_SECRET_KEY: 'test',
        POSTHOG_API_KEY: 'phc_test_key',
      },
      request: new Request('https://claudeview.ai/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({
          email: 'builder@example.com',
          turnstile_token: 'tok',
          tier_interest: 'pro',
          surface: 'share_viewer',
          attribution: {
            attribution_source: 'github',
            attribution_method: 'utm',
            referrer_domain: null,
          },
        }),
      }),
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    } as never)) as Response

    await Promise.all(pending)
    expect(response.status).toBe(200)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      tier_interest: 'pro',
      surface: 'share_viewer',
      attribution_source: 'github',
    })

    expect(posthogPayloads).toHaveLength(1)
    const serialized = JSON.stringify(posthogPayloads[0])
    expect(serialized).not.toContain('builder@example.com')
    expect(serialized).not.toContain('Abcd1234')
    expect(posthogPayloads[0]).toMatchObject({
      event: 'waitlist_submitted',
      distinct_id: 'claude_view:landing_waitlist',
      properties: {
        product: 'claude_view',
        schema_version: 1,
        ingestion_path: 'waitlist_api',
        surface: 'share_viewer',
        tier_interest: 'pro',
        outcome: 'success',
        $process_person_profile: false,
        $geoip_disable: true,
        $ip: null,
      },
    })
  })

  it('retries seamlessly without optional columns when Supabase returns PGRST204', async () => {
    const inserts: Record<string, unknown>[] = []

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('turnstile'))
        return Response.json({ success: true, hostname: 'claudeview.ai' })
      if (url.includes('select=position')) return Response.json([])
      if (init?.method === 'POST' && url.endsWith('/waitlist')) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        inserts.push(body)
        if ('tier_interest' in body) {
          return Response.json(
            { code: 'PGRST204', message: "Could not find the 'tier_interest' column" },
            { status: 400 },
          )
        }
        return Response.json([{ position: 344, referral_code: 'Wxyz5678' }])
      }
      return new Response('[]', { headers: { 'Content-Range': '0-0/344' } })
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
          email: 'fallback@example.com',
          turnstile_token: 'tok',
          tier_interest: 'team',
          surface: 'pricing_page',
        }),
      }),
      waitUntil: () => {},
    } as never)) as Response

    expect(response.status).toBe(200)
    expect(inserts).toHaveLength(2)
    expect(inserts[0]).toMatchObject({ tier_interest: 'team', surface: 'pricing_page' })
    expect(inserts[1]).not.toHaveProperty('tier_interest')
    expect(inserts[1]).not.toHaveProperty('surface')
  })

  it('tracks duplicate submissions internally without leaking position or referral_code', async () => {
    const posthogPayloads: Record<string, unknown>[] = []

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('turnstile'))
        return Response.json({ success: true, hostname: 'claudeview.ai' })
      if (url.includes('select=position')) {
        return Response.json([{ position: 12, referral_code: 'Exist123' }])
      }
      if (url.includes('posthog.com/capture')) {
        posthogPayloads.push(JSON.parse(String(init?.body)))
        return Response.json({ status: 1 })
      }
      return new Response('[]', { headers: { 'Content-Range': '0-0/344' } })
    })

    const pending: Promise<unknown>[] = []
    const response = (await onRequestPost({
      env: {
        SUPABASE_URL: 'https://db.test',
        SUPABASE_SECRET_KEY: 'secret',
        TURNSTILE_SECRET_KEY: 'test',
        POSTHOG_API_KEY: 'phc_test_key',
      },
      request: new Request('https://claudeview.ai/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({
          email: 'existing@example.com',
          turnstile_token: 'tok',
          tier_interest: 'team',
          surface: 'pricing_page',
        }),
      }),
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    } as never)) as Response

    await Promise.all(pending)
    expect(response.status).toBe(200)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://claudeview.ai')
    const json = (await response.json()) as Record<string, unknown>
    expect(json.accepted).toBe(true)
    expect(json).not.toHaveProperty('duplicate')
    expect(json).not.toHaveProperty('position')
    expect(json).not.toHaveProperty('referral_code')
    expect(posthogPayloads).toHaveLength(1)
    expect(posthogPayloads[0]).toMatchObject({
      event: 'waitlist_submitted',
      properties: {
        outcome: 'duplicate',
        tier_interest: 'team',
        surface: 'pricing_page',
      },
    })
  })

  it('rejects oversized bodies (>8 KiB), bad Turnstile hostnames, and disposable emails', async () => {
    const baseEnv = {
      SUPABASE_URL: 'https://db.test',
      SUPABASE_SECRET_KEY: 'secret',
      TURNSTILE_SECRET_KEY: 'test',
    }
    const oversized = (await onRequestPost({
      env: baseEnv,
      request: new Request('https://claudeview.ai/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({ email: 'a@example.com', pad: 'x'.repeat(9000) }),
      }),
      waitUntil: () => {},
    } as never)) as Response
    expect(oversized.status).toBe(413)

    vi.stubGlobal('fetch', async () => Response.json({ success: true, hostname: 'evil.example' }))
    const badHost = (await onRequestPost({
      env: baseEnv,
      request: new Request('https://claudeview.ai/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({ email: 'a@example.com', turnstile_token: 'tok' }),
      }),
      waitUntil: () => {},
    } as never)) as Response
    expect(badHost.status).toBe(403)

    vi.stubGlobal('fetch', async () => Response.json({ success: true, hostname: 'claudeview.ai' }))
    const disposable = (await onRequestPost({
      env: baseEnv,
      request: new Request('https://claudeview.ai/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({ email: `${'spam'}@${'mailinator.com'}`, turnstile_token: 'tok' }),
      }),
      waitUntil: () => {},
    } as never)) as Response
    expect(disposable.status).toBe(400)
  })

  it('emits waitlist_submitted duplicate telemetry on concurrent 23505 insert race', async () => {
    const posthogPayloads: Record<string, unknown>[] = []
    let lookupCalls = 0

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('turnstile'))
        return Response.json({ success: true, hostname: 'claudeview.ai' })
      if (url.includes('select=position')) {
        lookupCalls++
        if (lookupCalls === 1) return Response.json([])
        return Response.json([{ position: 77, referral_code: 'Race1234' }])
      }
      if (init?.method === 'POST' && url.endsWith('/waitlist')) {
        return Response.json({ code: '23505', message: 'duplicate key value' }, { status: 409 })
      }
      if (url.includes('posthog.com/capture')) {
        posthogPayloads.push(JSON.parse(String(init?.body)))
        return Response.json({ status: 1 })
      }
      return new Response('[]', { headers: { 'Content-Range': '0-0/344' } })
    })

    const pending: Promise<unknown>[] = []
    const response = (await onRequestPost({
      env: {
        SUPABASE_URL: 'https://db.test',
        SUPABASE_SECRET_KEY: 'secret',
        TURNSTILE_SECRET_KEY: 'test',
        POSTHOG_API_KEY: 'phc_test_key',
      },
      request: new Request('https://claudeview.ai/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({
          email: 'race@example.com',
          turnstile_token: 'tok',
          tier_interest: 'pro',
          surface: 'pricing_page',
        }),
      }),
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    } as never)) as Response

    await Promise.all(pending)
    expect(response.status).toBe(200)
    const json = (await response.json()) as Record<string, unknown>
    expect(json.accepted).toBe(true)
    expect(json).not.toHaveProperty('duplicate')
    expect(json).not.toHaveProperty('position')
    expect(json).not.toHaveProperty('referral_code')
    expect(posthogPayloads).toHaveLength(1)
    expect(posthogPayloads[0]).toMatchObject({
      event: 'waitlist_submitted',
      properties: {
        outcome: 'duplicate',
        tier_interest: 'pro',
        surface: 'pricing_page',
      },
    })
  })
})
