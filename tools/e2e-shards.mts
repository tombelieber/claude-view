import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalProcesses, localSignals, runLogged } from './local-processes.mts'
import { buildRust, isolatedEnv, root, webDir, withStack } from './local-stack.mts'

const shards = {
  smoke: ['smoke'],
  dashboard: [
    'dashboard',
    'dashboard-ai-generation',
    'dashboard-heatmap-tooltips',
    'dashboard-sync-button',
    'dashboard-time-range',
    'insights-range-contract',
  ],
  'sessions-settings': [
    'accessibility',
    'command-palette',
    'export',
    'plugins',
    'session-detail',
    'sessions',
    'settings',
    'settings-storage-overview',
  ],
  'chat-ui': ['chat-v2-dockview', 'chat-v2-keyboard', 'chat-v2-resume', 'chat-v2-takeover'],
  'chat-live': ['chat-lifecycle', 'chat-fsm-modes', 'chat-v2-full-lifecycle'],
}
type Shard = keyof typeof shards
const names = Object.keys(shards) as Shard[]
const usage =
  'Usage: bun run test:e2e:local -- [--list] [--shard NAME]... [--concurrency N] [--json]'

function parseArgs(args: string[]) {
  if (args[0] === '--') args.shift()
  const selected = new Set<Shard>()
  let concurrency = 2
  let list = false
  let json = false
  let help = false
  while (args.length) {
    const flag = args.shift()
    switch (flag) {
      case '--list':
        list = true
        break
      case '--json':
        json = true
        break
      case '--help':
      case '-h':
        help = true
        break
      case '--shard': {
        const name = args.shift() as Shard
        if (!names.includes(name)) throw new Error(`Unknown shard: ${name ?? '(missing)'}`)
        selected.add(name)
        break
      }
      case '--concurrency': {
        const value = args.shift() ?? ''
        concurrency = Number(value)
        if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(concurrency)) {
          throw new Error('--concurrency requires a positive integer')
        }
        break
      }
      default:
        throw new Error(`Unknown option: ${flag}`)
    }
  }
  return {
    list,
    json,
    help,
    concurrency,
    selected: selected.size ? [...selected] : names.filter((name) => name !== 'chat-live'),
  }
}

async function verifySpecCoverage() {
  const actual = (await readdir(join(webDir, 'e2e')))
    .filter((name) => name.endsWith('.spec.ts'))
    .sort()
  const configured = Object.values(shards)
    .flat()
    .map((name) => `${name}.spec.ts`)
    .sort()
  if (actual.join('\n') !== configured.join('\n')) {
    throw new Error('Shard assignments must cover each apps/web/e2e/*.spec.ts file exactly once')
  }
}

const elapsed = (start: number) => Math.round(performance.now() - start)

async function build(logDir: string, buildDir: string, signal: AbortSignal) {
  const processes = new LocalProcesses(signal)
  const env = isolatedEnv()
  try {
    await runLogged(
      processes,
      'bun',
      ['run', '--cwd', 'apps/web', 'build'],
      root,
      env,
      join(logDir, 'build-web.log'),
    )
    await runLogged(
      processes,
      'bun',
      ['run', 'build:sidecar'],
      root,
      env,
      join(logDir, 'build-sidecar.log'),
    )
    return await buildRust(processes, logDir, buildDir)
  } finally {
    await processes.stop()
  }
}

async function runShard(name: Shard, logDir: string, rust: string, signal: AbortSignal) {
  const start = performance.now()
  let ports: { rust: number; sidecar: number } | undefined
  try {
    await withStack(
      { mode: 'e2e', logDir, offline: name !== 'chat-live' },
      signal,
      async (stack) => {
        ports = { rust: stack.ports.rust, sidecar: stack.ports.sidecar }
        const env = {
          ...stack.env,
          PW_EXTERNAL_STACK: '1',
          PW_BASE_URL: stack.urls.api,
        }
        await runLogged(
          stack.processes,
          'node',
          [
            createRequire(join(webDir, 'package.json')).resolve('@playwright/test/cli'),
            'test',
            '--config',
            join(webDir, 'playwright.config.ts'),
            '--output',
            join(logDir, 'test-results'),
            '--reporter',
            'line',
            '--workers',
            '1',
            ...shards[name].map((spec) => `/${spec}\\.spec\\.ts$`),
          ],
          logDir,
          env,
          join(logDir, 'playwright.log'),
        )
      },
      rust,
    )
    return { name, status: 'passed', durationMs: elapsed(start), ports, logDir }
  } catch (error) {
    return {
      name,
      status: 'failed',
      durationMs: elapsed(start),
      ports,
      logDir,
      error: String(error),
    }
  }
}

async function main(signal: AbortSignal) {
  const { list, json, help, selected, concurrency } = parseArgs(process.argv.slice(2))
  if (help) {
    process.stdout.write(`${usage}\n`)
    return
  }
  await verifySpecCoverage()
  if (list) {
    const manifest = names.map((name) => ({
      name,
      optIn: name === 'chat-live',
      specs: shards[name].map((spec) => `${spec}.spec.ts`),
    }))
    process.stdout.write(
      json
        ? `${JSON.stringify(manifest)}\n`
        : manifest
            .map(
              ({ name, optIn, specs }) =>
                `${name}${optIn ? ' (opt-in)' : ''}: ${specs.join(', ')}\n`,
            )
            .join(''),
    )
    return
  }

  const start = performance.now()
  const logDir = await mkdtemp(join(tmpdir(), 'claude-view-e2e-logs-'))
  process.stderr.write(`E2E logs: ${logDir}\n`)
  const buildDir = await mkdtemp(join(tmpdir(), 'claude-view-e2e-build-'))
  try {
    const rust = await build(logDir, buildDir, signal)
    const buildMs = elapsed(start)
    const results: Awaited<ReturnType<typeof runShard>>[] = []
    await Promise.all(
      Array.from({ length: Math.min(concurrency, selected.length) }, async () => {
        while (selected.length && !signal.aborted) {
          const name = selected.shift()
          if (!name) return
          const shardLogDir = join(logDir, name)
          await mkdir(shardLogDir)
          const result = await runShard(name, shardLogDir, rust, signal)
          results.push(result)
          if (!json) {
            const details = 'error' in result ? ` ${result.error}` : ''
            process.stdout.write(
              `${result.name} ${result.status} (${result.durationMs}ms)${details}\n`,
            )
          }
        }
      }),
    )
    const durationMs = elapsed(start)
    process.stdout.write(
      json
        ? `${JSON.stringify({ logDir, durationMs, buildMs, results, interrupted: signal.aborted })}\n`
        : `E2E finished in ${durationMs}ms (builds ${buildMs}ms)\n`,
    )
    process.exitCode = signal.aborted
      ? 130
      : Number(results.some(({ status }) => status === 'failed'))
  } finally {
    await rm(buildDir, { recursive: true, force: true })
  }
}

const signals = localSignals()
try {
  await main(signals.signal)
} catch (error) {
  process.stderr.write(`${error}\n${usage}\n`)
  process.exitCode = signals.signal.aborted ? 130 : 1
} finally {
  signals.dispose()
}
