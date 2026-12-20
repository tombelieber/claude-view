-- Additive conversion context for waitlist registrations (nullable, closed allowlists).
-- Legacy rows remain NULL (treated as general / unknown).
ALTER TABLE public.waitlist
  ADD COLUMN IF NOT EXISTS tier_interest text
    CHECK (tier_interest IN ('general', 'pro', 'team', 'mobile')),
  ADD COLUMN IF NOT EXISTS surface text
    CHECK (surface IN ('landing_hero', 'landing_pricing', 'pricing_page', 'share_viewer', 'docs_mobile', 'unknown'));

CREATE INDEX IF NOT EXISTS waitlist_tier_surface_idx
  ON public.waitlist (tier_interest, surface)
  WHERE tier_interest IS NOT NULL OR surface IS NOT NULL;
