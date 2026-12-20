/**
 * Zero-dependency, privacy-hardened conversion telemetry for claudeview.ai.
 *
 * Enforces the public privacy contract:
 * - Closed-enum event names and properties only (no email, URLs, query text, or DOM capture)
 * - Ephemeral per-page-load anonymous ID (no cookies, no cross-visit localStorage tracking ID)
 * - Always stamps $process_person_profile: false, $geoip_disable: true, $ip: null
 * - Respects Do Not Track, Global Privacy Control, and explicit localStorage opt-out
 * - No-op when PUBLIC_POSTHOG_KEY is unset
 */

import type { Channel } from '../../functions/_lib/attribution'
import {
  type ConversionSurface,
  isConversionSurface,
  isTierInterest,
  type TierInterest,
} from '../../functions/_lib/conversion-context'

export const POSTHOG_CAPTURE_URL = 'https://us.i.posthog.com/capture/'
export const TELEMETRY_OPT_OUT_KEY = 'claude_view_telemetry_opt_out'

export type ConversionEventName =
  | 'conversion_cta_viewed'
  | 'conversion_cta_clicked'
  | 'pro_preview_interacted'
  | 'waitlist_submitted'

export type ConversionPlacement =
  | 'hero_waitlist'
  | 'pricing_section'
  | 'pricing_card_oss'
  | 'pricing_card_pro'
  | 'pricing_card_team'
  | 'pricing_waitlist'
  | 'docs_waitlist'

export type ConversionTarget =
  | 'waitlist_scroll'
  | 'pricing_handoff'
  | 'pro_preview_modal'
  | 'docs_install'
  | 'github'

export type PreviewAction = 'tier_selected' | 'modal_opened' | 'modal_closed' | 'install_copied'

export type WaitlistOutcome = 'success' | 'duplicate' | 'validation_error' | 'api_error'

export interface ConversionEventProps {
  surface?: ConversionSurface
  placement?: ConversionPlacement
  tier_interest?: TierInterest
  target?: ConversionTarget
  action?: PreviewAction
  outcome?: WaitlistOutcome
  attribution_source?: Channel
  attribution_method?: 'utm' | 'referrer' | 'unknown'
}

export interface PrivacySignals {
  doNotTrack?: string | null
  globalPrivacyControl?: boolean | null
  optOutFlag?: string | null
}

let cachedPageDistinctId: string | null = null

function getPageDistinctId(): string {
  if (!cachedPageDistinctId) {
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    cachedPageDistinctId = `claude_view:web_anon:${id}`
  }
  return cachedPageDistinctId
}

interface BrowserRuntime {
  navigator?: {
    doNotTrack?: string | null
    msDoNotTrack?: string | null
    globalPrivacyControl?: boolean | null
    sendBeacon?: (url: string, data?: BodyInit | null) => boolean
  }
  window?: {
    doNotTrack?: string | null
  }
  localStorage?: {
    getItem: (key: string) => string | null
  }
}

/** Returns false if the user has expressed any browser or explicit opt-out signal. */
export function isTelemetryAllowed(signals?: PrivacySignals): boolean {
  if (signals) {
    if (signals.doNotTrack === '1' || signals.doNotTrack === 'yes') return false
    if (signals.globalPrivacyControl === true) return false
    if (signals.optOutFlag === '1' || signals.optOutFlag === 'true') return false
    return true
  }

  const runtime = globalThis as unknown as BrowserRuntime
  const nav = runtime.navigator
  if (!nav) return false
  const dnt = nav.doNotTrack ?? runtime.window?.doNotTrack ?? nav.msDoNotTrack ?? null
  let optOut: string | null = null
  try {
    optOut = runtime.localStorage ? runtime.localStorage.getItem(TELEMETRY_OPT_OUT_KEY) : null
  } catch {
    optOut = null
  }

  return isTelemetryAllowed({
    doNotTrack: dnt,
    globalPrivacyControl: nav.globalPrivacyControl ?? false,
    optOutFlag: optOut,
  })
}

/** Build a sanitized, closed-schema PostHog capture payload (zero PII). */
export function buildConversionPayload(
  apiKey: string,
  event: ConversionEventName,
  props: ConversionEventProps,
  distinctId = getPageDistinctId(),
) {
  const safeSurface: ConversionSurface = isConversionSurface(props.surface)
    ? props.surface
    : 'unknown'
  const safeTier: TierInterest = isTierInterest(props.tier_interest)
    ? props.tier_interest
    : 'general'

  const cleanProps: Record<string, unknown> = {
    product: 'claude_view',
    schema_version: 1,
    source: 'landing_web',
    deployment: 'landing_pages',
    ingestion_path: 'landing_client',
    environment: 'production',
    surface: safeSurface,
    tier_interest: safeTier,
    $process_person_profile: false,
    $geoip_disable: true,
    $ip: null,
  }

  if (props.placement) cleanProps.placement = props.placement
  if (props.target) cleanProps.target = props.target
  if (props.action) cleanProps.action = props.action
  if (props.outcome) cleanProps.outcome = props.outcome
  if (props.attribution_source) cleanProps.attribution_source = props.attribution_source
  if (props.attribution_method) cleanProps.attribution_method = props.attribution_method

  return {
    api_key: apiKey,
    event,
    distinct_id: distinctId,
    properties: cleanProps,
  }
}

/** Emit a closed-enum conversion event if configured and allowed by user privacy settings. */
export function trackConversionEvent(
  apiKey: string,
  event: ConversionEventName,
  props: ConversionEventProps,
): void {
  if (!apiKey || !isTelemetryAllowed()) return

  const payload = JSON.stringify(buildConversionPayload(apiKey, event, props))

  const runtime = globalThis as unknown as BrowserRuntime

  try {
    if (typeof runtime.navigator?.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' })
      if (runtime.navigator.sendBeacon(POSTHOG_CAPTURE_URL, blob)) return
    }
  } catch {
    // Fall back to keepalive fetch below
  }

  if (typeof fetch === 'function') {
    const init: RequestInit & { keepalive?: boolean } = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }
    fetch(POSTHOG_CAPTURE_URL, init).catch(() => {
      // Telemetry must never surface errors or block UX
    })
  }
}
