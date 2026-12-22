import { validateAttribution } from '../_lib/attribution'
import {
  type ConversionContext,
  isValidAnonDistinctId,
  normalizeCanonicalLandingPath,
  validateConversionContext,
} from '../_lib/conversion-context'
import {
  checkHoneypot,
  generateReferralCode,
  isDisposableEmail,
  isValidEmail,
} from '../_lib/waitlist-utils'

interface Env {
  SUPABASE_URL: string
  SUPABASE_SECRET_KEY: string
  TURNSTILE_SECRET_KEY: string
  POSTHOG_API_KEY?: string
}

interface WaitlistRow {
  position: number
  referral_code: string
}

const POSTHOG_CAPTURE_URL = 'https://us.i.posthog.com/capture/'
const FALLBACK_WAITLIST_DISTINCT_ID = 'claude_view:landing_waitlist'
const MAX_WAITLIST_BODY_BYTES = 8 * 1024 // 8 KiB
const ALLOWED_TURNSTILE_HOSTNAMES = new Set(['claudeview.ai', 'www.claudeview.ai'])
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.claude-view-landing\.pages\.dev$/i

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': 'https://claudeview.ai',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  Vary: 'Origin',
}

function genericAcceptedResponse(totalCount: number): Response {
  return Response.json(
    {
      accepted: true,
      message: "Thanks — you're on the waitlist! We'll be in touch soon.",
      total_count: totalCount,
    },
    { headers: CORS_HEADERS },
  )
}

interface WaitlistPageContext {
  host: string
  pathname: string
  currentUrl: string
}

function resolveWaitlistPageContext(
  request: Request,
  context: ConversionContext,
): WaitlistPageContext {
  const candidates = [request.headers.get('Origin'), request.headers.get('Referer'), request.url]
  let resolvedOrigin = 'https://claudeview.ai'
  let resolvedHost = 'claudeview.ai'
  let refererPath: string | null = null

  for (const raw of candidates) {
    if (!raw) continue
    try {
      const parsed = new URL(raw)
      if (
        ALLOWED_TURNSTILE_HOSTNAMES.has(parsed.hostname) ||
        PREVIEW_ORIGIN_RE.test(parsed.origin)
      ) {
        resolvedOrigin = parsed.origin
        resolvedHost = parsed.hostname
        break
      }
    } catch {
      // Ignore malformed header values
    }
  }

  const referer = request.headers.get('Referer')
  if (referer) {
    try {
      const parsedRef = new URL(referer)
      if (parsedRef.origin === resolvedOrigin) {
        refererPath = parsedRef.pathname
      }
    } catch {
      refererPath = null
    }
  }

  const pathname = normalizeCanonicalLandingPath(refererPath, context.surface)
  return {
    host: resolvedHost,
    pathname,
    currentUrl: `${resolvedOrigin}${pathname}`,
  }
}

/** Fire-and-forget zero-PII conversion capture (never includes email, IP, or referral code). */
async function trackWaitlistConversion(
  env: Env,
  params: {
    distinctId: string
    page: WaitlistPageContext
    context: ConversionContext
    attribution_source: string
    attribution_method: string
    outcome: 'success' | 'duplicate'
  },
): Promise<void> {
  if (!env.POSTHOG_API_KEY) return
  try {
    await fetch(POSTHOG_CAPTURE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: env.POSTHOG_API_KEY,
        event: 'waitlist_submitted',
        distinct_id: params.distinctId,
        properties: {
          product: 'claude_view',
          schema_version: 1,
          source: 'waitlist_api',
          deployment: 'landing_pages',
          ingestion_path: 'waitlist_api',
          environment: 'production',
          surface: params.context.surface,
          tier_interest: params.context.tier_interest,
          attribution_source: params.attribution_source,
          attribution_method: params.attribution_method,
          outcome: params.outcome,
          $host: params.page.host,
          $pathname: params.page.pathname,
          $current_url: params.page.currentUrl,
          $process_person_profile: false,
          $geoip_disable: true,
          $ip: null,
        },
      }),
      signal: AbortSignal.timeout(5000),
    })
  } catch (err) {
    console.warn('waitlist_telemetry_failed', err instanceof Error ? err.message : 'unknown')
  }
}

/** Parse PostgREST error code safely from a response body. */
function parsePgErrorCode(errBody: string): string {
  try {
    return (JSON.parse(errBody) as { code?: string }).code || ''
  } catch {
    return ''
  }
}

/** Insert a waitlist row, retrying without optional conversion columns if DB schema lags deploy. */
async function insertWaitlistRow(
  env: Env,
  basePayload: Record<string, unknown>,
  conversionFields: Partial<ConversionContext> | null,
): Promise<{ ok: boolean; status: number; rows?: WaitlistRow[]; errBody: string }> {
  const payload = conversionFields ? { ...basePayload, ...conversionFields } : basePayload
  let res = await supabaseRequest(env, '/rest/v1/waitlist', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(payload),
  })
  if (res.ok) {
    return { ok: true, status: res.status, rows: (await res.json()) as WaitlistRow[], errBody: '' }
  }
  const errBody = await res.text()
  // PGRST204 = column not found in PostgREST schema cache (e.g. deploy ahead of additive migration).
  if (conversionFields && res.status === 400 && parsePgErrorCode(errBody) === 'PGRST204') {
    res = await supabaseRequest(env, '/rest/v1/waitlist', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(basePayload),
    })
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        rows: (await res.json()) as WaitlistRow[],
        errBody: '',
      }
    }
    return { ok: false, status: res.status, errBody: await res.text() }
  }
  return { ok: false, status: res.status, errBody }
}

/** Supabase REST helper — uses Secret key (bypasses RLS). */
async function supabaseRequest(
  env: Env,
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(options.headers)
  headers.set('apikey', env.SUPABASE_SECRET_KEY)
  headers.set('Authorization', `Bearer ${env.SUPABASE_SECRET_KEY}`)
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  return fetch(`${env.SUPABASE_URL}${path}`, { ...options, headers })
}

/** Validate Cloudflare Turnstile token and hostname server-side. */
async function verifyTurnstile(token: string, secret: string, ip: string): Promise<boolean> {
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
  })
  if (!res.ok) return false
  const data = (await res.json()) as { success?: boolean; hostname?: string }
  if (data.success !== true) return false
  if (typeof data.hostname !== 'string' || !ALLOWED_TURNSTILE_HOSTNAMES.has(data.hostname)) {
    return false
  }
  return true
}

/** Get total waitlist count.
 *  Uses GET + Range: 0-0 (fetches at most 1 row) with count=exact to get total via Content-Range.
 *  Avoids sending Content-Type on a HEAD request, which is malformed HTTP and can confuse PostgREST.
 */
async function getCount(env: Env): Promise<number> {
  const res = await supabaseRequest(env, '/rest/v1/waitlist?select=id', {
    headers: { Prefer: 'count=exact', Range: '0-0' },
  })
  const range = res.headers.get('Content-Range') // "0-0/347" or "*/0" if empty table
  if (!range) return 0
  const match = range.match(/\/(\d+)$/)
  return match ? Number.parseInt(match[1], 10) : 0
}

// ─── POST /api/waitlist ──────────────────────────────────────────────
export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { env, request } = context

  // Enforce 8 KiB body cap before parsing JSON
  const contentLength = Number.parseInt(request.headers.get('Content-Length') || '0', 10)
  if (Number.isFinite(contentLength) && contentLength > MAX_WAITLIST_BODY_BYTES) {
    return Response.json(
      { error: 'Request body too large' },
      { status: 413, headers: CORS_HEADERS },
    )
  }

  let rawText: string
  try {
    rawText = await request.text()
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400, headers: CORS_HEADERS })
  }
  if (new TextEncoder().encode(rawText).byteLength > MAX_WAITLIST_BODY_BYTES) {
    return Response.json(
      { error: 'Request body too large' },
      { status: 413, headers: CORS_HEADERS },
    )
  }

  // Parse body
  let rawBody: unknown
  try {
    rawBody = JSON.parse(rawText)
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400, headers: CORS_HEADERS })
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return Response.json({ error: 'Invalid JSON' }, { status: 400, headers: CORS_HEADERS })
  }
  const body = rawBody as {
    email?: string
    ref?: string
    turnstile_token?: unknown
    company?: string
    attribution?: unknown
    tier_interest?: unknown
    surface?: unknown
    distinct_id?: unknown
  }

  const { email, ref, turnstile_token, company } = body
  const hasConversionContext = body.tier_interest !== undefined || body.surface !== undefined
  const conversionContext = validateConversionContext({
    tier_interest: body.tier_interest,
    surface: body.surface,
  })
  const conversionFields = hasConversionContext ? conversionContext : null
  const isPrivacyOptOut =
    request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1'
  const telemetryDistinctId =
    !isPrivacyOptOut && isValidAnonDistinctId(body.distinct_id)
      ? body.distinct_id
      : FALLBACK_WAITLIST_DISTINCT_ID
  const pageContext = resolveWaitlistPageContext(request, conversionContext)

  // Honeypot — if filled, silently return fake success (don't tip off bots).
  // Uses real total_count to avoid fingerprinting (hardcoded 999 was detectable).
  if (checkHoneypot(company)) {
    const fakeCount = await getCount(env)
    return Response.json(
      {
        position: Math.floor(Math.random() * 500) + 100,
        referral_code: generateReferralCode(),
        total_count: fakeCount,
      },
      { headers: CORS_HEADERS },
    )
  }

  // Validate Turnstile
  if (typeof turnstile_token !== 'string' || !turnstile_token) {
    return Response.json(
      { error: 'Missing verification token' },
      { status: 400, headers: CORS_HEADERS },
    )
  }
  const ip = request.headers.get('CF-Connecting-IP') || ''
  const turnstileValid = await verifyTurnstile(turnstile_token, env.TURNSTILE_SECRET_KEY, ip)
  if (!turnstileValid) {
    return Response.json({ error: 'Verification failed' }, { status: 403, headers: CORS_HEADERS })
  }

  // Validate email
  if (!email || !isValidEmail(email)) {
    return Response.json({ error: 'Invalid email address' }, { status: 400, headers: CORS_HEADERS })
  }

  const normalizedEmail = email.toLowerCase().trim()
  if (isDisposableEmail(normalizedEmail)) {
    return Response.json(
      { error: 'Please use a permanent email address' },
      { status: 400, headers: CORS_HEADERS },
    )
  }

  // Sanitize ref — must be exactly 8 alphanumeric chars (our referral code format).
  // Rejects oversized/malformed values before they reach Supabase.
  const normalizedRef = typeof ref === 'string' && /^[A-Za-z0-9]{8}$/.test(ref) ? ref : null
  const attribution = validateAttribution(body.attribution)

  // Check if email already exists (idempotent)
  const existingRes = await supabaseRequest(
    env,
    `/rest/v1/waitlist?email=eq.${encodeURIComponent(normalizedEmail)}&select=position,referral_code`,
    { headers: { Accept: 'application/json' } },
  )
  if (!existingRes.ok) {
    console.error('Supabase query error:', await existingRes.text())
    return Response.json({ error: 'Something went wrong' }, { status: 500, headers: CORS_HEADERS })
  }
  const existingRows = (await existingRes.json()) as WaitlistRow[]
  if (existingRows.length > 0) {
    if (env.POSTHOG_API_KEY) {
      context.waitUntil(
        trackWaitlistConversion(env, {
          distinctId: telemetryDistinctId,
          page: pageContext,
          context: conversionContext,
          attribution_source: attribution.attribution_source,
          attribution_method: attribution.attribution_method,
          outcome: 'duplicate',
        }),
      )
    }
    const total = await getCount(env)
    return genericAcceptedResponse(total)
  }

  // Insert new entry
  const referral_code = generateReferralCode()
  const insertResult = await insertWaitlistRow(
    env,
    {
      email: normalizedEmail,
      referral_code,
      referred_by: normalizedRef,
      ...attribution,
    },
    conversionFields,
  )

  if (!insertResult.ok || !insertResult.rows?.length) {
    const errBody = insertResult.errBody

    // PostgREST returns HTTP 409 for BOTH unique violations (23505) AND FK
    // violations (23503). We must parse the error body to distinguish them.
    // Ref: https://docs.postgrest.org/en/v14/references/errors.html
    if (insertResult.status === 409) {
      const pgCode = parsePgErrorCode(errBody)

      // 23505 = unique constraint (email already exists) — race condition with
      // concurrent signup. Re-fetch the winning row and return it.
      if (pgCode === '23505') {
        const retryRes = await supabaseRequest(
          env,
          `/rest/v1/waitlist?email=eq.${encodeURIComponent(normalizedEmail)}&select=position,referral_code`,
        )
        const retryRows = (await retryRes.json()) as WaitlistRow[]
        if (retryRows.length > 0) {
          if (env.POSTHOG_API_KEY) {
            context.waitUntil(
              trackWaitlistConversion(env, {
                distinctId: telemetryDistinctId,
                page: pageContext,
                context: conversionContext,
                attribution_source: attribution.attribution_source,
                attribution_method: attribution.attribution_method,
                outcome: 'duplicate',
              }),
            )
          }
          const total = await getCount(env)
          return genericAcceptedResponse(total)
        }
      }

      // 23503 = FK violation (referred_by code doesn't exist in waitlist table).
      // This happens when a user arrives via a stale or mistyped ?ref= link.
      // Fix: strip the invalid referred_by and retry the insert so the user's
      // signup is NOT silently lost.
      if (pgCode === '23503') {
        console.warn('Invalid referral code, retrying without referred_by:', normalizedRef)
        const retryInsert = await insertWaitlistRow(
          env,
          {
            email: normalizedEmail,
            referral_code,
            referred_by: null,
            ...attribution,
          },
          conversionFields,
        )
        if (retryInsert.ok && retryInsert.rows?.length) {
          const [retryInserted] = retryInsert.rows
          if (env.POSTHOG_API_KEY) {
            context.waitUntil(
              trackWaitlistConversion(env, {
                distinctId: telemetryDistinctId,
                page: pageContext,
                context: conversionContext,
                attribution_source: attribution.attribution_source,
                attribution_method: attribution.attribution_method,
                outcome: 'success',
              }),
            )
          }
          const total = await getCount(env)
          return Response.json(
            {
              position: retryInserted.position,
              referral_code: retryInserted.referral_code,
              total_count: total,
            },
            { headers: CORS_HEADERS },
          )
        }
        // Double-race: 23503 retry also hit 23505 (concurrent signup with same email).
        // Apply the same re-fetch pattern as the top-level 23505 handler.
        const retryPgCode = parsePgErrorCode(retryInsert.errBody)
        if (retryInsert.status === 409 && retryPgCode === '23505') {
          const reFetchRes = await supabaseRequest(
            env,
            `/rest/v1/waitlist?email=eq.${encodeURIComponent(normalizedEmail)}&select=position,referral_code`,
          )
          const reFetchRows = (await reFetchRes.json()) as WaitlistRow[]
          if (reFetchRows.length > 0) {
            if (env.POSTHOG_API_KEY) {
              context.waitUntil(
                trackWaitlistConversion(env, {
                  distinctId: telemetryDistinctId,
                  page: pageContext,
                  context: conversionContext,
                  attribution_source: attribution.attribution_source,
                  attribution_method: attribution.attribution_method,
                  outcome: 'duplicate',
                }),
              )
            }
            const total = await getCount(env)
            return genericAcceptedResponse(total)
          }
        }
      }
    }

    console.error('Supabase insert error:', errBody)
    return Response.json({ error: 'Something went wrong' }, { status: 500, headers: CORS_HEADERS })
  }

  const [inserted] = insertResult.rows

  // Increment referrer's count (background — must use waitUntil to survive past response).
  // Without waitUntil, CF Workers cancel non-awaited fetches after the response is sent.
  // Ref: https://developers.cloudflare.com/workers/runtime-apis/context/#waituntil
  if (normalizedRef) {
    context.waitUntil(
      supabaseRequest(env, '/rest/v1/rpc/increment_referral_count', {
        method: 'POST',
        body: JSON.stringify({ ref_code: normalizedRef }),
      }).catch((err) => console.error('Referral increment failed:', err)),
    )
  }

  if (env.POSTHOG_API_KEY) {
    context.waitUntil(
      trackWaitlistConversion(env, {
        distinctId: telemetryDistinctId,
        page: pageContext,
        context: conversionContext,
        attribution_source: attribution.attribution_source,
        attribution_method: attribution.attribution_method,
        outcome: 'success',
      }),
    )
  }

  const total = await getCount(env)
  return Response.json(
    { position: inserted.position, referral_code: inserted.referral_code, total_count: total },
    { headers: CORS_HEADERS },
  )
}

// ─── GET /api/waitlist (count) ───────────────────────────────────────
export const onRequestGet: PagesFunction<Env> = async (context) => {
  const total = await getCount(context.env)
  return Response.json(
    { total_count: total },
    {
      headers: {
        ...CORS_HEADERS,
        'Cache-Control': 'public, max-age=60',
      },
    },
  )
}

// ─── OPTIONS (CORS preflight) ────────────────────────────────────────
export const onRequestOptions: PagesFunction = async () => {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}
