# AGENTS.md

Project-wide instructions for Codex/Codex-style agents working in this repo.

## Monorepo map

- `apps/` holds the Web dashboard, Expo mobile app, share viewer, and Astro landing site.
- `packages/` holds design tokens, shared UI and contracts, and the MCP plugin.
- `sidecar/` runs the Claude Agent SDK. `crates/` holds the Rust server and its libraries.
- `infra/` holds independently installed edge workers. See the [architecture map](docs/architecture.md).

## Canonical commands

| Task | Run from the repo root |
| --- | --- |
| Install dependencies and hooks | `bun install` |
| Start local development | `bun dev` |
| Start isolated dev stack | `bun run dev:isolated` |
| Bootstrap a sibling worktree | `bun run worktree:new -- <branch> [base-ref]` |
| Run parallel local browser checks | `bun run test:e2e:local` |
| Architecture and static checks | `bun run check:fast` |
| Privacy & secret hygiene scan | `bun run check:privacy` |
| Local harness speed telemetry | `bun run perf:stats` |
| See affected verification | `bun run verify:affected -- --plan` |
| Run affected verification | `bun run verify:affected` |
| Regenerate Rust contracts | `./scripts/generate-types.sh` |
| Full local release qualification | `./scripts/ci-local.sh` |

## Hard invariants

`bun run check:arch` verifies workspace manifests, package exports, dependency parity,
directed layer imports, cycle freedom, documentation paths, and local CI policy.
Use workspace package names to import across packages. The 600-line ratchet caps new
production modules and freezes the maximum size of existing larger modules.

Collaborator & agent harness contract: pin Node 26 (`.nvmrc`) and Bun 1.4.5
(`.bun-version`). `bun install` auto-installs Git hooks via `prepare`. The shared
harness engine in `tools/harness/` and `tools/harness.manifest.json` is vendored and
SHA-256 checked—contributors need no external harness install and must never hand-edit
`tools/harness/`. Put repo-specific rules in `tools/custom-lint.mts` and budgets/config
in `harness.config.json` and `tools/speed-budgets.json`.

## CI Rules

- Do not add or rely on remote CI for quality gates in this repo.
- All CI checks must be local-bounded and enforced through local scripts or
  local git hooks such as `./scripts/ci-local.sh` and `lefthook` pre-push.
- GitHub Actions are reserved for release builds and release publishing only.
- Do not recreate push or pull-request GitHub Actions workflows for lint,
  typecheck, tests, contract checks, or drift checks.

## Cargo Rules

- Use `bun dev` for normal local development. It already routes the Rust server
  through `./scripts/cq`.
- Do not run raw CPU-heavy Cargo commands directly in this repo. For
  `run`, `build`, `test`, `check`, `clippy`, `bench`, and `doc`, always use
  `./scripts/cq ...` instead.
- Examples:
  - `./scripts/cq run -p claude-view-server`
  - `./scripts/cq test --workspace`
  - `./scripts/cq check`
  - `./scripts/cq clippy --workspace -- -D warnings`
- Why: `./scripts/cq` serializes heavy Cargo work across worktrees, shares the
  repo-common Rust `target/`, and prevents per-worktree build-cache bloat.

## JS / Tooling Rules

- Prefer explicit `esbuild` scripts over `tsup` for small repo-owned runtime
  bundles when stability matters. If a wrapper build is being SIGKILLed in
  `bun preview` or local release flows, replace the wrapper rather than
  debugging around opaque tool behavior.
- For workspace packages that are consumed as source and do not need a real
  compiled artifact, the `build` script must still emit a deterministic stamp
  file under `dist/` so Turbo task outputs stay clean. Do not rely on
  per-package Turbo config to silence `no output files found` warnings.
- In `happy-dom` / Vitest UI tests, provide a default `fetch` stub for local
  `/api/*` requests in shared test setup. Do not let tests attempt real
  localhost requests just because a component mounted without a focused mock.

Astro templates use the landing workspace's Astro checker. Biome 1.9 cannot
resolve template references from frontmatter.

## Dialog centering

Apply inline `top: '50%'`, `left: '50%'`, and
`transform: 'translate(-50%, -50%)'` to every `Dialog.Content` and
`AlertDialog.Content`. Tailwind translate utilities conflict with animation
keyframes. A flex wrapper loses viewport centering under transformed ancestors.
