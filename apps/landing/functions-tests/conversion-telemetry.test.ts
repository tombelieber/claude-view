import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildConversionPayload,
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

  it('builds a zero-PII closed-enum payload and clamps invalid surface/tier values', () => {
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
        $process_person_profile: false,
        $geoip_disable: true,
        $ip: null,
      },
    })
  })

  it('no-ops when apiKey is empty and sends via fetch when allowed', () => {
    const fetchMock = vi.fn(async () => new Response('{"status":1}'))
    vi.stubGlobal('navigator', { doNotTrack: '0', globalPrivacyControl: false })
    vi.stubGlobal('fetch', fetchMock)

    trackConversionEvent('', 'conversion_cta_viewed', { surface: 'pricing_page' })
    expect(fetchMock).not.toHaveBeenCalled()

    trackConversionEvent('phc_live_key', 'conversion_cta_viewed', {
      surface: 'pricing_page',
      placement: 'pricing_section',
      tier_interest: 'pro',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/ingest')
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
