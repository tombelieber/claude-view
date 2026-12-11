import { fileURLToPath } from 'node:url'
import { shell } from './harness/src/commands.mts'
import { loadHarnessConfig } from './harness/src/config.mts'
import { recordPerfSample } from './harness/src/perf.mts'

const root = fileURLToPath(new URL('../', import.meta.url))
const start = performance.now()
const config = loadHarnessConfig(root)
let status = 1
try {
  status = shell('bun run check:arch && bun run check', root)
  process.exitCode = status
} finally {
  recordPerfSample(
    {
      repo: config.name,
      cmd: 'check:fast',
      durationSec: (performance.now() - start) / 1000,
      budgetSec: config.budgets.checkFastSec,
      ok: status === 0,
    },
    root,
  )
}
