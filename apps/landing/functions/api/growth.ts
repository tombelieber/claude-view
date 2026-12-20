import { authorizeGrowth } from '../_lib/growth-auth'

interface Env {
  GROWTH_SYNC_SECRET?: string
  SUPABASE_URL: string
  SUPABASE_SECRET_KEY: string
}
const headers = { 'Cache-Control': 'no-store' }
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.GROWTH_SYNC_SECRET || env.GROWTH_SYNC_SECRET.length < 32)
    return Response.json({ error: 'Unavailable' }, { status: 503, headers })
  if (!(await authorizeGrowth(request, env.GROWTH_SYNC_SECRET)))
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers })
  const now = new Date()
  const until = now.toISOString().slice(0, 10)
  const since =
    new URL(request.url).searchParams.get('since') ??
    new Date(now.getTime() - 90 * 86400000).toISOString().slice(0, 10)
  const parsed = Date.parse(`${since}T00:00:00Z`)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(since) ||
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== since ||
    since >= until ||
    now.getTime() - parsed > 1826 * 86400000
  ) {
    return Response.json({ error: 'Invalid date range' }, { status: 400, headers })
  }
  try {
    const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/growth_waitlist_stats`, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_since: since, p_until: until }),
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error(`aggregate_rpc_http_${response.status}`)
    return Response.json(await response.json(), { headers })
  } catch (error) {
    console.error(
      'growth_aggregate_unavailable',
      error instanceof Error ? error.message : 'unknown',
    )
    return Response.json({ error: 'Unavailable' }, { status: 503, headers })
  }
}
