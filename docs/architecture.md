# Architecture

Claude View reads local agent session data and serves it through a Rust backend.
The web and mobile clients display sessions. The Node sidecar owns interactive
Claude Agent SDK sessions and delivers their events over WebSocket.

## TypeScript workspaces

| Workspace | Responsibility |
| --- | --- |
| [Web](../apps/web) | React dashboard, session views, active chat, Storybook and Playwright |
| [Mobile](../apps/mobile) | Expo client |
| [Share](../apps/share) | Read-only shared session viewer |
| [Landing](../apps/landing) | Astro site, docs and changelog |
| [Design tokens](../packages/design-tokens) | Base design values and styles |
| [Shared](../packages/shared) | UI, rendering models and transport contracts |
| [Plugin](../packages/plugin) | Claude Code integration and MCP tools generated from OpenAPI |
| [Sidecar](../sidecar) | SDK session lifecycle, streaming and interactive requests |

The edge workers in [infra](../infra) have independent installs. The root
lockfile covers the Bun workspaces, including the sidecar. The sidecar bundle
is built by [esbuild](../sidecar/scripts/build.mjs) for Node.

Arrows point from a consumer to an allowed dependency.

```text
apps/* ─┬─> packages/shared ──> packages/design-tokens
sidecar ┘
apps/* and sidecar may also use other packages/* exports.
```

Design tokens have no internal dependencies. Shared may depend only on design
tokens. Apps and sidecar consume package exports. Cross-workspace relative
imports and TS/TSX dependency cycles, including type-only edges, fail
architecture lint. Storybook fixtures used by shared components live in shared.

## Rust workspace

[Cargo.toml](../Cargo.toml) defines workspace members, shared dependency versions
and the default edition. The primary dependencies are:

```text
server ──> server-* feature crates ──> core / db / types
       ├─> session-parser / providers ──> core / types
       ├─> search / db ──> core / types
       └─> observability / stats-rollup / types
relay ──> independent Axum relay
```

The server composes routes and live state, exposes HTTP and WebSocket entry
points, and proxies sidecar sessions. The feature crates split live state,
process tree, jobs, teams, insights, local LLM, sidecar integration and HTTP
types. The workspace-hack crate holds Cargo feature unification dependencies.

## Cross-layer contracts

1. Rust types use ts-rs with an opt-in `codegen` feature. Run
   [the type generator](../scripts/generate-types.sh) to refresh the committed
   [shared bindings](../packages/shared/src/types/generated) and
   [web bindings](../apps/web/src/types/generated).
2. Axum routes and `utoipa` attributes feed [OpenAPI](../crates/server/src/openapi.rs).
   The [OpenAPI drift gate](../scripts/ci/check-openapi-drift.sh) checks
   documented handlers against routes.
3. `@claude-view/shared/types/sidecar-protocol` owns SDK WebSocket and session
   request types. Both Web and sidecar consume it. Shared conversation blocks
   depend on leaf event payloads.

## Local verification

| Gate | Command |
| --- | --- |
| Dependencies and hook installation | `bun install` |
| Deterministic architecture checks | `bun run check:arch` |
| Architecture and Biome | `bun run check:fast` |
| Inspect branch and local verification | `bun run verify:affected -- --plan` |
| Verify a committed range | `bun run verify:affected -- --base origin/main` |
| Web integration | `bun run test:e2e:local` |
| Complete local release gates | `bash scripts/ci-local.sh` |

[Harness configuration](../harness.config.json) defines architecture, privacy,
supply-chain and local verification rules. [Lefthook](../lefthook.yml) runs
staged formatting and architecture through the repository hooks. Pre-push runs
[affected verification](../tools/verify-affected.mts) and the existing Cargo
and hook checks. Use `bun run verify:affected -- --e2e` to include browser
verification when the changed paths affect the Web stack. GitHub Actions handle
release builds and publishing.

Use [scripts/cq](../scripts/cq) for build, test, check, Clippy, run, bench and doc tasks.
It queues heavy jobs and shares the Cargo target directory across worktrees.


## Isolated development and E2E

If Chromium is missing, run `bun x --no-install playwright install --only-shell chromium`.

- `bun run worktree:new -- <branch> [base-ref]` creates a linked checkout in
  `<repoParent>/<repoName>-worktrees/<branch-slug>` and installs frozen
  dependencies and hooks. Use `--existing` to check out an existing local
  branch, `--dir` to pick another directory, or `--no-install` to skip
  dependency installation. Use `--dry-run --json` to inspect the plan.
- `bun run dev:isolated` (also `bun dev -- --isolated`) starts Rust, the Sidecar
  and Vite on ephemeral loopback ports. It reports URLs and log paths after
  all three respond. Use `--json` for a single machine-readable line. Ctrl-C
  stops this instance. Use `--keep-logs` or `--keep-data` to retain temporary
  files, `--log-dir` or `--data-dir` for persistent paths, and `--rust-port`,
  `--sidecar-port` or `--web-port` to request specific ports.
- `bun run test:e2e:local -- --list` shows available shards. Run
  `bun run test:e2e:local -- --shard smoke` for a quick check or omit
  `--shard` to run the offline shards. Repeat `--shard` to select several
  and set `--concurrency` to bound parallel stacks. Each run builds the web,
  Sidecar and Rust once. Each shard uses its own ports, app data and log
  directory. The three SDK specs run only with `--shard chat-live`.
- `bun run dev:cleanup` scopes cleanup to the current worktree. `--all`
  explicitly permits global cleanup. `--ports-only` clears configured
  listeners regardless of worktree.
