import { afterEach, describe, expect, it, vi } from 'vitest'

const posthogMock = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
}))

vi.mock('posthog-js', () => ({ default: posthogMock }))

import {
  buildShareEventProperties,
  buildShareLandingUrl,
  buildShareWaitlistUrl,
  initShareTelemetry,
  isShareTelemetryAllowed,
  resolveShareCtaViewPlacement,
  trackShareEvent,
} from './conversion-telemetry'

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('share viewer conversion telemetry', () => {
  it('respects DNT, GPC, and explicit opt-out flags', () => {
    expect(isShareTelemetryAllowed({ doNotTrack: '1' })).toBe(false)
    expect(isShareTelemetryAllowed({ globalPrivacyControl: true })).toBe(false)
    expect(isShareTelemetryAllowed({ optOutFlag: '1' })).toBe(false)
    expect(isShareTelemetryAllowed({ doNotTrack: '0', globalPrivacyControl: false })).toBe(true)
  })

  it('builds safe waitlist and landing handoff URLs with closed-enum tier values', () => {
    expect(buildShareWaitlistUrl('pro')).toBe(
      'https://claudeview.ai/pricing/?from=share_viewer&tier=pro#waitlist',
    )
    expect(buildShareWaitlistUrl('team')).toBe(
      'https://claudeview.ai/pricing/?from=share_viewer&tier=team#waitlist',
    )
    expect(buildShareWaitlistUrl('invalid' as never)).toBe(
      'https://claudeview.ai/pricing/?from=share_viewer&tier=pro#waitlist',
    )
    expect(buildShareLandingUrl()).toBe('https://claudeview.ai/?from=share_viewer')
  })

  it('stamps strict zero-PII isolation metadata on every event', () => {
    expect(
      buildShareEventProperties({
        placement: 'share_footer',
        tier_interest: 'team',
        target: 'pricing_handoff',
        duration_ms: 42.7,
      }),
    ).toEqual({
      product: 'claude_view',
      schema_version: 1,
      source: 'share_web',
      deployment: 'share_viewer',
      ingestion_path: 'share_client',
      environment: 'production',
      surface: 'share_viewer',
      $process_person_profile: false,
      $geoip_disable: true,
      $ip: null,
      duration_ms: 43,
      placement: 'share_footer',
      tier_interest: 'team',
      target: 'pricing_handoff',
    })
  })

  it('initializes PostHog in cookieless memory mode and captures only when allowed', () => {
    vi.stubGlobal('navigator', { doNotTrack: '0', globalPrivacyControl: false })

    expect(initShareTelemetry('phc_share_test', true)).toBe(true)
    expect(posthogMock.init).toHaveBeenCalledWith(
      'phc_share_test',
      expect.objectContaining({
        person_profiles: 'never',
        persistence: 'memory',
        ip: false,
        capture_pageview: false,
        autocapture: false,
        disable_session_recording: true,
      }),
    )

    trackShareEvent('conversion_cta_clicked', {
      placement: 'share_preview_modal',
      tier_interest: 'pro',
      target: 'pricing_handoff',
    })
    expect(posthogMock.capture).toHaveBeenCalledWith(
      'conversion_cta_clicked',
      expect.objectContaining({
        product: 'claude_view',
        surface: 'share_viewer',
        $process_person_profile: false,
      }),
    )

    // Subsequent DNT suppresses emission
    vi.stubGlobal('navigator', { doNotTrack: '1' })
    trackShareEvent('pro_preview_interacted', { action: 'tier_selected', tier_interest: 'team' })
    expect(posthogMock.capture).toHaveBeenCalledTimes(1)
  })

  it('resolves conversion_cta_viewed placement for empty state and active viewer', () => {
    expect(
      resolveShareCtaViewPlacement({
        loading: true,
        missingToken: false,
        error: null,
        missingKey: false,
        hasSession: false,
      }),
    ).toBeNull()
    expect(
      resolveShareCtaViewPlacement({
        loading: false,
        missingToken: true,
        error: null,
        missingKey: false,
        hasSession: false,
      }),
    ).toBe('share_empty_state')
    expect(
      resolveShareCtaViewPlacement({
        loading: false,
        missingToken: false,
        error: null,
        missingKey: false,
        hasSession: true,
      }),
    ).toBe('share_header')
    expect(
      resolveShareCtaViewPlacement({
        loading: false,
        missingToken: false,
        error: 'Share not found',
        missingKey: false,
        hasSession: false,
      }),
    ).toBeNull()
  })
})
