import { spawnSync } from 'node:child_process'

// Git's common directory owns the hooks for both the main checkout and linked worktrees.
const git = spawnSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' })
if (git.error) throw git.error
if (git.status === 0) {
  const install = spawnSync(
    process.execPath,
    ['tools/harness/bin/tom-harness.mts', 'hooks', '--preserve'],
    { stdio: 'inherit' },
  )
  if (install.error) throw install.error
  process.exitCode = install.status ?? 1
}
