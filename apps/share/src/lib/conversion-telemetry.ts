/**
 * Privacy-hardened conversion & health telemetry for share.claudeview.ai.
 *
 * Enforces the public privacy promise:
 * - Zero cookies / memory-only persistence
 * - Closed-enum event properties only (never sends conversation text, keys, or URLs)
 * - Always stamps product='claude_view', $process_person_profile=false, $geoip_disable=true, $ip=null
 * - Respects Do Not Track, Global Privacy Control, and explicit localStorage opt-out
 */

import posthog from 'posthog-js'

export const LANDING_BASE_URL = 'https://claudeview.ai'
export const INSTALL_COMMAND = 'curl -fsSL https://get.claudeview.ai/install.sh | sh'
export const TELEMETRY_OPT_OUT_KEY = 'claude_view_telemetry_opt_out'

export type ShareTierInterest = 'general' | 'pro' | 'team'

export type ShareTelemetryEvent =
  | 'share_decrypt_success'
  | 'conversion_cta_viewed'
  | 'conversion_cta_clicked'
  | 'pro_preview_interacted'

export type SharePlacement =
  | 'share_header'
  | 'share_footer'
  | 'share_sidebar'
  | 'share_empty_state'
  | 'share_preview_modal'

export type ShareTarget = 'pro_preview_modal' | 'pricing_handoff' | 'landing_home'

export type SharePreviewAction =
  | 'modal_opened'
  | 'modal_closed'
  | 'tier_selected'
  | 'install_copied'

export interface ShareEventProps {
  duration_ms?: number
  placement?: SharePlacement
  tier_interest?: ShareTierInterest
  target?: ShareTarget
  action?: SharePreviewAction
}

export interface PrivacySignals {
  doNotTrack?: string | null
  globalPrivacyControl?: boolean | null
  optOutFlag?: string | null
}

let telemetryReady = false

export function isShareTelemetryAllowed(signals?: PrivacySignals): boolean {
  if (signals) {
    if (signals.doNotTrack === '1' || signals.doNotTrack === 'yes') return false
    if (signals.globalPrivacyControl === true) return false
    if (signals.optOutFlag === '1' || signals.optOutFlag === 'true') return false
    return true
  }

  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & {
    globalPrivacyControl?: boolean
    msDoNotTrack?: string
  }
  const win = typeof window !== 'undefined' ? (window as Window & { doNotTrack?: string }) : null
  const dnt = nav.doNotTrack ?? win?.doNotTrack ?? nav.msDoNotTrack ?? null
  let optOut: string | null = null
  try {
    optOut =
      typeof localStorage !== 'undefined' ? localStorage.getItem(TELEMETRY_OPT_OUT_KEY) : null
  } catch {
    optOut = null
  }

  return isShareTelemetryAllowed({
    doNotTrack: dnt,
    globalPrivacyControl: nav.globalPrivacyControl ?? false,
    optOutFlag: optOut,
  })
}

export function initShareTelemetry(
  apiKey = import.meta.env.VITE_POSTHOG_KEY,
  isProd = import.meta.env.PROD,
): boolean {
  if (telemetryReady || !isProd || !apiKey || !isShareTelemetryAllowed()) return telemetryReady

  posthog.init(apiKey, {
    api_host: 'https://us.i.posthog.com',
    person_profiles: 'never',
    persistence: 'memory',
    ip: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_performance: false,
    autocapture: false,
    disable_session_recording: true,
    disable_surveys: true,
  })
  telemetryReady = true
  return true
}

export function buildShareEventProperties(props: ShareEventProps): Record<string, unknown> {
  const clean: Record<string, unknown> = {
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
  }

  if (
    typeof props.duration_ms === 'number' &&
    Number.isFinite(props.duration_ms) &&
    props.duration_ms >= 0
  ) {
    clean.duration_ms = Math.round(props.duration_ms)
  }
  if (props.placement) clean.placement = props.placement
  if (props.tier_interest) clean.tier_interest = props.tier_interest
  if (props.target) clean.target = props.target
  if (props.action) clean.action = props.action

  return clean
}

export function trackShareEvent(event: ShareTelemetryEvent, props: ShareEventProps = {}): void {
  if (!telemetryReady || !isShareTelemetryAllowed()) return
  posthog.capture(event, buildShareEventProperties(props))
}

export function resolveShareCtaViewPlacement(state: {
  loading: boolean
  missingToken: boolean
  error: string | null
  missingKey: boolean
  hasSession: boolean
}): SharePlacement | null {
  if (state.loading) return null
  if (state.missingToken) return 'share_empty_state'
  if (!state.error && !state.missingKey && state.hasSession) return 'share_header'
  return null
}

export function buildShareWaitlistUrl(tier: ShareTierInterest = 'pro'): string {
  const safeTier: ShareTierInterest =
    tier === 'pro' || tier === 'team' || tier === 'general' ? tier : 'pro'
  return `${LANDING_BASE_URL}/pricing/?from=share_viewer&tier=${safeTier}#waitlist`
}

export function buildShareLandingUrl(): string {
  return `${LANDING_BASE_URL}/?from=share_viewer`
}
