import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cargoPackageName, tsExport } from './cargo-workspace.mts'
import { parseOptions } from './harness/src/commands.mts'
import { loadHarnessConfig } from './harness/src/config.mts'
import { git, nulPaths, tryGit } from './harness/src/git.mts'
import { matchesPath } from './harness/src/paths.mts'

const repoRoot = fileURLToPath(new URL('../', import.meta.url))
const publicPaths = ['--', '.', ':(exclude)private']

type Gate = { command: string; args: string[]; env?: NodeJS.ProcessEnv }

const tsRoots = /^(apps\/[^/]+|packages\/[^/]+|sidecar)(?:\/|$)/
const tsHarness =
  /^(?:tools\/|package\.json$|bun\.lock$|bunfig\.toml$|harness\.config\.json$|biome\.json$|lefthook\.yml$|tsconfig\.base\.json$|turbo\.json$|scripts\/install-hooks\.mjs$)/
const rustHarness =
  /^(?:Cargo\.(?:toml|lock)$|rust-toolchain\.toml$|\.cargo\/|workspace-hack\/|scripts\/cq$)/
const contractPath =
  /^(?:crates\/[^/]+\/src\/(?:routes(?:\/|\.rs$)|openapi\.rs$)|scripts\/(?:generate-types\.sh$|ci\/check-(?:generated-types|openapi-drift)\.sh$)|(?:apps\/web|packages\/shared)\/src\/types\/generated\/)/
const routeCode = /#\s*\[\s*utoipa::path\b|\.route\s*\(/
const releaseBumpFile =
  /^(?:Cargo\.(?:toml|lock)$|(?:.*\/)?package\.json$|packages\/plugin\/\.claude-plugin\/plugin\.json$|apps\/landing\/src\/data\/site\.ts$|packages\/plugin\/scripts\/openapi\.json$)/
const versionOnlyLine =
  /^[+-]\s*(?:"version"\s*:\s*"[^"]+",?|version\s*=\s*"[^"]+"|export\s+const\s+VERSION\s*=\s*'[^']+')\s*$/

function isReleaseBumpOnly(root: string, files: string[], base: string, includeWorktree: boolean) {
  if (!files.length || !files.every((file) => releaseBumpFile.test(file))) return false
  const diffArgs = includeWorktree
    ? ['diff', '--unified=0', base, '--', ...files]
    : ['diff', '--unified=0', base, 'HEAD', '--', ...files]
  const diff = git(root, diffArgs)
  let sawChange = false
  for (const line of diff.split('\n')) {
    if (!line || line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue
    if (!line.startsWith('+') && !line.startsWith('-')) continue
    sawChange = true
    if (!versionOnlyLine.test(line)) return false
  }
  return sawChange
}

function changedPaths(root: string, base: string, includeWorktree: boolean) {
  // Diff from the merge base to the reviewed tree. An explicit --base is used by
  // pre-push and only considers committed changes, even with local edits.
  const diff = ['diff', '--name-only', '--no-renames', '-z']
  const paths = nulPaths(git(root, [...diff, base, 'HEAD', ...publicPaths]))
  if (includeWorktree) {
    paths.push(...nulPaths(git(root, [...diff, 'HEAD', ...publicPaths])))
    paths.push(
      ...nulPaths(git(root, ['ls-files', '-z', '--others', '--exclude-standard', ...publicPaths])),
    )
  }
  return [...new Set(paths)].sort()
}

function contractChanged(root: string, file: string, base: string, includeWorktree: boolean) {
  if (contractPath.test(file)) return true
  if (!/^crates\/[^/]+\/.*\.rs$/.test(file)) return false
  const absolute = join(root, file)
  const current = includeWorktree
    ? existsSync(absolute)
      ? readFileSync(absolute, 'utf8')
      : ''
    : (tryGit(root, ['show', `HEAD:${file}`]) ?? '')
  if (tsExport.test(current) || routeCode.test(current)) return true
  // Cover deleted files and removed annotations as well as newly added exports.
  const previous = tryGit(root, ['show', `${base}:${file}`]) ?? ''
  return tsExport.test(previous) || routeCode.test(previous)
}

export function planVerification(
  root: string,
  files: string[],
  base: string,
  includeWorktree: boolean,
  e2e = false,
) {
  const gates: Gate[] = [{ command: 'bun', args: ['run', 'check:fast'] }]
  const followUps = new Set<string>()
  const tsDirs = new Set<string>()
  const crates = new Map<string, string>()
  let allRust = false

  if (isReleaseBumpOnly(root, files, base, includeWorktree)) {
    if (files.includes('packages/plugin/scripts/openapi.json')) {
      gates.push({ command: 'bash', args: ['scripts/ci/check-openapi-drift.sh'] })
    }
    return { gates, followUps, tsDirs, crates }
  }

  for (const file of files) {
    const tsDir = file.match(tsRoots)?.[1]
    if (tsDir && existsSync(join(root, tsDir, 'package.json'))) tsDirs.add(tsDir)
    const crate = file.match(/^(crates\/[^/]+)\/./)?.[1]
    if (crate && !crates.has(crate)) {
      if (existsSync(join(root, crate, 'Cargo.toml')))
        crates.set(crate, cargoPackageName(root, crate))
      else allRust = true
    }
    if (rustHarness.test(file)) allRust = true
  }

  if (files.some((file) => tsHarness.test(file))) {
    gates.push(
      { command: 'bun', args: ['run', 'typecheck'] },
      { command: 'bun', args: ['run', 'test'] },
    )
  } else if (tsDirs.size) {
    const turbo = ['run', 'typecheck', 'test']
    const env = { TURBO_SCM_BASE: base, TURBO_SCM_HEAD: 'HEAD' }
    gates.push({ command: './node_modules/.bin/turbo', args: [...turbo, '--affected'], env })
    // Turbo's SCM comparison can miss untracked files. Explicit selectors also
    // cover all current local workspace edits and their dependents.
    if (includeWorktree) {
      gates.push({
        command: './node_modules/.bin/turbo',
        args: [...turbo, ...[...tsDirs].map((dir) => `--filter=...{./${dir}}`)],
      })
    }
    if (tsDirs.has('sidecar')) {
      for (const script of ['typecheck', 'test']) {
        gates.push({ command: 'bun', args: ['run', '--cwd', 'sidecar', script] })
      }
    }
  }

  for (const selection of allRust
    ? [['--workspace']]
    : [...crates.values()].sort().map((pkg) => ['-p', pkg])) {
    gates.push(
      {
        command: './scripts/cq',
        args: ['clippy', ...selection, '--', '-D', 'warnings', '-D', 'deprecated'],
      },
      { command: './scripts/cq', args: ['test', ...selection] },
    )
  }
  if (allRust || files.some((file) => contractChanged(root, file, base, includeWorktree))) {
    for (const script of ['check-openapi-drift', 'check-generated-types']) {
      gates.push({ command: 'bash', args: [`scripts/ci/${script}.sh`] })
    }
  }

  const { affectedRoutes, shards } = loadHarnessConfig(root)
  const browserAffected = affectedRoutes.some(
    ({ pattern, shards: selected }) =>
      selected?.includes('web') && files.some((file) => matchesPath(file, pattern)),
  )
  if (browserAffected) {
    if (e2e) {
      for (const script of shards.web) gates.push({ command: 'bun', args: ['run', script] })
    } else {
      followUps.add('bun run test:e2e:local (Playwright, when validating affected browser flows)')
    }
  }
  if (
    tsDirs.size ||
    crates.size ||
    allRust ||
    files.some(
      (file) => /^(?:tools\/|scripts\/|infra\/|\.github\/)/.test(file) || tsHarness.test(file),
    )
  ) {
    followUps.add('./scripts/ci-local.sh (full qualification before release)')
  }
  return { gates, followUps, tsDirs, crates }
}

function main() {
  const args = process.argv.slice(2)
  if (args[0] === '--') args.shift()
  const { values, positionals } = parseOptions(args, {
    plan: { type: 'boolean' },
    base: { type: 'string' },
    e2e: { type: 'boolean' },
  })
  if (positionals.length) throw new Error('Usage: verify:affected [--base REF] [--plan] [--e2e]')
  const includeWorktree = values.base === undefined
  const ref =
    values.base ??
    (tryGit(repoRoot, ['show-ref', '--verify', '--hash', 'refs/remotes/origin/main'])?.trim() ||
      'HEAD')
  const base = git(repoRoot, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${ref}^{commit}`,
  ]).trim()
  const mergeBase = git(repoRoot, ['merge-base', base, 'HEAD']).trim()
  const files = changedPaths(repoRoot, mergeBase, includeWorktree)
  const { gates, followUps, tsDirs, crates } = planVerification(
    repoRoot,
    files,
    mergeBase,
    includeWorktree,
    values.e2e,
  )
  console.info(
    `Affected verification from ${values.base ?? mergeBase.slice(0, 12)} (${includeWorktree ? 'branch and local changes' : 'committed changes'})`,
  )
  console.info(
    `${files.length} changed paths · TS: ${[...tsDirs].join(', ') || 'none'} · Rust: ${[...crates.values()].join(', ') || 'none'}`,
  )
  for (const gate of gates) console.info(`  ${[gate.command, ...gate.args].join(' ')}`)
  if (followUps.size) {
    console.info('Required follow-up gates:')
    for (const gate of followUps) console.info(`  ${gate}`)
  }
  if (values.plan) return
  for (const { command, args, env } of gates) {
    const result = spawnSync(command, args, {
      cwd: repoRoot,
      stdio: 'inherit',
      env: { ...process.env, ...env },
    })
    if (result.error) throw result.error
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1
      return
    }
  }
  console.info('Affected verification passed.')
}

if (import.meta.main) main()
