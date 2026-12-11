import {
  type ProcessResult,
  processAbort,
  LocalProcesses as Supervisor,
} from './harness/src/process-supervisor.mts'

export { allocatePort } from './harness/src/process-supervisor.mts'

export function localSignals() {
  const abort = processAbort()
  return { signal: abort.signal, dispose: abort.close }
}

// The supervisor accepts a shell command. Quote every argument and replace the
// shell with the child so argv, exit status and the process group stay intact.
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
const status = (result: ProcessResult) =>
  result.error?.message ?? result.signal ?? String(result.code)

export class LocalProcesses {
  private readonly supervisor: Supervisor
  private readonly sharedEnv?: NodeJS.ProcessEnv

  constructor(signal: AbortSignal, sharedEnv?: NodeJS.ProcessEnv) {
    this.supervisor = new Supervisor(signal)
    this.sharedEnv = sharedEnv
  }

  start(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, logPath: string) {
    const argv = [command, ...args].map(shellQuote).join(' ')
    const child = this.supervisor.runLogged(`exec ${argv}`, {
      cwd,
      env: { ...env, ...this.sharedEnv },
      logPath,
    })
    return { exited: child.exited.then(status), closed: child.result.then(status), logPath }
  }

  stop() {
    return this.supervisor.stop()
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
