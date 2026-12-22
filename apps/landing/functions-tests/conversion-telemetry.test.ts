import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildConversionPayload,
  getPageDistinctId,
  isTelemetryAllowed,
  trackConversionEvent,
} from '../src/lib/conversion-telemetry'

afterEach(() => vi.unstubAllGlobals())

describe('landing conversion telemetry privacy contract', () => {
  it('suppresses telemetry when DNT, GPC, or explicit opt-out is set', () => {
    expect(isTelemetryAllowed({ doNotTrack: '1' })).toBe(false)
    expect(isTelemetryAllowed({ doNotTrack: 'yes' })).toBe(false)
    expect(isTelemetryAllowed({ globalPrivacyControl: true })).toBe(false)
    expect(isTelemetryAllowed({ optOutFlag: '1' })).toBe(false)
    expect(isTelemetryAllowed({ doNotTrack: '0', globalPrivacyControl: false })).toBe(true)
  })

  it('builds a zero-PII closed-enum payload with canonical host/url and clamps invalid surface/tier values', () => {
    const payload = buildConversionPayload(
      'phc_test',
      'conversion_cta_clicked',
      {
        surface: 'invalid_surface' as never,
        tier_interest: 'secret@example.com' as never,
        placement: 'pricing_card_pro',
        target: 'waitlist_scroll',
      },
      'claude_view:web_anon:test-1',
    )

    expect(payload).toEqual({
      api_key: 'phc_test',
      event: 'conversion_cta_clicked',
      distinct_id: 'claude_view:web_anon:test-1',
      properties: {
        product: 'claude_view',
        schema_version: 1,
        source: 'landing_web',
        deployment: 'landing_pages',
        ingestion_path: 'landing_client',
        environment: 'production',
        surface: 'unknown',
        tier_interest: 'general',
        placement: 'pricing_card_pro',
        target: 'waitlist_scroll',
        $host: 'claudeview.ai',
        $pathname: '/',
        $current_url: 'https://claudeview.ai/',
        $process_person_profile: false,
        $geoip_disable: true,
        $ip: null,
      },
    })
  })

  it('sends to first-party /ingest even when client apiKey is empty and respects privacy signals', () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('navigator', { doNotTrack: '0', globalPrivacyControl: false })
    vi.stubGlobal('location', {
      origin: 'https://claudeview.ai',
      hostname: 'claudeview.ai',
      pathname: '/pricing/',
    })
    vi.stubGlobal('fetch', fetchMock)

    trackConversionEvent('', 'conversion_cta_viewed', { surface: 'pricing_page' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [captureUrl, captureInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(captureUrl).toBe('/ingest')
    const sent = JSON.parse(String(captureInit.body))
    expect(sent).not.toHaveProperty('api_key')
    expect(sent.properties).toMatchObject({
      $host: 'claudeview.ai',
      $pathname: '/pricing/',
      $current_url: 'https://claudeview.ai/pricing/',
    })

    vi.stubGlobal('navigator', { doNotTrack: '1', globalPrivacyControl: false })
    trackConversionEvent('phc_live_key', 'conversion_cta_viewed', {
      surface: 'pricing_page',
      placement: 'pricing_section',
      tier_interest: 'pro',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('exposes a stable ephemeral page distinct_id matching the web_anon contract', () => {
    const first = getPageDistinctId()
    const second = getPageDistinctId()
    expect(first).toMatch(/^claude_view:web_anon:[A-Za-z0-9-]{8,64}$/)
    expect(second).toBe(first)
  })

  it('accepts hero_waitlist, pricing_waitlist, and docs_waitlist placements', () => {
    for (const placement of ['hero_waitlist', 'pricing_waitlist', 'docs_waitlist'] as const) {
      const payload = buildConversionPayload(
        'phc_test',
        'conversion_cta_viewed',
        { surface: 'pricing_page', placement, tier_interest: 'pro' },
        'claude_view:web_anon:test-placement',
      )
      expect(payload.properties.placement).toBe(placement)
    }
  })
})
