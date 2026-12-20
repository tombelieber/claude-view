import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet } from '../functions/api/growth'

afterEach(() => vi.unstubAllGlobals())
const env = {
  GROWTH_SYNC_SECRET: 'a'.repeat(48),
  SUPABASE_URL: 'https://db.test',
  SUPABASE_SECRET_KEY: 'db-secret',
}
function context(token?: string, query = '') {
  return {
    env,
    request: new Request(`https://claudeview.ai/api/growth${query}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }),
  } as never
}
describe('aggregate growth boundary', () => {
  it('denies unauthenticated and wrong credentials without touching the database', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    for (const token of [undefined, 'wrong'])
      expect(((await onRequestGet(context(token))) as Response).status).toBe(401)
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('fails closed when the secret is not configured', async () => {
    const ctx = {
      env: { ...env, GROWTH_SYNC_SECRET: '' },
      request: new Request('https://claudeview.ai/api/growth'),
    }
    expect(((await onRequestGet(ctx as never)) as Response).status).toBe(503)
  })
  it('uses a single aggregate RPC, never queries individual emails', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url)
      return Response.json({ total: 218, as_of: '2026-10-25T00:00:00Z', days: [] })
    })
    const response = (await onRequestGet(
      context(env.GROWTH_SYNC_SECRET, '?since=2026-03-01'),
    )) as Response
    expect(response.status).toBe(200)
    expect(calls).toEqual(['https://db.test/rest/v1/rpc/growth_waitlist_stats'])
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })
  it('rejects invalid calendar dates and returns unavailable on database failure', async () => {
    expect(
      ((await onRequestGet(context(env.GROWTH_SYNC_SECRET, '?since=2026-02-30'))) as Response)
        .status,
    ).toBe(400)
    vi.stubGlobal('fetch', async () => new Response('private database error', { status: 500 }))
    const response = (await onRequestGet(context(env.GROWTH_SYNC_SECRET))) as Response
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('private database error')
  })
})
