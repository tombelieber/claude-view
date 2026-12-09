import { once } from 'node:events'
import { resolve } from 'node:path'
import { localSignals } from './local-processes.mts'
import { parsePort, withStack } from './local-stack.mts'

const usage =
  'Usage: bun run dev:isolated -- [--json] [--rust-port N] [--sidecar-port N] [--web-port N] [--data-dir DIR] [--log-dir DIR] [--keep-logs] [--keep-data]'
const args = process.argv.slice(2)
if (args[0] === '--') args.shift()
type StackOptions = Parameters<typeof withStack>[0]
const ports: NonNullable<StackOptions['ports']> = {}
const options: StackOptions = { mode: 'dev', ports }
let json = false
const signals = localSignals()

try {
  while (args.length) {
    const flag = args.shift()
    if (flag === '--help' || flag === '-h') {
      process.stdout.write(`${usage}\n`)
      process.exit(0)
    }
    if (flag === '--json') json = true
    else if (flag === '--keep-data') options.keepData = true
    else if (flag === '--keep-logs') options.keepLogs = true
    else {
      const value = args.shift()
      if (!value || value.startsWith('--')) throw new Error(`Expected a value for ${flag}`)
      switch (flag) {
        case '--rust-port':
          ports.rust = parsePort(value, flag)
          break
        case '--sidecar-port':
          ports.sidecar = parsePort(value, flag)
          break
        case '--web-port':
          ports.web = parsePort(value, flag)
          break
        case '--data-dir':
          options.dataDir = resolve(value)
          break
        case '--log-dir':
          options.logDir = resolve(value)
          break
        default:
          throw new Error(`Unknown option: ${flag}`)
      }
    }
  }

  await withStack(options, signals.signal, async ({ urls, ports, logs, dataDir, logDir }) => {
    signals.signal.throwIfAborted()
    const payload = { mode: 'dev', pid: process.pid, urls, ports, dataDir, logDir, logs }
    process.stdout.write(
      json
        ? `${JSON.stringify(payload)}\n`
        : `Isolated dev stack ready\nWeb      ${urls.web}  ${logs.web}\nAPI      ${urls.api}  ${logs.rust}\nSidecar  ${urls.sidecar}  ${logs.sidecar}\nData     ${dataDir}\n`,
    )
    await once(signals.signal, 'abort')
  })
} catch (error) {
  if (!signals.signal.aborted) {
    process.stderr.write(`${error}\n${usage}\n`)
    if (!options.logDir && !options.keepLogs)
      process.stderr.write('Use --keep-logs to retain startup logs.\n')
    process.exitCode = 1
  }
} finally {
  signals.dispose()
}
