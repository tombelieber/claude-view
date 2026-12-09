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
   `./scripts/generate-types.sh` to refresh the committed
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
| Web integration | `bun run --cwd apps/web test:e2e` |
| Complete local release gates | `./scripts/ci-local.sh` |

[Architecture lint](../tools/arch-lint.mts) checks dependency versions, module
size, documentation and contract coverage. [Lefthook](../lefthook.yml) runs
staged formatting and architecture at commit. Pre-push routes tasks via
[affected verification](../tools/verify-affected.mts) and checks supply chain
and hook regressions. The router prints follow-up commands for browser flows
and release qualification. GitHub Actions handle release builds and publishing.

Use `./scripts/cq` for build, test, check, Clippy, run, bench and doc tasks.
It queues heavy jobs and shares the Cargo target directory across worktrees.
