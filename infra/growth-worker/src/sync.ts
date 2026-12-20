import { CHANNELS } from '../../../apps/landing/functions/_lib/attribution'
import { readGitHubStars } from './github'
export interface Env {
  GROWTH_SYNC_SECRET: string
  POSTHOG_API_KEY: string
}
type ChannelCounts = Record<string, number>
interface DailyStats {
  day: string
  total: number
  cumulative_total: number
  channels: ChannelCounts
}
interface Stats {
  as_of: string
  since: string
  until: string
  total: number
  days: DailyStats[]
}
interface CaptureEvent {
  event: string
  distinct_id: string
  timestamp: string
  properties: Record<string, unknown>
}
const DAY = 86400000
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function validateStats(value: unknown, since: string, now: Date): Stats {
  const stats = value as Stats
  const until = now.toISOString().slice(0, 10)
  const start = Date.parse(`${since}T00:00:00Z`)
  const expected = (Date.parse(`${until}T00:00:00Z`) - start) / DAY
  if (
    !stats ||
    stats.since !== since ||
    stats.until !== until ||
    !isCount(stats.total) ||
    !Array.isArray(stats.days) ||
    expected < 1 ||
    expected > 1826 ||
    stats.days.length !== expected ||
    !Number.isFinite(Date.parse(stats.as_of)) ||
    Math.abs(now.getTime() - Date.parse(stats.as_of)) > 15 * 60000
  )
    throw new Error('invalid_aggregate_envelope')
  let previous: number | undefined
  stats.days.forEach((row, i) => {
    const day = new Date(start + i * DAY).toISOString().slice(0, 10)
    if (
      !row ||
      row.day !== day ||
      !isCount(row.total) ||
      !isCount(row.cumulative_total) ||
      row.cumulative_total > stats.total ||
      row.cumulative_total < row.total ||
      !row.channels ||
      typeof row.channels !== 'object' ||
      Array.isArray(row.channels)
    )
      throw new Error('invalid_aggregate_day')
    let sum = 0
    for (const [channel, count] of Object.entries(row.channels ?? {})) {
      if (!CHANNELS.some((known) => known === channel) || !isCount(count))
        throw new Error('invalid_aggregate_channel')
      sum += count
    }
    if (
      sum !== row.total ||
      (previous !== undefined && row.cumulative_total !== previous + row.total)
    )
      throw new Error('inconsistent_aggregate_counts')
    previous = row.cumulative_total
  })
  return stats
}
async function capture(env: Env, batch: CaptureEvent[]): Promise<void> {
  const response = await fetch('https://us.i.posthog.com/batch/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: env.POSTHOG_API_KEY, batch }),
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`capture_http_${response.status}`)
  const result = (await response.json()) as { status?: unknown } | null
  if (result?.status !== 1 && result?.status !== 'Ok') throw new Error('capture_not_accepted')
}
/** Each complete-day row is a versioned snapshot; sum only after latest-version selection. */
export async function synchronize(env: Env, requestedSince?: string, now = new Date()) {
  if (!env.GROWTH_SYNC_SECRET || env.GROWTH_SYNC_SECRET.length < 32 || !env.POSTHOG_API_KEY)
    throw new Error('missing_growth_configuration')
  const since = requestedSince ?? new Date(now.getTime() - 90 * DAY).toISOString().slice(0, 10)
  const parsed = Date.parse(`${since}T00:00:00Z`)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(since) ||
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== since ||
    parsed >= Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`) ||
    now.getTime() - parsed > 1826 * DAY
  )
    throw new Error('invalid_sync_date_range')
  const [dbResponse, github] = await Promise.all([
    fetch(`https://claudeview.ai/api/growth?since=${since}`, {
      headers: { Authorization: `Bearer ${env.GROWTH_SYNC_SECRET}` },
      signal: AbortSignal.timeout(20000),
      redirect: 'manual',
    }),
    readGitHubStars(),
  ])
  if (!dbResponse.ok) throw new Error(`aggregate_http_${dbResponse.status}`)
  const stats = validateStats(await dbResponse.json(), since, now)
  const snapshotId = crypto.randomUUID()
  const timestamp = now.toISOString()
  const properties = {
    product: 'claude_view',
    ingestion_path: 'growth_worker',
    snapshot_id: snapshotId,
    expected_days: stats.days.length,
    measurement_scope: 'aggregate_growth',
    environment: 'production',
    $process_person_profile: false,
    $geoip_disable: true,
    $ip: null,
  }
  const event = (name: string, extra: Record<string, unknown>): CaptureEvent => ({
    event: name,
    distinct_id: 'claude_view:claudeview-growth-aggregate',
    timestamp,
    properties: { ...properties, ...extra },
  })
  const days = stats.days.map((row) =>
    event('waitlist_daily_snapshot', {
      day: row.day,
      registrations: row.total,
      cumulative_total: row.cumulative_total,
      ...Object.fromEntries(
        CHANNELS.map((channel) => [`source_${channel}`, row.channels[channel] ?? 0]),
      ),
    }),
  )
  for (let i = 0; i < days.length; i += 100) await capture(env, days.slice(i, i + 100))
  // Never publish this marker if any source, validation or batch delivery failed.
  await capture(env, [
    event('growth_sync_completed', {
      github_stars: github.count,
      github_source: github.source,
      waitlist_total: stats.total,
      since,
      complete_until: stats.until,
      source_as_of: stats.as_of,
    }),
  ])
  return {
    snapshot_id: snapshotId,
    days: days.length,
    github_stars: github.count,
    waitlist_total: stats.total,
  }
}
