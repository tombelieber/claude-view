import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequestPost, resetIngestRateLimiterForTests } from '../functions/ingest'

interface TestEnv {
  POSTHOG_API_KEY?: string
}

function makeContext(
  body: string,
  options?: {
    headers?: Record<string, string>
    url?: string
    env?: TestEnv
  },
) {
  const pending: Promise<unknown>[] = []
  const request = new Request(options?.url ?? 'https://claudeview.ai/ingest', {
    method: 'POST',
    headers: {
      Origin: 'https://claudeview.ai',
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.10',
      ...(options?.headers ?? {}),
    },
    body,
  })

  return {
    pending,
    context: {
      request,
      env: options?.env ?? { POSTHOG_API_KEY: 'phc_server_secret_key' },
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise)
      },
    } as unknown as Parameters<typeof onRequestPost>[0],
  }
}

afterEach(() => {
  resetIngestRateLimiterForTests()
  vi.unstubAllGlobals()
})

describe('landing /ingest telemetry proxy', () => {
  it('forwards sanitized closed-enum payload using server key and strips PII', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const { context, pending } = makeContext(
      JSON.stringify({
        api_key: 'phc_client_spoofed',
        event: 'conversion_cta_viewed',
        distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
        properties: {
          surface: 'pricing_page',
          tier_interest: 'pro',
          placement: 'pricing_waitlist',
          email: 'user@example.com',
          raw_url: 'https://claudeview.ai/pricing?token=secret',
          $host: 'evil.example',
          $current_url: 'https://evil.example/leak?token=secret',
          $pathname: '/secret/path?foo=bar',
          attribution_source: 'github',
          attribution_method: 'utm',
          $ip: '198.51.100.1',
          ingestion_path: 'spoofed',
        },
      }),
    )

    const response = await onRequestPost(context)
    await Promise.all(pending)

    expect(response.status).toBe(204)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://us.i.posthog.com/capture/')
    expect(JSON.parse(String(init.body))).toEqual({
      api_key: 'phc_server_secret_key',
      event: 'conversion_cta_viewed',
      distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
      properties: {
        product: 'claude_view',
        schema_version: 1,
        source: 'landing_web',
        deployment: 'landing_pages',
        ingestion_path: 'landing_ingest_proxy',
        environment: 'production',
        surface: 'pricing_page',
        tier_interest: 'pro',
        placement: 'pricing_waitlist',
        attribution_source: 'github',
        attribution_method: 'utm',
        $host: 'claudeview.ai',
        $pathname: '/pricing/',
        $current_url: 'https://claudeview.ai/pricing/',
        $process_person_profile: false,
        $geoip_disable: true,
        $ip: null,
      },
    })
  })

  it('derives canonical $pathname and $current_url from same-origin Referer without query strings', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const { context, pending } = makeContext(
      JSON.stringify({
        event: 'conversion_cta_viewed',
        distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
        properties: { surface: 'share_viewer' },
      }),
      {
        headers: {
          Referer: 'https://claudeview.ai/pricing/?from=share_viewer&tier=pro#waitlist',
        },
      },
    )

    const response = await onRequestPost(context)
    await Promise.all(pending)
    expect(response.status).toBe(204)

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(String(init.body)).properties).toMatchObject({
      $host: 'claudeview.ai',
      $pathname: '/pricing/',
      $current_url: 'https://claudeview.ai/pricing/',
    })
  })

  it('returns 204 without forwarding when DNT or Sec-GPC is enabled', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const body = JSON.stringify({
      event: 'conversion_cta_viewed',
      distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
      properties: { surface: 'pricing_page' },
    })

    for (const headers of [{ DNT: '1' }, { 'Sec-GPC': '1' }]) {
      const { context, pending } = makeContext(body, { headers })
      const response = await onRequestPost(context)
      await Promise.all(pending)
      expect(response.status).toBe(204)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects disallowed Origin with 403', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const { context } = makeContext(
      JSON.stringify({
        event: 'conversion_cta_viewed',
        distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
      }),
      { headers: { Origin: 'https://evil.example' } },
    )
    const response = await onRequestPost(context)
    expect(response.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects invalid event or non-ephemeral distinct_id with 400', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const badEvent = makeContext(
      JSON.stringify({
        event: 'arbitrary_event',
        distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
      }),
    )
    expect((await onRequestPost(badEvent.context)).status).toBe(400)

    const badId = makeContext(
      JSON.stringify({
        event: 'conversion_cta_viewed',
        distinct_id: 'user@example.com',
      }),
    )
    expect((await onRequestPost(badId.context)).status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects payloads exceeding 4096 bytes with 413', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const oversized = JSON.stringify({
      event: 'conversion_cta_viewed',
      distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
      pad: 'x'.repeat(4200),
    })
    const { context } = makeContext(oversized)
    expect((await onRequestPost(context)).status).toBe(413)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('no-ops with 204 when POSTHOG_API_KEY is missing', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const { context, pending } = makeContext(
      JSON.stringify({
        event: 'conversion_cta_viewed',
        distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
        properties: { surface: 'pricing_page' },
      }),
      { env: {} },
    )
    const response = await onRequestPost(context)
    await Promise.all(pending)
    expect(response.status).toBe(204)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 429 after 60 requests per minute from the same IP', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const body = JSON.stringify({
      event: 'conversion_cta_viewed',
      distinct_id: 'claude_view:web_anon:12345678-1234-4123-8123-1234567890ab',
    })
    for (let i = 0; i < 60; i++) {
      const { context, pending } = makeContext(body, {
        headers: { 'CF-Connecting-IP': '198.51.100.77' },
      })
      const response = await onRequestPost(context)
      await Promise.all(pending)
      expect(response.status).toBe(204)
    }

    const overflow = makeContext(body, {
      headers: { 'CF-Connecting-IP': '198.51.100.77' },
    })
    const response = await onRequestPost(overflow.context)
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('60')
  })
})
