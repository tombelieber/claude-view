/** Submission-touch attribution. Never persist raw URLs, arbitrary hosts or UTM text. */
export const CHANNELS = [
  'github',
  'google',
  'bing',
  'duckduckgo',
  'reddit',
  'hacker_news',
  'x',
  'linkedin',
  'facebook',
  'youtube',
  'other',
  'unknown',
] as const
export type Channel = (typeof CHANNELS)[number]
const ALIASES: Record<string, Channel> = {
  github: 'github',
  google: 'google',
  bing: 'bing',
  duckduckgo: 'duckduckgo',
  reddit: 'reddit',
  hn: 'hacker_news',
  hackernews: 'hacker_news',
  hacker_news: 'hacker_news',
  twitter: 'x',
  x: 'x',
  linkedin: 'linkedin',
  facebook: 'facebook',
  youtube: 'youtube',
}
const DOMAINS: [string, Channel][] = [
  ['github.com', 'github'],
  ['google.com', 'google'],
  ['google.com.hk', 'google'],
  ['google.co.uk', 'google'],
  ['bing.com', 'bing'],
  ['duckduckgo.com', 'duckduckgo'],
  ['reddit.com', 'reddit'],
  ['news.ycombinator.com', 'hacker_news'],
  ['twitter.com', 'x'],
  ['x.com', 'x'],
  ['t.co', 'x'],
  ['linkedin.com', 'linkedin'],
  ['lnkd.in', 'linkedin'],
  ['facebook.com', 'facebook'],
  ['youtube.com', 'youtube'],
]
export function classifyAttribution(input: { utm_source?: unknown; referrer?: unknown }) {
  let referrer_domain: string | null = null
  let referrerSource: Channel = 'unknown'
  if (typeof input.referrer === 'string' && input.referrer.length <= 2048) {
    try {
      const url = new URL(input.referrer)
      const host = url.hostname.toLowerCase()
      if (
        ['https:', 'http:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        host !== 'localhost' &&
        !host.endsWith('.localhost') &&
        host !== 'claudeview.ai' &&
        !host.endsWith('.claudeview.ai') &&
        !/^[\d.:]+$/.test(host)
      ) {
        const match = DOMAINS.find(([domain]) => host === domain || host.endsWith(`.${domain}`))
        referrer_domain = match?.[0] ?? 'other'
        referrerSource = match?.[1] ?? 'other'
      }
    } catch {
      /* Invalid or unavailable referrer remains unknown. */
    }
  }
  const utm = typeof input.utm_source === 'string' ? input.utm_source.trim().toLowerCase() : ''
  if (utm && utm.length <= 128) {
    return {
      attribution_source: Object.hasOwn(ALIASES, utm) ? ALIASES[utm] : 'other',
      attribution_method: 'utm',
      referrer_domain,
    }
  }
  return {
    attribution_source: referrerSource,
    attribution_method: referrerSource === 'unknown' ? 'unknown' : 'referrer',
    referrer_domain,
  }
}

/** Validate the browser's reduced, self-reported attribution again at the API boundary. */
export function validateAttribution(value: unknown) {
  const empty = {
    attribution_source: 'unknown' as Channel,
    attribution_method: 'unknown',
    referrer_domain: null as string | null,
  }
  if (!value || typeof value !== 'object') return empty
  const input = value as Record<string, unknown>
  const source = input.attribution_source
  const method = input.attribution_method
  if (
    typeof source !== 'string' ||
    !CHANNELS.some((channel) => channel === source) ||
    typeof method !== 'string' ||
    !['utm', 'referrer', 'unknown'].includes(method)
  )
    return empty
  if ((source === 'unknown') !== (method === 'unknown')) return empty
  const domain = input.referrer_domain
  const safeDomain =
    domain === 'other' || DOMAINS.some(([known]) => known === domain) ? String(domain) : null
  return {
    attribution_source: source as Channel,
    attribution_method: method,
    referrer_domain: safeDomain,
  }
}
