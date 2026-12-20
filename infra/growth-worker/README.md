# Growth analytics

`claude-view-growth` runs daily at 00:15 UTC (08:15 Hong Kong). It reads current public GitHub star totals and the last 90 complete UTC days of waitlist counts through `https://claudeview.ai/api/growth`. The Pages function uses an aggregate-only RPC; the Worker never receives a Supabase key or individual registrations.

## Configuration and deployment

1. Apply `supabase/migrations/20261025185922_waitlist_attribution_growth.sql` to the linked production database, using the existing local migration/release process. It is additive. Existing NULL attribution remains unknown.
2. Set the same randomly generated, at least 32-character `GROWTH_SYNC_SECRET` on the Pages project and Worker. Set `POSTHOG_API_KEY` on the Worker to the shared **Product project (672353)** capture token. Events carry `product=claude_view` and a product-scoped aggregate identity. Never commit token values. Do not point new publishers at legacy project 205342.
3. Build and deploy `apps/landing` to the existing `claude-view-landing` Pages project, then deploy `infra/growth-worker/wrangler.toml`. Production branch is `main`; deploying a task branch without the explicit production branch only creates a preview.
4. POST to the Worker's `/run?since=2026-03-02` once with its Bearer capability for initial aggregate backfill. Normal `/run` and cron runs refresh the last 90 days. Manual calls are authenticated, not public actions.

Run checks from the repository root:

```sh
bun run --cwd apps/landing test
bunx --no-install tsc --noEmit -p apps/landing/functions/tsconfig.json
bunx --no-install tsc --noEmit -p infra/growth-worker/tsconfig.json
bun run --cwd apps/landing typecheck
bun run --cwd apps/landing build
bunx wrangler deploy --config infra/growth-worker/wrangler.toml --dry-run
```

## Meaning and verification

- `waitlist_daily_snapshot`: one versioned aggregate for each complete UTC day, with `registrations`, `cumulative_total`, and `source_*` counts. Source is a coarse, self-reported **submission-touch** category, not first-touch attribution. Browser and server both reduce it to a fixed allowlist. Missing attribution remains unknown, never Direct. Existing registrations are not overwritten on repeat submission.
- `growth_sync_completed`: current GitHub total, current retained waitlist total, covered date range, expected day count, and observation time. It is emitted only after all batches are accepted. Verify the expected unique days have actually arrived before using a run. Source availability is distinct from HTTP acceptance and PostHog ingestion.
- Queries select the newest completed snapshot **per reporting day** before aggregating. Repeated runs must not increase a day's signup count. Gate on the completion marker and matching expected unique-day count; incomplete runs are not observations of zero signups.
- Exact GitHub net changes are differences between successive daily **observations**. The first observation has no measured delta; a missing observation is a gap, not zero. Old starred-at reconstruction covers only currently retained stars and must remain clearly separate from measured net growth.
- DAU/WAU/MAU reuse `app_active` and count observed anonymous installation identities. They do not prove unique humans, account registrations, or externally classified users. Growth aggregate events use a separate fixed aggregate identity and never fire `app_active`.
- Today's incomplete signup day is excluded. Current total includes retained records up to the snapshot. Deletions affect retained-history snapshots; these are not an immutable audit ledger.

Qualification: compare the aggregate endpoint with a direct database count; verify missing/wrong credentials denied; run the deployed Worker; confirm every day's count and the completion marker in PostHog, rerun and ensure latest-version totals stay unchanged. Cron configuration plus a manual run proves wiring, not that the next scheduled invocation has happened. Inspect a subsequent cron-generated marker to prove scheduler execution.

Rollback: redeploy the prior Pages deployment and prior Worker version, or remove the new Worker's cron trigger. Leave additive columns in place to preserve captured attribution. Do not drop columns or delete waitlist records as an application rollback. Prior snapshot-only PostHog queries remain recoverable in insight history.

The publisher prefers GitHub REST. Cloudflare's shared egress can exhaust GitHub's anonymous quota; on 403/429 it reads the exact integer in the official public repository page's embedded metadata, verifying owner and repository. This is a validated, schema-dependent fallback, not a stable API contract: a page schema change fails closed. `github_source` records provenance. No GitHub credential is installed on the Worker.
