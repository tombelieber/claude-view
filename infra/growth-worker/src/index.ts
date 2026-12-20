import { authorizeGrowth } from '../../../apps/landing/functions/_lib/growth-auth'
import { type Env, synchronize } from './sync'
export default {
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    try {
      const result = await synchronize(env)
      console.info(JSON.stringify({ event: 'growth_sync_completed', ...result }))
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'growth_sync_failed',
          error: error instanceof Error ? error.message : 'unknown',
        }),
      )
      throw error
    }
  },
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = { 'Cache-Control': 'no-store' }
    if (!(await authorizeGrowth(request, env.GROWTH_SYNC_SECRET)))
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers })
    if (new URL(request.url).pathname !== '/run')
      return new Response('Not found', { status: 404, headers })
    if (request.method !== 'POST')
      return new Response('Method not allowed', { status: 405, headers })
    try {
      const result = await synchronize(
        env,
        new URL(request.url).searchParams.get('since') ?? undefined,
      )
      return Response.json(result, { headers })
    } catch (error) {
      console.error('growth_sync_failed', error instanceof Error ? error.message : 'unknown')
      return Response.json({ error: 'Synchronization unavailable' }, { status: 503, headers })
    }
  },
}
