// Extract the caller's user_id from a verified Supabase JWT.
//
// Supabase Edge Functions automatically verify the JWT from the
// Authorization header IF verify_jwt = true in config.toml. We then read
// the claims via the JWT field in the incoming request. This helper wraps
// the pattern so every function uses it identically.
//
// The SupabaseClient is parameterized with Database so every .from() call
// across every edge function gets compile-time schema validation. A new
// column in public.devices → regenerate types → every consumer updates.

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

// Import the generated Database type from the shared workspace package.
// This is the single source of truth for schema shape across the whole
// monorepo — regenerate via `supabase gen types typescript ...` after
// any migration.
import type { Database } from '../../../packages/shared/src/types/supabase.generated.ts'

/** Type-alias so edge functions don't have to write `<Database>` everywhere. */
export type TypedSupabaseClient = SupabaseClient<Database>

export interface AuthenticatedCaller {
  user_id: string
  email: string | null
  jwt: string
}

/**
 * Verify the caller's Supabase JWT server-side via `auth.getUser(jwt)`.
 * Never relies on bare base64 payload decoding, so even if an Edge Function is
 * deployed with `--no-verify-jwt`, or the user was deleted/banned after token
 * issuance, unauthenticated or revoked tokens are rejected.
 */
export async function extractCaller(req: Request): Promise<AuthenticatedCaller | null> {
  const auth = req.headers.get('authorization')
  if (!auth || !auth.startsWith('Bearer ')) return null
  const jwt = auth.slice(7).trim()
  if (!jwt || jwt.split('.').length !== 3) return null
  try {
    const sb = serviceRoleClient()
    const { data, error } = await sb.auth.getUser(jwt)
    if (error || !data.user?.id) return null
    return {
      user_id: data.user.id,
      email: data.user.email ?? null,
      jwt,
    }
  } catch {
    return null
  }
}

/**
 * Build a schema-typed service-role Supabase client for a request. The
 * service-role key is available to Edge Functions via Deno.env. This client
 * bypasses RLS and must only be used inside the function — never returned
 * to callers, never used outside a request that has already called
 * extractCaller() to verify the JWT.
 */
export function serviceRoleClient(): TypedSupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) {
    throw new Error(
      'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing from Edge Function environment',
    )
  }
  return createClient<Database>(url, key, { auth: { persistSession: false } })
}
