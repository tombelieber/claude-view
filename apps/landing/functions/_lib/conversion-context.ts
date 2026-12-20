/**
 * Closed-enum conversion context for waitlist registrations and conversion telemetry.
 * Never persists arbitrary query strings, free-form text, or PII.
 */

export const TIER_INTERESTS = ['general', 'pro', 'team', 'mobile'] as const
export type TierInterest = (typeof TIER_INTERESTS)[number]

export const CONVERSION_SURFACES = [
  'landing_hero',
  'landing_pricing',
  'pricing_page',
  'share_viewer',
  'docs_mobile',
  'unknown',
] as const
export type ConversionSurface = (typeof CONVERSION_SURFACES)[number]

export interface ConversionContext {
  tier_interest: TierInterest
  surface: ConversionSurface
}

export function isTierInterest(value: unknown): value is TierInterest {
  return typeof value === 'string' && TIER_INTERESTS.some((tier) => tier === value)
}

export function isConversionSurface(value: unknown): value is ConversionSurface {
  return typeof value === 'string' && CONVERSION_SURFACES.some((surface) => surface === value)
}

/** Validate optional client-supplied conversion context at the API boundary. */
export function validateConversionContext(input: {
  tier_interest?: unknown
  surface?: unknown
}): ConversionContext {
  const rawTier =
    typeof input.tier_interest === 'string' ? input.tier_interest.trim().toLowerCase() : ''
  const rawSurface = typeof input.surface === 'string' ? input.surface.trim().toLowerCase() : ''

  return {
    tier_interest: isTierInterest(rawTier) ? rawTier : 'general',
    surface: isConversionSurface(rawSurface) ? rawSurface : 'unknown',
  }
}

/** Safely parse ?from=...&tier=... query params on landing pages. */
export function parseConversionQueryParams(search: string): {
  tier_interest?: TierInterest
  surface?: ConversionSurface
} {
  const params = new URLSearchParams(search)
  const rawTier = params.get('tier')?.trim().toLowerCase()
  const rawFrom = params.get('from')?.trim().toLowerCase()

  return {
    ...(isTierInterest(rawTier) ? { tier_interest: rawTier } : {}),
    ...(isConversionSurface(rawFrom) ? { surface: rawFrom } : {}),
  }
}
