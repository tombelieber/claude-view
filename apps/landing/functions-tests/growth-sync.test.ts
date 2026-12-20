import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../../../infra/growth-worker/src/index'
import { synchronize } from '../../../infra/growth-worker/src/sync'

afterEach(() => vi.unstubAllGlobals())
const env = { GROWTH_SYNC_SECRET: 'a'.repeat(48), POSTHOG_API_KEY: 'test-key' }
const stats = {
  as_of: '2026-10-25T01:00:00Z',
  since: '2026-10-23',
  until: '2026-10-25',
  total: 7,
  days: [
    { day: '2026-10-23', total: 1, cumulative_total: 5, channels: { unknown: 1 } },
    { day: '2026-10-24', total: 2, cumulative_total: 7, channels: { github: 1, unknown: 1 } },
  ],
}
function installFetch(value: unknown = stats, failBatch = false, captureStatus: unknown = 'Ok') {
  const batches: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    // Workers rejects redirect:error at runtime, unlike the Node fetch used by Vitest.
    if (init?.redirect === 'error') throw new TypeError('Unsupported Workers redirect mode')
    if (url.startsWith('https://claudeview.ai/api/growth')) return Response.json(value)
    if (url.startsWith('https://api.github.com/repos/'))
      return Response.json({ full_name: 'tombelieber/claude-view', stargazers_count: 121 })
    batches.push(JSON.parse(String(init?.body)))
    return Response.json({ status: captureStatus }, { status: failBatch ? 503 : 200 })
  })
  return batches
}
describe('daily growth synchronization', () => {
  it('publishes complete daily rows before the completion marker, without personal data', async () => {
    const batches = installFetch()
    await synchronize(env, '2026-10-23', new Date('2026-10-25T01:00:00Z'))
    const serialized = JSON.stringify(batches)
    expect(serialized).not.toContain('email')
    expect(batches).toHaveLength(2)
    const daily = batches[0].batch as { event: string; properties: Record<string, unknown> }[]
    expect(daily).toHaveLength(2)
    expect(daily[1].properties).toMatchObject({
      product: 'claude_view',
      ingestion_path: 'growth_worker',
      day: '2026-10-24',
      registrations: 2,
      source_github: 1,
      source_unknown: 1,
      cumulative_total: 7,
      expected_days: 2,
      $process_person_profile: false,
    })
    const marker = (batches[1].batch as { event: string; properties: Record<string, unknown> }[])[0]
    expect(marker.event).toBe('growth_sync_completed')
    expect(marker.properties).toMatchObject({
      product: 'claude_view',
      github_stars: 121,
      waitlist_total: 7,
      expected_days: 2,
    })
    expect((daily[0] as unknown as { distinct_id: string }).distinct_id).toBe(
      'claude_view:claudeview-growth-aggregate',
    )
  })
  it('never publishes a success marker after failed delivery', async () => {
    const batches = installFetch(stats, true)
    await expect(synchronize(env, '2026-10-23', new Date('2026-10-25T01:00:00Z'))).rejects.toThrow()
    expect(JSON.stringify(batches)).not.toContain('growth_sync_completed')
  })
  it.each([
    { ...stats, days: [stats.days[0]] },
    { ...stats, days: [{ ...stats.days[0], total: 2 }, stats.days[1]] },
    {
      ...stats,
      days: [stats.days[0], { ...stats.days[1], channels: { unexpected_private_source: 2 } }],
    },
    { ...stats, days: [stats.days[0], { ...stats.days[1], cumulative_total: -1 }] },
  ])('rejects incomplete or inconsistent aggregates before capturing anything', async (value) => {
    const batches = installFetch(value)
    await expect(synchronize(env, '2026-10-23', new Date('2026-10-25T01:00:00Z'))).rejects.toThrow()
    expect(batches).toHaveLength(0)
  })
  it('denies public manual synchronization and requires POST', async () => {
    const response = await worker.fetch(
      new Request('https://growth.test/run', { method: 'POST' }),
      env,
    )
    expect(response.status).toBe(401)
    const get = await worker.fetch(
      new Request('https://growth.test/run', {
        headers: { Authorization: `Bearer ${env.GROWTH_SYNC_SECRET}` },
      }),
      env,
    )
    expect(get.status).toBe(405)
  })
})

it('does not treat an HTTP 200 rejection as accepted ingestion', async () => {
  const batches = installFetch(stats, false, 'Rejected')
  await expect(synchronize(env, '2026-10-23', new Date('2026-10-25T01:00:00Z'))).rejects.toThrow(
    'capture_not_accepted',
  )
  expect(JSON.stringify(batches)).not.toContain('growth_sync_completed')
})

it('logs structured error JSON and rethrows in scheduled() when /api/growth returns 404', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('https://claudeview.ai/api/growth')) {
      return new Response('<html>404</html>', { status: 404 })
    }
    return Response.json({ full_name: 'tombelieber/claude-view', stargazers_count: 128 })
  })
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  await expect(worker.scheduled({} as ScheduledController, env)).rejects.toThrow(
    'aggregate_http_404',
  )
  expect(errSpy).toHaveBeenCalledWith(
    JSON.stringify({ event: 'growth_sync_failed', error: 'aggregate_http_404' }),
  )
  errSpy.mockRestore()
})
