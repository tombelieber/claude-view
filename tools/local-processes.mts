import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { finished } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'

export function git(cwd: string, args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

export function localSignals() {
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  return {
    signal: controller.signal,
    dispose() {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    },
  }
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals | 0) {
  if (!child.pid) return false
  try {
    process.kill(-child.pid, signal)
    return true
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ESRCH') return false
    // macOS can return EPERM while the leader is exiting, before the exit event arrives.
    if (code === 'EPERM') return child.exitCode === null && child.signalCode === null
    throw new Error(`Cannot send ${signal} to process group ${child.pid}`, { cause: error })
  }
}

export class LocalProcesses {
  private stopping?: Promise<void>

  private children: { child: ChildProcess; closed: Promise<string> }[] = []

  constructor(private signal: AbortSignal) {
    signal.addEventListener('abort', this.abort, { once: true })
  }

  private abort = () => {
    void this.stop().catch((error) => process.stderr.write(`${error}\n`))
  }

  start(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, logPath: string) {
    this.signal.throwIfAborted()
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const log = createWriteStream(logPath, { flags: 'a', mode: 0o600 })
    const logDone = finished(log).catch((error) => {
      process.stderr.write(`Cannot write ${logPath}: ${error.message}\n`)
    })
    const write = (line: string) =>
      !log.destroyed && log.write(`${new Date().toISOString()} ${line}\n`)
    write(`[start] pid=${child.pid} ${command} ${args.join(' ')}`)
    for (const [name, stream] of [
      ['stdout', child.stdout],
      ['stderr', child.stderr],
    ] as const) {
      createInterface({ input: stream }).on('line', (line) => write(`[${name}] ${line}`))
    }
    const exited = new Promise<string>((resolve) => {
      child.once('error', (error) => resolve(error.message))
      child.once('exit', (code, signal) => resolve(signal ?? String(code)))
    })
    const closed = new Promise<string>((resolve) => {
      child.once('close', async () => {
        const result = await exited
        write(`[exit] ${result}`)
        log.end()
        await logDone
        // Retire completed groups before their PIDs can be reused.
        if (!signalGroup(child, 0)) {
          this.children = this.children.filter((entry) => entry.child !== child)
        }
        resolve(result)
      })
    })
    this.children.push({ child, closed })
    return { exited, closed, logPath }
  }

  stop() {
    this.signal.removeEventListener('abort', this.abort)
    this.stopping ??= this.stopGroups()
    return this.stopping
  }

  private async stopGroups() {
    const groups = this.children.map(({ child }) => child)
    for (const pid of groups) signalGroup(pid, 'SIGTERM')
    const deadline = Date.now() + 3000
    while (groups.some((pid) => signalGroup(pid, 0)) && Date.now() < deadline) {
      await delay(50)
    }
    for (const pid of groups) signalGroup(pid, 'SIGKILL')
    await Promise.all(this.children.map(({ closed }) => closed))
    this.children = []
  }
}

export async function runLogged(
  processes: LocalProcesses,
  ...args: Parameters<LocalProcesses['start']>
) {
  const command = processes.start(...args)
  const result = await command.closed
  if (result !== '0') throw new Error(`${args[0]} exited with ${result}. See ${command.logPath}`)
}
