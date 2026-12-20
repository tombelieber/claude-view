/**
 * Centralized constants for the landing site.
 *
 * Single source of truth for values that appear in multiple places.
 * Import from here instead of hardcoding — keeps everything in sync.
 */

// ---------------------------------------------------------------------------
// Site metadata
// ---------------------------------------------------------------------------

export const SITE_URL = 'https://claudeview.ai'
export const GITHUB_REPO = 'tombelieber/claude-view'
export const GITHUB_URL = `https://github.com/${GITHUB_REPO}`

/** Must match the version in root package.json and Cargo.toml workspace. */
export const VERSION = '0.46.5'

/** Set to null to disable Twitter card meta tag. Update when handle is verified. */
export const TWITTER_HANDLE: string | null = null

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

export interface PricingTier {
  name: string
  badge?: string
  price: string
  period: string
  description: string
  features: string[]
  cta: string
  ctaHref: string
  highlight?: boolean
}

export const PRICING = {
  openSource: {
    name: 'Open Source',
    badge: 'MIT License',
    price: '$0',
    period: 'forever',
    description:
      '100% local and open source. Every feature ships free — no account, no API key, no paywalls.',
    features: [
      'Live Mission Control & unlimited local sessions',
      'Real-time token, cache-hit & USD cost tracking',
      'Full-text Rust grep search across all sessions',
      'AI Fluency Score, Kanban swimlanes & sub-agent trees',
      'Claude Code plugin (8 MCP tools, 3 skills, auto-start)',
      'End-to-end encrypted session sharing',
      'Native macOS & Linux binaries (shell or npx)',
    ],
    cta: 'Get Started Free',
    ctaHref: '/docs/',
    highlight: true,
  },
  community: {
    name: 'Teams & Custom',
    price: 'GitHub',
    period: '',
    description:
      'Deploy freely inside your team under MIT, or reach out on GitHub for feedback and requests.',
    features: [
      'MIT license — free for individual and commercial use',
      'Zero cloud dependency — all session data stays local',
      'Public issue tracker & release changelog on GitHub',
      'Feature requests & PR contributions welcome',
    ],
    cta: 'Open GitHub Issues',
    ctaHref: `${GITHUB_URL}/issues`,
  },
} as const satisfies Record<string, PricingTier>

export const PRICING_TIERS: PricingTier[] = [PRICING.openSource, PRICING.community]

// ---------------------------------------------------------------------------
// Platform support
// ---------------------------------------------------------------------------

export const PLATFORM = {
  current: 'macOS & Linux',
  nodeMin: '18',
  linuxVersion: 'v0.46+',
  windowsVersion: 'planned',
  macosMin: '12 (Monterey)',
} as const

// ---------------------------------------------------------------------------
// Plugin — Claude Code plugin (@claude-view/plugin)
// ---------------------------------------------------------------------------

export const PLUGIN_PACKAGE = '@claude-view/plugin'

export const MCP_TOOLS = [
  {
    name: 'list_sessions',
    description: 'Browse sessions with filters (project, model, date, status)',
  },
  { name: 'get_session', description: 'Session detail with messages, tool calls, and metrics' },
  { name: 'search_sessions', description: 'Grep search across all conversations' },
  { name: 'get_stats', description: 'Dashboard overview — total sessions, costs, trends' },
  { name: 'get_fluency_score', description: 'AI Fluency Score (0-100) with breakdown' },
  { name: 'get_token_stats', description: 'Token usage with cache hit ratio' },
  { name: 'list_live_sessions', description: 'Currently running agents (real-time)' },
  { name: 'get_live_summary', description: 'Aggregate cost and status for today' },
] as const

export const MCP_TOOL_COUNT = MCP_TOOLS.length

export const PLUGIN_SKILLS = [
  { name: '/session-recap', description: 'Summarize a specific session' },
  { name: '/daily-cost', description: "Today's spending and activity report" },
  { name: '/standup', description: 'Multi-session work log for standups' },
] as const

export const PLUGIN_SKILL_COUNT = PLUGIN_SKILLS.length

// ---------------------------------------------------------------------------
// Deep links
// ---------------------------------------------------------------------------

export const DEEP_LINK_SCHEME = 'claude-view'

// ---------------------------------------------------------------------------
// Default port
// ---------------------------------------------------------------------------

export const DEFAULT_PORT = 47892

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

/**
 * Build-time environment flag. Set PUBLIC_ENV=preview to disable SEO
 * (noindex, no structured data, no sitemap references).
 * Defaults to 'production'.
 */
export const IS_PREVIEW = import.meta.env.PUBLIC_ENV === 'preview'

// ---------------------------------------------------------------------------
// Waitlist
// ---------------------------------------------------------------------------

export const WAITLIST_API = '/api/waitlist'

/**
 * Cloudflare Turnstile site key (public, safe to embed in client code).
 * Set PUBLIC_TURNSTILE_SITE_KEY in your Astro environment to use a real key.
 * Falls back to Cloudflare's always-passes test key for local development.
 */
// A production build must never silently ship Cloudflare's development test key.
if (
  import.meta.env.PROD &&
  (!import.meta.env.PUBLIC_TURNSTILE_SITE_KEY ||
    import.meta.env.PUBLIC_TURNSTILE_SITE_KEY.startsWith('1x000000'))
) {
  throw new Error('Production landing build requires PUBLIC_TURNSTILE_SITE_KEY')
}
export const TURNSTILE_SITE_KEY =
  import.meta.env.PUBLIC_TURNSTILE_SITE_KEY ?? '1x00000000000000000000AA'
