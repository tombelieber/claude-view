import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { cargoPackageName, git, gitPaths, repoRoot, tsExport } from './lint/repo.mts'

type Gate = { command: string; args: string[]; env?: NodeJS.ProcessEnv }

const tsRoots = /^(apps\/[^/]+|packages\/[^/]+|sidecar)(?:\/|$)/
const tsHarness =
  /^(?:tools\/|package\.json$|bun\.lock$|bunfig\.toml$|biome\.json$|lefthook\.yml$|tsconfig\.base\.json$|turbo\.json$|scripts\/install-hooks\.mjs$)/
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

function defaultBase(root: string) {
  try {
    return git(root, ['show-ref', '--verify', '--hash', 'refs/remotes/origin/main']).trim()
  } catch {
    return git(root, ['rev-parse', 'HEAD']).trim()
  }
}

function pickChanges(root: string, from: string, includeWorktree: boolean) {
  const committed = gitPaths(root, [
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    from,
    'HEAD',
    '--',
  ])
  if (!includeWorktree) return [...new Set(committed)].sort()
  const tracked = gitPaths(root, ['diff', '--name-only', '--no-renames', '-z', 'HEAD', '--'])
  const untracked = gitPaths(root, ['ls-files', '-z', '--others', '--exclude-standard'])
  return [...new Set([...committed, ...tracked, ...untracked])].sort()
}

function contractChanged(root: string, file: string, base: string) {
  if (contractPath.test(file)) return true
  if (!/^crates\/[^/]+\/.*\.rs$/.test(file)) return false
  const absolute = join(root, file)
  const current = existsSync(absolute) ? readFileSync(absolute, 'utf8') : ''
  if (tsExport.test(current) || routeCode.test(current)) return true
  // Cover deleted files and removed annotations as well as newly added exports.
  const previous = spawnSync('git', ['show', `${base}:${file}`], { cwd: root, encoding: 'utf8' })
  return tsExport.test(previous.stdout ?? '') || routeCode.test(previous.stdout ?? '')
}

export function planVerification(
  root: string,
  files: string[],
  base: string,
  includeWorktree: boolean,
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
  if (files.some((file) => contractChanged(root, file, base)) || allRust) {
    for (const script of ['check-openapi-drift', 'check-generated-types']) {
      gates.push({ command: 'bash', args: [`scripts/ci/${script}.sh`] })
    }
  }

  if (
    files.some((file) =>
      /^(?:apps\/web\/|packages\/shared\/|sidecar\/|crates\/server[^/]*\/|e2e\/)/.test(file),
    )
  ) {
    followUps.add(
      'bun run --cwd apps/web test:e2e (Playwright, when validating affected browser flows)',
    )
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
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg, index) => arg !== '--' || index !== 0),
    options: { plan: { type: 'boolean' }, base: { type: 'string' } },
    strict: true,
  })
  const includeWorktree = values.base === undefined
  const ref = values.base ?? defaultBase(repoRoot)
  const base = git(repoRoot, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${ref}^{commit}`,
  ]).trim()
  const mergeBase = git(repoRoot, ['merge-base', base, 'HEAD']).trim()
  const files = pickChanges(repoRoot, mergeBase, includeWorktree)
  const { gates, followUps, tsDirs, crates } = planVerification(
    repoRoot,
    files,
    mergeBase,
    includeWorktree,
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
