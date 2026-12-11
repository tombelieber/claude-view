import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git } from './harness/src/git.mts'
import { createWorktree, planWorktree } from './harness/src/worktree.mts'

const root = fileURLToPath(new URL('../', import.meta.url))
const usage =
  'Usage: bun run worktree:new -- <branch> [base-ref] [--dir PATH] [--existing] [--dry-run] [--json] [--no-install]'
const args = process.argv.slice(2)
if (args[0] === '--') args.shift()

try {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage)
  } else {
    const requested = planWorktree(args, root)
    const baseRef = requested.existing ? `refs/heads/${requested.branch}` : requested.baseRef
    git(root, ['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`])
    if (!args.some((arg) => arg === '--dir' || arg.startsWith('--dir='))) {
      const primary = dirname(resolve(root, git(root, ['rev-parse', '--git-common-dir']).trim()))
      const slug = requested.branch.replace(/[^\w.-]+/g, '-')
      args.push('--dir', join(dirname(primary), `${basename(primary)}-worktrees`, slug))
    }
    const { targetDir } = planWorktree(args, root)
    if (!requested.dryRun && existsSync(targetDir))
      throw new Error(`Target already exists: ${targetDir}`)

    const plan = createWorktree(args, root)
    const { branch, existing, dryRun, gitArgs, installCommand } = plan
    console.log(
      plan.json
        ? JSON.stringify({
            branch,
            baseRef,
            targetDir,
            existing,
            dryRun,
            gitCommand: ['git', ...gitArgs],
            installCommand,
          })
        : `${dryRun ? '[dry-run] ' : ''}Worktree ${dryRun ? 'target' : 'ready'}\nBranch  ${branch}\nPath    ${targetDir}\nBase    ${baseRef}`,
    )
  }
} catch (error) {
  process.stderr.write(`${error}\n${usage}\n`)
  process.exitCode = 1
}
