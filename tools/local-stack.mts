import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { LocalProcesses, runLogged } from './local-processes.mts'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const webDir = join(root, 'apps/web')
const sidecarDir = join(root, 'sidecar')
const host = '127.0.0.1'
type Service = 'rust' | 'sidecar' | 'web'

type StackOptions = {
  mode: 'dev' | 'e2e'
  ports?: Partial<Record<Service, number>>
  dataDir?: string
  logDir?: string
  keepLogs?: boolean
  keepData?: boolean
  offline?: boolean
}

export function parsePort(value: string, flag: string) {
  const port = Number(value)
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`${flag} requires a TCP port between 1 and 65535`)
  }
  return port
}

export function isolatedEnv() {
  const env = { ...process.env }
  Reflect.deleteProperty(env, 'CLAUDECODE')
  Reflect.deleteProperty(env, 'CLAUDE_CODE_SSE_PORT')
  Reflect.deleteProperty(env, 'CLAUDE_CODE_ENTRYPOINT')
  return env
}

function allocatePorts(names: Service[], requested: StackOptions['ports']) {
  const listeners: ReturnType<typeof Bun.listen>[] = []
  const ports = { rust: 0, sidecar: 0, web: 0 }
  try {
    // Reserve explicit ports first so an ephemeral bind cannot take an override.
    const ordered = names
      .filter((name) => requested?.[name] !== undefined)
      .concat(names.filter((name) => requested?.[name] === undefined))
    for (const name of ordered) {
      const listener = Bun.listen({
        hostname: host,
        port: requested?.[name] ?? 0,
        socket: { data() {} },
      })
      listeners.push(listener)
      ports[name] = listener.port
    }
    return ports
  } finally {
    for (const listener of listeners) listener.stop(true)
  }
}

export async function buildRust(processes: LocalProcesses, logDir: string, buildDir: string) {
  const binary = join(buildDir, 'claude-view')
  await runLogged(
    processes,
    './scripts/cq',
    ['build', '-p', 'claude-view-server'],
    root,
    { ...isolatedEnv(), CLAUDE_VIEW_CQ_SERVER_SNAPSHOT: binary },
    join(logDir, 'build-rust.log'),
  )
  return binary
}

async function ready(url: string, signal: AbortSignal) {
  const deadline = performance.now() + 60_000
  while (performance.now() < deadline) {
    signal.throwIfAborted()
    try {
      const response = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
      })
      await response.body?.cancel()
      if (response.status === 200) return
    } catch {
      signal.throwIfAborted()
    }
    await delay(150, undefined, { signal })
  }
  throw new Error(`Timed out waiting for HTTP 200 at ${url}`)
}

export async function withStack<T>(
  opts: StackOptions,
  signal: AbortSignal,
  run: (stack: Awaited<ReturnType<typeof startStack>>) => Promise<T>,
  rustBinary?: string,
) {
  signal.throwIfAborted()
  const scratch = await mkdtemp(join(tmpdir(), `claude-view-${opts.mode}-`))
  const dataDir = opts.dataDir ?? join(scratch, 'data')
  const logDir = opts.logDir ?? join(scratch, 'logs')
  const processes = new LocalProcesses(signal)
  try {
    await mkdir(logDir, { recursive: true })
    if (opts.mode === 'dev') process.stderr.write(`Dev logs: ${logDir}\n`)
    const binary = rustBinary ?? (await buildRust(processes, logDir, scratch))
    await mkdir(dataDir, { recursive: true })
    const stack = await startStack(opts, dataDir, logDir, binary, processes, signal)
    return await Promise.race([run(stack), stack.failed])
  } finally {
    try {
      await processes.stop()
    } finally {
      await rm(join(scratch, 'claude-view'), { force: true })
      if (!opts.keepData) await rm(join(scratch, 'data'), { recursive: true, force: true })
      if (!opts.keepLogs) await rm(join(scratch, 'logs'), { recursive: true, force: true })
      if ((!opts.keepData || opts.dataDir) && (!opts.keepLogs || opts.logDir)) {
        await rm(scratch, { recursive: true, force: true })
      }
    }
  }
}

async function startStack(
  opts: StackOptions,
  dataDir: string,
  logDir: string,
  binary: string,
  processes: LocalProcesses,
  signal: AbortSignal,
) {
  const dev = opts.mode === 'dev'
  const ports = allocatePorts(dev ? ['rust', 'sidecar', 'web'] : ['rust', 'sidecar'], opts.ports)
  if (!dev) ports.web = ports.rust
  const urls = {
    api: `http://${host}:${ports.rust}`,
    sidecar: `http://${host}:${ports.sidecar}`,
    web: `http://${host}:${ports.web}`,
  }
  const logs = {
    rust: join(logDir, 'rust.log'),
    sidecar: join(logDir, 'sidecar.log'),
    web: join(logDir, 'web.log'),
  }
  const env = {
    ...isolatedEnv(),
    CLAUDE_VIEW_PORT: String(ports.rust),
    CLAUDE_VIEW_BIND_ADDR: host,
    CLAUDE_VIEW_DATA_DIR: dataDir,
    CLAUDE_VIEW_SKIP_HOOKS: '1',
    CLAUDE_VIEW_NO_OPEN: '1',
    CLAUDE_VIEW_SIDECAR_EXTERNAL: '1',
    CLAUDE_VIEW_TELEMETRY: '0',
    SIDECAR_PORT: String(ports.sidecar),
    SIDECAR_BIND_ADDR: host,
    VITE_PORT: String(ports.web),
    ...(dev ? {} : { STATIC_DIR: join(webDir, 'dist') }),
    ...(opts.offline ? { CLAUDE_VIEW_SKIP_MODEL_REFRESH: '1' } : {}),
  }
  const services = [
    processes.start(
      'node',
      dev ? ['--import', 'tsx', 'src/index.ts'] : [join(sidecarDir, 'dist/index.js')],
      sidecarDir,
      env,
      logs.sidecar,
    ),
    processes.start(binary, [], root, env, logs.rust),
  ]
  if (dev) {
    services.push(
      processes.start('bun', ['run', 'dev', '--host', host, '--strictPort'], webDir, env, logs.web),
    )
  }
  const failed = Promise.race(
    services.map(async (service) => {
      const result = await service.exited
      throw new Error(`Service exited with ${result}. See ${service.logPath}`)
    }),
  )
  const startup = new AbortController()
  const readiness = AbortSignal.any([signal, startup.signal])
  try {
    await Promise.race([
      Promise.all([
        ready(`${urls.api}/api/health`, readiness),
        ready(`${urls.sidecar}/health`, readiness),
        ready(`${urls.web}/`, readiness),
      ]),
      failed,
    ])
  } finally {
    startup.abort()
  }
  return { ports, urls, logs, dataDir, logDir, processes, failed, env }
}
