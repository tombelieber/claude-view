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
export const TOM_SITE_URL = 'https://tomtang3.ai'
export const FERRET_URL = 'https://github.com/tombelieber/ferret'
export const TOMSTACK_URL = 'https://github.com/tombelieber/tomstack'

/** Must match the version in root package.json and Cargo.toml workspace. */
export const VERSION = '0.46.5'

/** Set to null to disable Twitter card meta tag. Update when handle is verified. */
export const TWITTER_HANDLE: string | null = null

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

export interface PricingTier {
  id: 'oss' | 'pro' | 'team'
  name: string
  badge?: string
  price: string
  period: string
  description: string
  features: string[]
  cta: string
  ctaHref: string
  tierInterest?: 'pro' | 'team'
  highlight?: boolean
}

export const PRICING = {
  openSource: {
    id: 'oss',
    name: 'Open Source',
    badge: 'MIT · Free Forever',
    price: '$0',
    period: 'forever',
    description:
      '100% local and open source. Every local monitoring, search, and analytics feature stays free with zero accounts or paywalls.',
    features: [
      'Live Mission Control & unlimited local sessions',
      'Real-time token, cache-hit & USD cost tracking',
      'Full-text Rust grep search across all sessions',
      'AI Fluency Score, Kanban swimlanes & sub-agent trees',
      'Claude Code plugin (8 MCP tools, 3 skills, auto-start)',
      'End-to-end encrypted single-link session sharing',
      'Self-hostable relay & native macOS / Linux binaries',
    ],
    cta: 'Get Started Free',
    ctaHref: '/docs/',
    highlight: true,
  },
  pro: {
    id: 'pro',
    name: 'Pro Cloud',
    badge: 'Early Access',
    price: 'Waitlist',
    period: 'individual add-on',
    description:
      'Zero-setup hosted infrastructure for solo builders running Claude Code across desktop and mobile.',
    features: [
      'Everything in Open Source (always MIT & local-first)',
      'Zero-setup hosted E2E mobile relay & push alerts',
      'Persistent encrypted share links with custom expiry',
      'Cross-machine encrypted metadata & settings sync',
      'View & revocation controls for shared sessions',
      'Priority access to parallel workflow runner',
    ],
    cta: 'Join Pro Waitlist',
    ctaHref: '#waitlist',
    tierInterest: 'pro',
  },
  team: {
    id: 'team',
    name: 'Team Cloud',
    badge: 'Org Cloud · Preview',
    price: 'Waitlist',
    period: 'per seat',
    description:
      'Shared visibility and governance for engineering teams standardizing on AI coding agents.',
    features: [
      'Everything in Pro Cloud for every team member',
      'Shared org session library on share.claudeview.ai',
      'Team-wide cost, cache-hit & AI Fluency dashboards',
      'Per-project spend budgets & webhook alerts',
      'Shared workflow templates, RBAC & retention policies',
      'SSO / SAML & compliance CSV/JSON audit exports',
    ],
    cta: 'Join Team Waitlist',
    ctaHref: '#waitlist',
    tierInterest: 'team',
  },
} as const satisfies Record<string, PricingTier>

export const PRICING_TIERS: PricingTier[] = [PRICING.openSource]

export interface CloudComparisonRow {
  capability: string
  oss: string
  pro: string
  team: string
}

export const LOCAL_VS_CLOUD_ROWS: CloudComparisonRow[] = [
  {
    capability: 'Local Mission Control, search, cost & fluency',
    oss: 'Unlimited (MIT)',
    pro: 'Included',
    team: 'Included',
  },
  {
    capability: 'E2E encrypted share.claudeview.ai links',
    oss: 'Single links (up to 90d)',
    pro: 'Unlimited persistent + custom TTL',
    team: 'Org share library + member access',
  },
  {
    capability: 'Mobile E2E relay & push notifications',
    oss: 'LAN / self-host',
    pro: 'Hosted zero-setup relay',
    team: 'Hosted relay + fleet revocation',
  },
  {
    capability: 'Cross-machine & team dashboards',
    oss: 'Local SQLite only',
    pro: 'Encrypted personal sync',
    team: 'Org spend, cache & fluency rollups',
  },
  {
    capability: 'Budgets, policies & compliance export',
    oss: '—',
    pro: 'Personal spend alerts',
    team: 'Team budgets, RBAC, SSO & exports',
  },
]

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

/**
 * Optional PostHog project token for cookieless, zero-PII conversion events.
 * Empty string disables client conversion telemetry completely.
 */
export const PUBLIC_POSTHOG_KEY = import.meta.env.PUBLIC_POSTHOG_KEY ?? ''
