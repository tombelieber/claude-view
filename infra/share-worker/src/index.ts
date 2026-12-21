import { withSentry } from '@sentry/cloudflare'
import { AuthError, requireAuth } from './auth'
import { getCorsHeaders, getPublicCorsHeaders } from './cors'
import { extractShareEdgeContext } from './edge-telemetry'
import { checkRateLimit, cleanupExpiredWindows } from './rate-limit'
import { generateToken } from './token'

export interface Env {
  SHARE_BUCKET: R2Bucket
  DB: D1Database
  ENVIRONMENT: string
  SUPABASE_URL: string
  POSTHOG_API_KEY: string
  SENTRY_DSN?: string
}

const MAX_BLOB_BYTES = 50 * 1024 * 1024 // 50MB
const MAX_JSON_BODY_BYTES = 1024 // 1KB for JSON endpoints
const MAX_ACTIVE_SHARES_PER_USER = 50
const MAX_TOTAL_BYTES_PER_USER = 250 * 1024 * 1024 // 250MB
const SHARE_TTL_SECS = 90 * 24 * 3600 // 90 days
const MAX_SESSION_ID_LENGTH = 128
const MAX_TITLE_LENGTH = 200
const TOKEN_PATTERN = /^[a-zA-Z0-9]{22}$/ // 22-char base62

const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
} as const

const RATE_LIMITS = {
  create: { limit: 10, windowSecs: 3600 },
  read: { limit: 300, windowSecs: 60 },
  delete: { limit: 100, windowSecs: 3600 },
  list: { limit: 60, windowSecs: 60 },
} as const

export default withSentry(
  (env: Env) => ({
    dsn: env.SENTRY_DSN,
    environment: env.ENVIRONMENT,
    tracesSampleRate: 0.1,
  }),
  {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url)
      const corsHeaders = getCorsHeaders(request, env)

      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders })
      }

      try {
        const response = await route(url, request, env, ctx)
        // Only apply default CORS if handler didn't set its own
        // (e.g. handleGetShare uses permissive Access-Control-Allow-Origin: *)
        if (!response.headers.has('Access-Control-Allow-Origin')) {
          for (const [k, v] of Object.entries(corsHeaders)) {
            response.headers.set(k, v)
          }
        }
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
          response.headers.set(k, v)
        }
        return response
      } catch (err) {
        if (err instanceof AuthError) {
          return jsonResponse({ error: err.message }, err.status, corsHeaders)
        }
        const errMsg = err instanceof Error ? err.message : 'Unknown error'
        console.error(`Unhandled error on ${request.method} ${url.pathname}: ${errMsg}`)
        return jsonResponse({ error: 'Internal server error' }, 500, corsHeaders)
      }
    },

    async scheduled(
      _controller: ScheduledController,
      env: Env,
      _ctx: ExecutionContext,
    ): Promise<void> {
      const now = Math.floor(Date.now() / 1000)
      const cutoff = now - 3600
      const { results } = await env.DB.prepare(
        "SELECT token FROM shares WHERE status = 'pending' AND created_at < ? ORDER BY created_at ASC LIMIT 100",
      )
        .bind(cutoff)
        .all<{ token: string }>()

      let cleaned = 0
      for (const row of results) {
        try {
          await env.SHARE_BUCKET.delete(`shares/${row.token}`)
          await env.DB.prepare('DELETE FROM shares WHERE token = ?').bind(row.token).run()
          cleaned++
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unknown error'
          console.error(`Failed to clean pending share ${row.token}: ${msg}`)
        }
      }
      if (results.length > 0) {
        console.log(`Cleaned ${cleaned}/${results.length} stale pending shares`)
      }

      const { results: expiredResults } = await env.DB.prepare(
        "SELECT token FROM shares WHERE status = 'ready' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY expires_at ASC LIMIT 100",
      )
        .bind(now)
        .all<{ token: string }>()

      let expiredCleaned = 0
      for (const row of expiredResults) {
        try {
          await env.SHARE_BUCKET.delete(`shares/${row.token}`)
          await env.DB.prepare('DELETE FROM shares WHERE token = ?').bind(row.token).run()
          expiredCleaned++
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unknown error'
          console.error(`Failed to purge expired share ${row.token}: ${msg}`)
        }
      }
      if (expiredResults.length > 0) {
        console.log(`Purged ${expiredCleaned}/${expiredResults.length} expired ready shares`)
      }

      await cleanupExpiredWindows(env.DB)
    },
  },
)

async function route(
  url: URL,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const path = url.pathname
  const method = request.method

  if (path === '/api/share' && method === 'POST') {
    return handleCreateShare(request, env, ctx)
  }

  const blobMatch = path.match(/^\/api\/share\/([\w]+)\/blob$/)
  if (blobMatch && method === 'PUT') {
    if (!TOKEN_PATTERN.test(blobMatch[1])) return jsonResponse({ error: 'Invalid token' }, 400)
    return handleUploadBlob(blobMatch[1], request, env)
  }

  const shareMatch = path.match(/^\/api\/share\/([\w]+)$/)
  if (shareMatch && method === 'GET') {
    if (!TOKEN_PATTERN.test(shareMatch[1])) return jsonResponse({ error: 'Invalid token' }, 400)
    return handleGetShare(shareMatch[1], request, env, ctx)
  }

  if (shareMatch && method === 'DELETE') {
    if (!TOKEN_PATTERN.test(shareMatch[1])) return jsonResponse({ error: 'Invalid token' }, 400)
    return handleDeleteShare(shareMatch[1], request, env, ctx)
  }

  const sessionDeleteMatch = path.match(/^\/api\/shares\/by-session\/([\w-]+)$/)
  if (sessionDeleteMatch && method === 'DELETE') {
    return handleDeleteShareBySession(sessionDeleteMatch[1], request, env, ctx)
  }

  if (path === '/api/shares' && method === 'GET') {
    return handleListShares(request, env)
  }

  return jsonResponse({ error: 'Not found' }, 404)
}

// ---- Handlers ----

async function handleCreateShare(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const user = await requireAuth(request, env.SUPABASE_URL)

  const rl = await checkRateLimit(
    env.DB,
    `${user.userId}:create`,
    RATE_LIMITS.create.limit,
    RATE_LIMITS.create.windowSecs,
  )
  if (!rl.allowed) {
    return jsonResponse(
      {
        error: 'Rate limit exceeded',
        retry_after: rl.resetAt - Math.floor(Date.now() / 1000),
      },
      429,
      {
        'Retry-After': String(rl.resetAt - Math.floor(Date.now() / 1000)),
      },
    )
  }

  const contentLength = Number.parseInt(request.headers.get('Content-Length') || '0', 10)
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BODY_BYTES) {
    return jsonResponse({ error: 'Request body too large' }, 413)
  }

  const rawText = await request.text()
  if (new TextEncoder().encode(rawText).byteLength > MAX_JSON_BODY_BYTES) {
    return jsonResponse({ error: 'Request body too large' }, 413)
  }

  let body: {
    session_id?: unknown
    title?: unknown
    size_bytes?: unknown
  }
  try {
    const parsed = JSON.parse(rawText) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ error: 'Invalid JSON body' }, 400)
    }
    body = parsed as typeof body
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400)
  }

  if (
    typeof body.session_id !== 'string' ||
    body.session_id.length === 0 ||
    body.session_id.length > MAX_SESSION_ID_LENGTH
  ) {
    return jsonResponse({ error: 'session_id required' }, 400)
  }

  const title = typeof body.title === 'string' ? body.title.slice(0, MAX_TITLE_LENGTH) : null
  const declaredSize =
    typeof body.size_bytes === 'number' && Number.isFinite(body.size_bytes) && body.size_bytes >= 0
      ? Math.floor(body.size_bytes)
      : 0
  if (declaredSize > MAX_BLOB_BYTES) {
    return jsonResponse({ error: 'Blob too large (max 50MB)' }, 413)
  }

  const now = Math.floor(Date.now() / 1000)
  const quota = await env.DB.prepare(
    `SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS total_bytes
     FROM shares
     WHERE user_id = ? AND status IN ('pending', 'ready')
       AND (expires_at IS NULL OR expires_at > ?)`,
  )
    .bind(user.userId, now)
    .first<{ count: number; total_bytes: number }>()

  if ((quota?.count ?? 0) >= MAX_ACTIVE_SHARES_PER_USER) {
    return jsonResponse({ error: 'Share limit reached (max 50 active shares)' }, 429)
  }
  if ((quota?.total_bytes ?? 0) + declaredSize > MAX_TOTAL_BYTES_PER_USER) {
    return jsonResponse({ error: 'Storage quota exceeded (max 250MB)' }, 413)
  }

  const token = generateToken()
  const expiresAt = now + SHARE_TTL_SECS

  await env.DB.prepare(
    `INSERT INTO shares (token, user_id, session_id, title, size_bytes, status, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
  )
    .bind(token, user.userId, body.session_id, title, declaredSize, now, expiresAt)
    .run()

  ctx.waitUntil(
    trackEvent(
      env,
      'share_created',
      user.userId,
      {
        size_bytes: declaredSize,
      },
      request,
    ).catch(logTrackingError),
  )

  return jsonResponse({ token, expires_at: expiresAt })
}

async function handleUploadBlob(token: string, request: Request, env: Env): Promise<Response> {
  // Supabase JWT auth — ensures only the token creator can upload
  const user = await requireAuth(request, env.SUPABASE_URL)

  // Rate limit: shared budget with create (10/hour per user_id)
  const rl = await checkRateLimit(
    env.DB,
    `${user.userId}:create`,
    RATE_LIMITS.create.limit,
    RATE_LIMITS.create.windowSecs,
  )
  if (!rl.allowed) {
    return jsonResponse(
      {
        error: 'Rate limit exceeded',
        retry_after: rl.resetAt - Math.floor(Date.now() / 1000),
      },
      429,
      { 'Retry-After': String(rl.resetAt - Math.floor(Date.now() / 1000)) },
    )
  }

  const contentLength = Number.parseInt(request.headers.get('Content-Length') || '0')
  if (contentLength > MAX_BLOB_BYTES) {
    return jsonResponse({ error: 'Blob too large (max 50MB)' }, 413)
  }

  const row = await env.DB.prepare('SELECT status, user_id FROM shares WHERE token = ?')
    .bind(token)
    .first<{ status: string; user_id: string }>()

  if (!row) return jsonResponse({ error: 'Token not found' }, 404)
  if (row.status !== 'pending') return jsonResponse({ error: 'Share already uploaded' }, 409)

  // Verify the authenticated user owns this token
  if (row.user_id !== user.userId) return jsonResponse({ error: 'Forbidden' }, 403)

  const body = await request.arrayBuffer()
  if (body.byteLength > MAX_BLOB_BYTES) {
    return jsonResponse({ error: 'Blob too large (max 50MB)' }, 413)
  }

  // Enforce per-user byte quota against the actual uploaded blob size.
  const now = Math.floor(Date.now() / 1000)
  const quota = await env.DB.prepare(
    `SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes
     FROM shares
     WHERE user_id = ? AND status IN ('pending', 'ready') AND token <> ?
       AND (expires_at IS NULL OR expires_at > ?)`,
  )
    .bind(user.userId, token, now)
    .first<{ total_bytes: number }>()

  if ((quota?.total_bytes ?? 0) + body.byteLength > MAX_TOTAL_BYTES_PER_USER) {
    return jsonResponse({ error: 'Storage quota exceeded (max 250MB)' }, 413)
  }

  await env.SHARE_BUCKET.put(`shares/${token}`, body, {
    httpMetadata: { contentType: 'application/octet-stream' },
  })

  await env.DB.prepare("UPDATE shares SET status = 'ready', size_bytes = ? WHERE token = ?")
    .bind(body.byteLength, token)
    .run()

  return jsonResponse({ status: 'ready', size_bytes: body.byteLength })
}

async function handleGetShare(
  token: string,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  const rl = await checkRateLimit(
    env.DB,
    `${ip}:read`,
    RATE_LIMITS.read.limit,
    RATE_LIMITS.read.windowSecs,
  )
  if (!rl.allowed) {
    return jsonResponse({ error: 'Rate limit exceeded' }, 429)
  }

  const now = Math.floor(Date.now() / 1000)
  const row = await env.DB.prepare(
    `SELECT token, session_id, title, created_at, view_count
     FROM shares
     WHERE token = ? AND status = 'ready' AND (expires_at IS NULL OR expires_at > ?)`,
  )
    .bind(token, now)
    .first<{
      token: string
      session_id: string
      title: string
      created_at: number
      view_count: number
    }>()

  if (!row)
    return new Response('Not found', {
      status: 404,
      headers: getPublicCorsHeaders(),
    })

  const obj = await env.SHARE_BUCKET.get(`shares/${token}`)
  if (!obj)
    return new Response('Blob not found', {
      status: 404,
      headers: getPublicCorsHeaders(),
    })

  ctx.waitUntil(
    env.DB.prepare('UPDATE shares SET view_count = view_count + 1 WHERE token = ?')
      .bind(token)
      .run()
      .catch(logTrackingError),
  )

  ctx.waitUntil(
    sha256hex(token)
      .then((hash) =>
        trackEventAnon(env, 'share_viewed', { token_hash: hash.slice(0, 16) }, request),
      )
      .catch(logTrackingError),
  )

  return new Response(obj.body, {
    headers: {
      ...getPublicCorsHeaders(),
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'private, no-store',
    },
  })
}

async function handleDeleteShare(
  token: string,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const user = await requireAuth(request, env.SUPABASE_URL)

  const rl = await checkRateLimit(
    env.DB,
    `${user.userId}:delete`,
    RATE_LIMITS.delete.limit,
    RATE_LIMITS.delete.windowSecs,
  )
  if (!rl.allowed) return jsonResponse({ error: 'Rate limit exceeded' }, 429)

  const row = await env.DB.prepare(
    "SELECT user_id FROM shares WHERE token = ? AND status = 'ready'",
  )
    .bind(token)
    .first<{ user_id: string }>()

  if (!row) return jsonResponse({ error: 'Share not found' }, 404)
  if (row.user_id !== user.userId) return jsonResponse({ error: 'Forbidden' }, 403)

  await env.SHARE_BUCKET.delete(`shares/${token}`)
  await env.DB.prepare("UPDATE shares SET status = 'deleted' WHERE token = ?").bind(token).run()

  ctx.waitUntil(trackEvent(env, 'share_revoked', user.userId, {}, request).catch(logTrackingError))

  return jsonResponse({ status: 'deleted' })
}

async function handleDeleteShareBySession(
  sessionId: string,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const user = await requireAuth(request, env.SUPABASE_URL)

  const rl = await checkRateLimit(
    env.DB,
    `${user.userId}:delete`,
    RATE_LIMITS.delete.limit,
    RATE_LIMITS.delete.windowSecs,
  )
  if (!rl.allowed) return jsonResponse({ error: 'Rate limit exceeded' }, 429)

  const { results } = await env.DB.prepare(
    "SELECT token, user_id FROM shares WHERE session_id = ? AND user_id = ? AND status = 'ready'",
  )
    .bind(sessionId, user.userId)
    .all<{ token: string; user_id: string }>()

  if (!results || results.length === 0) return jsonResponse({ error: 'Share not found' }, 404)

  for (const row of results) {
    await env.SHARE_BUCKET.delete(`shares/${row.token}`)
  }
  await env.DB.prepare(
    "UPDATE shares SET status = 'deleted' WHERE session_id = ? AND user_id = ? AND status = 'ready'",
  )
    .bind(sessionId, user.userId)
    .run()

  ctx.waitUntil(
    trackEvent(env, 'share_revoked', user.userId, { count: results.length }, request).catch(
      logTrackingError,
    ),
  )
  return jsonResponse({ status: 'deleted', count: results.length })
}

async function handleListShares(request: Request, env: Env): Promise<Response> {
  const user = await requireAuth(request, env.SUPABASE_URL)

  const rl = await checkRateLimit(
    env.DB,
    `${user.userId}:list`,
    RATE_LIMITS.list.limit,
    RATE_LIMITS.list.windowSecs,
  )
  if (!rl.allowed) return jsonResponse({ error: 'Rate limit exceeded' }, 429)

  const { results } = await env.DB.prepare(
    `SELECT token, session_id, title, size_bytes, created_at, view_count
     FROM shares WHERE user_id = ? AND status = 'ready'
     ORDER BY created_at DESC LIMIT 100`,
  )
    .bind(user.userId)
    .all()

  return jsonResponse({ shares: results ?? [] })
}

// ---- Helpers ----

function logTrackingError(err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Unknown tracking error'
  console.warn(`Non-critical tracking/analytics error: ${msg}`)
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...SECURITY_HEADERS, ...extraHeaders },
  })
}

async function trackEvent(
  env: Env,
  event: string,
  _userId: string,
  props: Record<string, unknown>,
  request?: Request,
): Promise<void> {
  if (!env.POSTHOG_API_KEY) return
  await fetch('https://us.i.posthog.com/capture/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: env.POSTHOG_API_KEY,
      event,
      // Service counts only: never send an authenticated account ID.
      distinct_id: 'claude_view:share_service',
      properties: shareTelemetryProperties(props, request),
    }),
  })
}

async function trackEventAnon(
  env: Env,
  event: string,
  props: Record<string, unknown>,
  request?: Request,
): Promise<void> {
  if (!env.POSTHOG_API_KEY) return
  await fetch('https://us.i.posthog.com/capture/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: env.POSTHOG_API_KEY,
      event,
      distinct_id: 'claude_view:share_service',
      properties: shareTelemetryProperties(props, request),
    }),
  })
}

function shareTelemetryProperties(props: Record<string, unknown>, request?: Request) {
  return {
    ...extractShareEdgeContext(request),
    ...props,
    product: 'claude_view',
    schema_version: 2,
    source: 'worker',
    deployment: 'share_worker',
    environment: 'production',
    $lib: 'cloudflare-worker',
    $process_person_profile: false,
    $geoip_disable: true,
    $ip: null,
  }
}

async function sha256hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}
