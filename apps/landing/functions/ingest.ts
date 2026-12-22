import { CHANNELS } from './_lib/attribution'
import {
  isConversionSurface,
  isTierInterest,
  isValidAnonDistinctId,
  normalizeCanonicalLandingPath,
} from './_lib/conversion-context'

interface Env {
  POSTHOG_API_KEY?: string
}

const POSTHOG_CAPTURE_URL = 'https://us.i.posthog.com/capture/'
const MAX_BODY_BYTES = 4096
const RATE_WINDOW_MS = 60_000
const RATE_LIMIT_MAX = 60
const RATE_LIMIT_MAX_KEYS = 4096

const ALLOWED_EVENTS = new Set([
  'conversion_cta_viewed',
  'conversion_cta_clicked',
  'pro_preview_interacted',
  'waitlist_submitted',
])

const ALLOWED_PLACEMENTS = new Set([
  'hero_waitlist',
  'pricing_section',
  'pricing_card_oss',
  'pricing_card_pro',
  'pricing_card_team',
  'pricing_waitlist',
  'docs_waitlist',
])

const ALLOWED_TARGETS = new Set([
  'waitlist_scroll',
  'pricing_handoff',
  'pro_preview_modal',
  'docs_install',
  'github',
])

const ALLOWED_ACTIONS = new Set(['tier_selected', 'modal_opened', 'modal_closed', 'install_copied'])

const ALLOWED_OUTCOMES = new Set(['success', 'duplicate', 'validation_error', 'api_error'])
const ALLOWED_CHANNELS = new Set<string>(CHANNELS)
const ALLOWED_ATTRIBUTION_METHODS = new Set(['utm', 'referrer', 'unknown'])
const ALLOWED_PROD_ORIGINS = new Set(['https://claudeview.ai', 'https://www.claudeview.ai'])
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.claude-view-landing\.pages\.dev$/i
const LOCAL_HOST_RE = /^(?:localhost|127\.0\.0\.1)$/i
const encoder = new TextEncoder()

interface RateBucket {
  count: number
  resetAt: number
}

const rateBuckets = new Map<string, RateBucket>()

/** Reset in-isolate rate limiter state between unit tests. */
export function resetIngestRateLimiterForTests(): void {
  rateBuckets.clear()
}

function baseHeaders(): Record<string, string> {
  return { 'Cache-Control': 'no-store' }
}

function isAllowedOrigin(candidate: string | null, requestUrl: URL): string | null {
  if (!candidate) return null
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return null
  }
  const origin = parsed.origin
  if (ALLOWED_PROD_ORIGINS.has(origin) || PREVIEW_ORIGIN_RE.test(origin)) {
    return origin
  }
  if (
    parsed.protocol === 'http:' &&
    LOCAL_HOST_RE.test(parsed.hostname) &&
    LOCAL_HOST_RE.test(requestUrl.hostname)
  ) {
    return origin
  }
  return null
}

function resolveRequestOrigin(request: Request): string | null {
  const requestUrl = new URL(request.url)
  const originHeader = request.headers.get('Origin')
  if (originHeader !== null) {
    return isAllowedOrigin(originHeader, requestUrl)
  }
  const refererHeader = request.headers.get('Referer')
  if (refererHeader !== null) {
    return isAllowedOrigin(refererHeader, requestUrl)
  }
  return null
}

function takeRateToken(ip: string, now: number): boolean {
  const existing = rateBuckets.get(ip)
  if (!existing || existing.resetAt <= now) {
    if (rateBuckets.size >= RATE_LIMIT_MAX_KEYS) {
      for (const [key, bucket] of rateBuckets) {
        if (bucket.resetAt <= now) rateBuckets.delete(key)
      }
      if (rateBuckets.size >= RATE_LIMIT_MAX_KEYS) {
        const oldestKey = rateBuckets.keys().next().value
        if (oldestKey !== undefined) rateBuckets.delete(oldestKey)
      }
    }
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return true
  }
  if (existing.count >= RATE_LIMIT_MAX) return false
  existing.count += 1
  return true
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function pickAllowlisted(value: unknown, allowlist: Set<string>): string | undefined {
  return typeof value === 'string' && allowlist.has(value) ? value : undefined
}

export const onRequestOptions: PagesFunction<Env> = async ({ request }) => {
  const allowedOrigin = resolveRequestOrigin(request)
  const headers: Record<string, string> = {
    ...baseHeaders(),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  }
  if (allowedOrigin && ALLOWED_PROD_ORIGINS.has(allowedOrigin)) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin
  }
  return new Response(null, { status: 204, headers })
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context
  if (request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1') {
    return new Response(null, { status: 204, headers: baseHeaders() })
  }

  const allowedOrigin = resolveRequestOrigin(request)
  if (!allowedOrigin) {
    return new Response(null, { status: 403, headers: baseHeaders() })
  }

  const clientIp = (request.headers.get('CF-Connecting-IP') || '').trim() || 'unknown'
  if (!takeRateToken(clientIp, Date.now())) {
    return new Response(null, {
      status: 429,
      headers: { ...baseHeaders(), 'Retry-After': '60' },
    })
  }

  const rawBody = await request.text()
  if (encoder.encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return new Response(null, { status: 413, headers: baseHeaders() })
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return new Response(null, { status: 400, headers: baseHeaders() })
  }
  if (!isPlainObject(parsed)) {
    return new Response(null, { status: 400, headers: baseHeaders() })
  }

  const event = typeof parsed.event === 'string' ? parsed.event : ''
  const distinctId = typeof parsed.distinct_id === 'string' ? parsed.distinct_id : ''
  if (!ALLOWED_EVENTS.has(event) || !isValidAnonDistinctId(distinctId)) {
    return new Response(null, { status: 400, headers: baseHeaders() })
  }

  if (parsed.properties !== undefined && !isPlainObject(parsed.properties)) {
    return new Response(null, { status: 400, headers: baseHeaders() })
  }
  const rawProps = parsed.properties ?? {}
  const safeSurface = isConversionSurface(rawProps.surface) ? rawProps.surface : 'unknown'
  const originUrl = new URL(allowedOrigin)

  let refererPath: string | null = null
  const refererHeader = request.headers.get('Referer')
  if (refererHeader) {
    try {
      const refUrl = new URL(refererHeader)
      if (refUrl.origin === allowedOrigin) {
        refererPath = refUrl.pathname
      }
    } catch {
      refererPath = null
    }
  }
  const clientPathname = typeof rawProps.$pathname === 'string' ? rawProps.$pathname : null
  const safePathname = normalizeCanonicalLandingPath(refererPath ?? clientPathname, safeSurface)

  const cleanProps: Record<string, unknown> = {
    product: 'claude_view',
    schema_version: 1,
    source: 'landing_web',
    deployment: 'landing_pages',
    ingestion_path: 'landing_ingest_proxy',
    environment: 'production',
    surface: safeSurface,
    tier_interest: isTierInterest(rawProps.tier_interest) ? rawProps.tier_interest : 'general',
    $host: originUrl.hostname,
    $pathname: safePathname,
    $current_url: `${allowedOrigin}${safePathname}`,
    $process_person_profile: false,
    $geoip_disable: true,
    $ip: null,
  }

  const placement = pickAllowlisted(rawProps.placement, ALLOWED_PLACEMENTS)
  const target = pickAllowlisted(rawProps.target, ALLOWED_TARGETS)
  const action = pickAllowlisted(rawProps.action, ALLOWED_ACTIONS)
  const outcome = pickAllowlisted(rawProps.outcome, ALLOWED_OUTCOMES)
  const attributionSource = pickAllowlisted(rawProps.attribution_source, ALLOWED_CHANNELS)
  const attributionMethod = pickAllowlisted(
    rawProps.attribution_method,
    ALLOWED_ATTRIBUTION_METHODS,
  )

  if (placement) cleanProps.placement = placement
  if (target) cleanProps.target = target
  if (action) cleanProps.action = action
  if (outcome) cleanProps.outcome = outcome
  if (attributionSource) cleanProps.attribution_source = attributionSource
  if (attributionMethod) cleanProps.attribution_method = attributionMethod

  if (!env.POSTHOG_API_KEY) {
    return new Response(null, { status: 204, headers: baseHeaders() })
  }

  const outboundBody = JSON.stringify({
    api_key: env.POSTHOG_API_KEY,
    event,
    distinct_id: distinctId,
    properties: cleanProps,
  })

  context.waitUntil(
    fetch(POSTHOG_CAPTURE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: outboundBody,
      signal: AbortSignal.timeout(5000),
    })
      .then(() => undefined)
      .catch((err) => {
        console.warn('ingest_telemetry_failed', err instanceof Error ? err.message : 'unknown')
      }),
  )

  return new Response(null, { status: 204, headers: baseHeaders() })
}
