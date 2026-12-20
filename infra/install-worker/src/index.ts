/**
 * Install script proxy with download tracking.
 *
 * CF Workers dashboard automatically tracks request count, bandwidth,
 * geographic distribution, and status codes — zero extra code needed.
 *
 * Routes:
 *   GET /install.sh      → proxy install script from GitHub (cached 5 min at edge)
 *   GET /ping?source=X   → install source beacon (plugin, npx, install_sh)
 *   GET /                 → redirect to repo
 */

interface Env {
  GITHUB_RAW_BASE: string
}

const CACHE_TTL_SECONDS = 300 // 5 minutes — fresh enough for updates, light on GitHub

const VALID_SOURCES = new Set(['plugin', 'npx', 'install_sh'])

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: 'GET, HEAD' },
      })
    }

    const url = new URL(request.url)

    if (url.pathname === '/' || url.pathname === '') {
      return Response.redirect('https://github.com/tombelieber/claude-view', 302)
    }

    if (url.pathname === '/install.sh') {
      return handleInstallScript(request, env, ctx)
    }

    if (url.pathname === '/ping') {
      return handlePing(url, request.method)
    }

    return new Response(request.method === 'HEAD' ? null : 'Not Found', { status: 404 })
  },
} satisfies ExportedHandler<Env>

/**
 * Lightweight beacon — the server pings this on first startup so all install
 * sources (plugin, npx, install.sh) appear in one CF Workers dashboard.
 *
 * CF analytics auto-tracks: request count, geo, status code per unique URL.
 * The `source` query param appears in the pathname+query breakdown.
 */
function handlePing(url: URL, method: string): Response {
  const source = url.searchParams.get('source') ?? 'unknown'
  const version = url.searchParams.get('v') ?? 'unknown'
  const body = method === 'HEAD' ? null : 'ok'

  if (!VALID_SOURCES.has(source)) {
    return new Response(body, { status: 200 })
  }

  // 1x1 transparent pixel response — minimal bandwidth.
  // The real value is the CF analytics entry, not the response body.
  return new Response(body, {
    status: 200,
    headers: {
      'Cache-Control': 'no-store',
      'X-Install-Source': source,
      'X-Version': version,
    },
  })
}

async function handleInstallScript(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const isHead = request.method === 'HEAD'
  // Always normalize the Cache API key to GET; CF caches.default.put rejects HEAD/non-GET requests.
  const cache = typeof caches !== 'undefined' ? caches.default : undefined
  const cacheKey = new Request(request.url, { method: 'GET' })

  if (cache) {
    try {
      const cached = await cache.match(cacheKey)
      if (cached) {
        return isHead
          ? new Response(null, { status: cached.status, headers: cached.headers })
          : cached
      }
    } catch (error) {
      console.error(
        'install_cache_match_failed',
        error instanceof Error ? error.message : 'unknown',
      )
    }
  }

  // Fetch from GitHub
  const githubUrl = `${env.GITHUB_RAW_BASE}/install.sh`
  let upstream: Response
  try {
    upstream = await fetch(githubUrl, {
      headers: { 'User-Agent': 'claude-view-install-worker' },
      signal: AbortSignal.timeout(15000),
    })
  } catch (error) {
    console.error(
      'install_upstream_fetch_failed',
      error instanceof Error ? error.message : 'unknown',
    )
    return new Response(isHead ? null : 'Failed to fetch install script', {
      status: 502,
    })
  }

  if (!upstream.ok) {
    return new Response(isHead ? null : 'Failed to fetch install script', {
      status: 502,
    })
  }

  const script = await upstream.text()
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
    'X-Content-Type-Options': 'nosniff',
  }
  const response = new Response(script, { headers })

  // Store GET response in edge cache safely inside waitUntil so cache errors never crash requests.
  if (cache && request.cf) {
    ctx.waitUntil(
      cache.put(cacheKey, response.clone()).catch((error) => {
        console.error(
          'install_cache_put_failed',
          error instanceof Error ? error.message : 'unknown',
        )
      }),
    )
  }

  return isHead ? new Response(null, { status: 200, headers }) : response
}
