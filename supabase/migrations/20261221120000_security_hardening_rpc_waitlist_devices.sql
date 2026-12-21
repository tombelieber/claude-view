-- =========================================================================
-- Security hardening: RPC privileges, device revocation/cap integrity,
-- waitlist Turnstile bypass removal, and devices column-level UPDATE grant.
-- =========================================================================

BEGIN;

-- 1. Block direct anonymous PostgREST inserts into public.waitlist.
--    All signups must flow through /api/waitlist (Turnstile + validation)
--    using service_role.
DROP POLICY IF EXISTS "anon_insert_only" ON public.waitlist;

-- 2. Restrict authenticated updates on public.devices to display_name only.
--    Prevents clients from self-clearing revoked_at/revoked_reason or rotating
--    cryptographic public keys directly via PostgREST.
REVOKE UPDATE ON public.devices FROM anon, authenticated;
GRANT UPDATE (display_name) ON public.devices TO authenticated;

-- 3. Harden public.register_device_self:
--    - Serialize per-user registrations with a transaction-scoped advisory lock
--      so concurrent calls cannot race past the 10-device active cap.
--    - Refuse to silently un-revoke a revoked device row.
--    - Enforce the 10-device active cap on all new active registrations.
--    - Never clear revoked_at / revoked_reason on conflict.
CREATE OR REPLACE FUNCTION public.register_device_self(
  p_device_id TEXT,
  p_user_id UUID,
  p_ed25519_pubkey TEXT,  -- base64, 32 raw bytes after decode
  p_x25519_pubkey TEXT,   -- base64, 32 raw bytes after decode
  p_platform TEXT,
  p_display_name TEXT,
  p_app_version TEXT DEFAULT NULL,
  p_os_version TEXT DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing_user_id    UUID;
  v_existing_revoked_at TIMESTAMPTZ;
  v_active_count        BIGINT;
BEGIN
  -- Serialize concurrent device registrations for the same user.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  -- Step 1: check whether device_id already exists.
  SELECT user_id, revoked_at
    INTO v_existing_user_id, v_existing_revoked_at
    FROM public.devices
    WHERE device_id = p_device_id
    FOR UPDATE;

  IF v_existing_user_id IS NOT NULL AND v_existing_user_id <> p_user_id THEN
    -- Leak-free: never reveal that the ID exists under another account.
    RAISE EXCEPTION 'INVALID_DEVICE_ID' USING ERRCODE = '23514';
  END IF;

  -- Step 2: revoked devices may never silently self-unrevoke.
  IF v_existing_user_id IS NOT NULL AND v_existing_revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'DEVICE_REVOKED' USING ERRCODE = 'P0001';
  END IF;

  -- Step 3: enforce 10-device active cap on every new active registration.
  IF v_existing_user_id IS NULL THEN
    SELECT COUNT(*) INTO v_active_count
      FROM public.devices
      WHERE user_id = p_user_id
        AND revoked_at IS NULL;
    IF v_active_count >= 10 THEN
      RAISE EXCEPTION 'DEVICE_LIMIT_REACHED' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Step 4: insert new device or refresh an active owned device without
  --         touching revoked_at / revoked_reason.
  INSERT INTO public.devices (
    device_id,
    user_id,
    ed25519_pubkey,
    x25519_pubkey,
    platform,
    display_name,
    app_version,
    os_version,
    last_seen_at
  ) VALUES (
    p_device_id,
    p_user_id,
    decode(p_ed25519_pubkey, 'base64'),
    decode(p_x25519_pubkey, 'base64'),
    p_platform,
    p_display_name,
    p_app_version,
    p_os_version,
    now()
  )
  ON CONFLICT (device_id) DO UPDATE SET
    ed25519_pubkey  = EXCLUDED.ed25519_pubkey,
    x25519_pubkey   = EXCLUDED.x25519_pubkey,
    display_name    = EXCLUDED.display_name,
    app_version     = COALESCE(EXCLUDED.app_version, public.devices.app_version),
    os_version      = COALESCE(EXCLUDED.os_version,  public.devices.os_version),
    last_seen_at    = EXCLUDED.last_seen_at
  WHERE public.devices.user_id = EXCLUDED.user_id
    AND public.devices.revoked_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DEVICE_REVOKED' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

-- 4. Lock down EXECUTE: only service_role (Edge Functions) may invoke.
--    Note: PostgreSQL grants EXECUTE to PUBLIC by default, and Supabase may
--    also carry explicit role grants on anon/authenticated.
REVOKE ALL ON FUNCTION public.register_device_self(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_device_self(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) TO service_role;

COMMIT;
