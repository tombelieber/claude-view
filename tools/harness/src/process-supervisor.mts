import {spawn, type ChildProcess} from 'node:child_process';
import {closeSync, mkdirSync, mkdtempSync, openSync, writeSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {parseOptions} from './commands.mts';
import {loadHarnessConfig} from './config.mts';

export function signalGroup(pid: number, signal: NodeJS.Signals | 0, exitCheck: () => boolean): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Invalid process group ID.');
  try {
    return process.kill(process.platform === 'win32' ? pid : -pid, signal);
  } catch (error) {
    const {code} = error as NodeJS.ErrnoException;
    if (code === 'ESRCH' || (code === 'EPERM' && exitCheck())) return false;
    // Darwin returns EPERM when signaling a process group whose members/leader are tearing down.
    if (code === 'EPERM' && process.platform === 'darwin') {
      try {
        return process.kill(pid, signal);
      } catch (inner) {
        const innerCode = (inner as NodeJS.ErrnoException).code;
        if (innerCode === 'ESRCH' || (innerCode === 'EPERM' && exitCheck())) return false;
        throw inner;
      }
    }
    throw error;
  }
}

export function allocatePort(host = '127.0.0.1'): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen({port: 0, host, exclusive: true}, () => {
      const address = server.address();
      server.close(error => {
        if (error) reject(error);
        else if (!address || typeof address === 'string') reject(new Error('Could not allocate a local TCP port.'));
        else resolvePort(address.port);
      });
    });
  });
}

interface LogOptions {
  cwd: string;
  logPath: string;
  env?: NodeJS.ProcessEnv;
  readyPattern?: RegExp;
  readyTimeoutMs?: number;
}

export interface ProcessResult {
  code: number;
  signal: NodeJS.Signals | null;
  error?: Error;
}

export interface LoggedProcess {
  pid: number | undefined;
  ready: Promise<void>;
  exited: Promise<ProcessResult>;
  result: Promise<ProcessResult>;
}

const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

export class LocalProcesses {
  private readonly groups = new Map<ChildProcess, Promise<ProcessResult>>();
  private readonly signal?: AbortSignal;
  private shutdown?: Promise<void>;
  private readonly onAbort = () => { void this.stop().catch(() => {}); };

  constructor(signal?: AbortSignal) {
    this.signal = signal;
    signal?.addEventListener('abort', this.onAbort, {once: true});
  }

  runLogged(command: string, options: LogOptions): LoggedProcess {
    if (this.shutdown || this.signal?.aborted) throw new Error('The process supervisor is stopping.');
    mkdirSync(dirname(options.logPath), {recursive: true});
    const fd = openSync(options.logPath, 'a', 0o600);
    let child;
    try {
      child = spawn(command, {
        cwd: options.cwd, env: options.env, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      closeSync(fd);
      throw error;
    }
    const {promise: ready, resolve: markReady, reject: rejectReady} = Promise.withResolvers<void>();
    const {promise: exit, resolve: markExit} = Promise.withResolvers<ProcessResult>();
    const {promise: result, resolve: finish} = Promise.withResolvers<ProcessResult>();
    void ready.catch(() => {});
    let recentOutput = '';
    let readyTimer: NodeJS.Timeout | undefined;
    let runError: Error | undefined;
    const pattern = options.readyPattern;
    const settleReady = (error?: Error) => {
      clearTimeout(readyTimer);
      if (error) rejectReady(error);
      else markReady();
    };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        try {
          writeSync(fd, chunk);
        } catch (error) {
          runError = error as Error;
          settleReady(runError);
          this.onAbort();
          return;
        }
        if (!pattern) return;
        const candidate = recentOutput + chunk;
        pattern.lastIndex = 0;
        if (pattern.test(candidate)) settleReady();
        recentOutput = candidate.slice(-16384);
      });
    }
    child.once('spawn', () => { if (!pattern) settleReady(); });
    child.once('error', error => {
      runError = error;
      settleReady(error);
      markExit({code: 1, signal: null, error});
    });
    child.once('exit', (code, signal) => {
      settleReady(new Error(`Process exited before readiness (${code ?? signal}); see ${options.logPath}.`));
      markExit({code: runError ? 1 : code ?? 1, signal, error: runError});
    });
    child.once('close', (code, signal) => {
      closeSync(fd);
      finish({code: runError ? 1 : code ?? 1, signal, error: runError});
      try {
        if (!child.pid || !signalGroup(child.pid, 0, () => exited(child))) this.groups.delete(child);
      } catch {
        // Let shutdown report a process group that could not be inspected.
      }
    });
    if (pattern) {
      readyTimer = setTimeout(() => settleReady(new Error(`Readiness timed out; see ${options.logPath}.`)), options.readyTimeoutMs ?? 30000);
      readyTimer.unref();
    }
    this.groups.set(child, result);
    return {pid: child.pid, ready, exited: exit, result};
  }

  stop(graceMs = 750): Promise<void> {
    this.shutdown ??= this.stopGroups(graceMs);
    return this.shutdown;
  }

  private async stopGroups(graceMs: number): Promise<void> {
    this.signal?.removeEventListener('abort', this.onAbort);
    const groups = [...this.groups.entries()];
    const errors: unknown[] = [];
    function send(child: ChildProcess, signal: NodeJS.Signals | 0): boolean {
      if (!child.pid) return false;
      try {
        return signalGroup(child.pid, signal, () => exited(child));
      } catch (error) {
        errors.push(error);
        return false;
      }
    }
    const stopping = groups.filter(([child]) => send(child, 'SIGTERM'));
    if (stopping.length) {
      const deadline = performance.now() + graceMs;
      let alive = stopping;
      while (alive.length && performance.now() < deadline) {
        await wait(Math.min(25, Math.max(1, deadline - performance.now())));
        alive = alive.filter(([child]) => send(child, 0));
      }
      for (const [child] of alive) send(child, 'SIGKILL');
    }
    if (errors.length) throw new AggregateError(errors, 'Could not shut down all supervised process groups.');
    await Promise.all(groups.map(([, result]) => result));
    this.groups.clear();
  }
}

export function processAbort() {
  const controller = new AbortController();
  const interrupt = () => controller.abort(130);
  const terminate = () => controller.abort(143);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  return {
    signal: controller.signal,
    close() {
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', terminate);
    },
  };
}

export async function runDevHarness(root: string, args: string[]): Promise<number> {
  const {values, positionals} = parseOptions(args, {'log-dir': {type: 'string'}, json: {type: 'boolean'}});
  const {devApps} = loadHarnessConfig(root);
  const names = [...new Set(positionals.length ? positionals.flatMap(name => name.split(',')) : Object.keys(devApps))];
  if (!names.length) throw new Error('No dev apps are configured.');
  for (const name of names) {
    if (!/^[\w][\w.-]*$/.test(name) || !Object.hasOwn(devApps, name)) throw new Error(`Unknown dev app: ${name}`);
  }
  const parent = values['log-dir'] ? resolve(root, values['log-dir']) : tmpdir();
  mkdirSync(parent, {recursive: true});
  const logDir = mkdtempSync(join(parent, 'tom-harness-dev-'));
  const abort = processAbort();
  const processes = new LocalProcesses(abort.signal);
  try {
    const ports = new Set<number>();
    const apps = [];
    for (const name of names) {
      if (abort.signal.aborted) return Number(abort.signal.reason);
      const app = devApps[name];
      const host = '127.0.0.1';
      let port = await allocatePort(host);
      while (ports.has(port)) port = await allocatePort(host);
      ports.add(port);
      const log = join(logDir, name + '.log');
      const appDir = join(logDir, name);
      mkdirSync(appDir);
      const child = processes.runLogged(app.cmd, {
        cwd: root, logPath: log, readyPattern: app.readyPattern ? new RegExp(app.readyPattern) : undefined,
        env: {...process.env, [app.portEnv ?? 'PORT']: String(port), TOM_HARNESS_RUN_DIR: appDir},
      });
      apps.push({name, port, log, url: `http://${host}:${port}`, child});
    }
    const firstExit = Promise.race(apps.map(({child}) => child.exited));
    await Promise.race([
      Promise.all(apps.map(({child}) => child.ready)),
      firstExit.then(result => { throw result.error ?? new Error(`A dev process exited during startup; see ${logDir}.`); }),
    ]);
    const details = apps.map(({child, ...app}) => ({...app, pid: child.pid}));
    if (values.json) console.log(JSON.stringify({logDir, apps: details}));
    else for (const app of details) console.log(`${app.name}: ${app.url} (log: ${app.log})`);
    const result = await firstExit;
    return abort.signal.aborted ? Number(abort.signal.reason) : result.code;
  } catch (error) {
    if (abort.signal.aborted) return Number(abort.signal.reason);
    throw error;
  } finally {
    abort.close();
    await processes.stop();
  }
}
