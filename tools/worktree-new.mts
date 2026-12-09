import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git } from './local-processes.mts'

const root = fileURLToPath(new URL('../', import.meta.url))
const usage =
  'Usage: bun run worktree:new -- <branch> [base-ref] [--dir PATH] [--existing] [--dry-run] [--json] [--no-install]'
const args = process.argv.slice(2)
if (args[0] === '--') args.shift()

try {
  const positionals: string[] = []
  let customDir: string | undefined
  let existing = false
  let dryRun = false
  let json = false
  let skipInstall = false
  while (args.length) {
    const arg = args.shift()
    switch (arg) {
      case '--help':
      case '-h':
        process.stdout.write(`${usage}\n`)
        process.exit(0)
        break
      case '--dir':
        customDir = args.shift()
        if (!customDir || customDir.startsWith('--')) throw new Error('--dir requires a path')
        break
      case '--existing':
        existing = true
        break
      case '--dry-run':
        dryRun = true
        break
      case '--json':
        json = true
        break
      case '--no-install':
        skipInstall = true
        break
      default:
        if (!arg || arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
        positionals.push(arg)
    }
  }

  const [branch, requestedBase, extra] = positionals
  if (!branch || extra) throw new Error('Expected a branch and optional base ref')
  if (existing && requestedBase)
    throw new Error('--existing uses the branch tip and takes no base ref')
  git(root, ['check-ref-format', `refs/heads/${branch}`])
  const baseRef = existing ? `refs/heads/${branch}` : (requestedBase ?? 'HEAD')
  if (baseRef.startsWith('-')) throw new Error('Invalid base ref')
  git(root, ['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`])

  const primary = dirname(resolve(root, git(root, ['rev-parse', '--git-common-dir'])))
  const slug = branch.replace(/[^A-Za-z0-9._-]+/g, '-')
  const targetDir = customDir
    ? resolve(process.cwd(), customDir)
    : join(dirname(primary), `${basename(primary)}-worktrees`, slug)
  const gitArgs = existing
    ? ['worktree', 'add', '--', targetDir, branch]
    : ['worktree', 'add', '-b', branch, '--', targetDir, baseRef]

  const installArgs = ['install', '--frozen-lockfile']
  if (!skipInstall) {
    const probe = spawnSync('bun', ['install', '--help'], { encoding: 'utf8' })
    if (probe.error) throw probe.error
    if (probe.stdout.includes('--prefer-offline')) installArgs.push('--prefer-offline')
  }
  const hookArgs = ['scripts/install-hooks.mjs']

  function run(command: string, argv: string[], cwd: string, env = process.env) {
    execFileSync(command, argv, { cwd, env, stdio: ['ignore', json ? 2 : 1, 'inherit'] })
  }

  if (!dryRun) {
    if (existsSync(targetDir)) throw new Error(`Target already exists: ${targetDir}`)
    run('git', gitArgs, root)
    if (!skipInstall) {
      run('bun', installArgs, targetDir)
      run('node', hookArgs, targetDir, {
        ...process.env,
        PATH: `${join(targetDir, 'node_modules/.bin')}:${process.env.PATH ?? ''}`,
      })
    }
  }

  const plan = {
    branch,
    baseRef,
    targetDir,
    existing,
    dryRun,
    gitCommand: ['git', ...gitArgs],
    installCommand: skipInstall ? null : ['bun', ...installArgs],
    hooksCommand: skipInstall ? null : ['node', ...hookArgs],
  }
  process.stdout.write(
    json
      ? `${JSON.stringify(plan)}\n`
      : `${dryRun ? '[dry-run] ' : ''}Worktree ${dryRun ? 'target' : 'ready'}\nBranch  ${branch}\nPath    ${targetDir}\nBase    ${baseRef}\n`,
  )
} catch (error) {
  process.stderr.write(`${error}\n${usage}\n`)
  process.exitCode = 1
}
