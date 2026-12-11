import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {cpus, tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {integerOption, namedCommand, parseOptions} from './commands.mts';
import type {HarnessConfig} from './config.mts';
import {recordPerfSample} from './perf.mts';
import {LocalProcesses, processAbort} from './process-supervisor.mts';

export interface ShardPlan {
  list: boolean;
  json: boolean;
  concurrency: number;
  staggerMs: number;
  shards: {name: string; commands: string[]}[];
  config: HarnessConfig;
}

export interface ShardRun {
  exitCode: number;
  logDir: string;
  results: {name: string; code: number; log: string; durationSec: number}[];
}

export function planShards(args: string[], config: HarnessConfig): ShardPlan {
  const {values, positionals} = parseOptions(args, {
    list: {type: 'boolean'}, shard: {type: 'string'}, concurrency: {type: 'string'}, 'stagger-ms': {type: 'string'}, json: {type: 'boolean'},
  });
  if (positionals.length) throw new Error('Usage: tom-harness shards [--list] [--shard name1,name2] [--concurrency N] [--stagger-ms N] [--json]');
  const names = [...new Set(values.shard !== undefined ? values.shard.split(',').map(name => name.trim()) : Object.keys(config.shards))];
  const shards = names.map(name => {
    if (!/^[\w][\w.-]*$/.test(name) || !Object.hasOwn(config.shards, name)) throw new Error(`Unknown shard: "${name}".`);
    const commands = config.shards[name];
    if (!commands.length || commands.some(command => !command.trim())) throw new Error(`Shard "${name}" has no runnable commands.`);
    return {name, commands};
  });
  return {
    list: Boolean(values.list), json: Boolean(values.json), shards, config,
    concurrency: integerOption(values.concurrency, config.shardConcurrency ?? Math.min(8, Math.max(1, cpus().length)), '--concurrency', 1),
    staggerMs: integerOption(values['stagger-ms'], 200, '--stagger-ms', 0),
  };
}

export async function runShards(root: string, plan: ShardPlan): Promise<ShardRun> {
  if (plan.list || !plan.shards.length) return {exitCode: 0, logDir: '', results: []};
  const start = performance.now();
  const logDir = mkdtempSync(join(tmpdir(), 'tom-harness-shards-'));
  const abort = processAbort();
  const processes = new LocalProcesses(abort.signal);
  const results: ShardRun['results'] = [];
  let cursor = 0;
  let nextStart = start;
  async function worker(): Promise<void> {
    while (!abort.signal.aborted && cursor < plan.shards.length) {
      const index = cursor++;
      const shard = plan.shards[index];
      const now = performance.now();
      const delay = Math.max(nextStart - now, 0);
      nextStart = now + delay + plan.staggerMs;
      if (delay) await wait(delay, undefined, {signal: abort.signal}).catch(error => {
        if (!abort.signal.aborted) throw error;
      });
      if (abort.signal.aborted) return;
      const started = performance.now();
      const dir = join(logDir, shard.name);
      mkdirSync(dir);
      const scratch = mkdtempSync(join(dir, 'state-'));
      const log = join(dir, 'output.log');
      let code = 0;
      try {
        const env = {...process.env, HOME: join(scratch, 'home'), TMPDIR: join(scratch, 'tmp')};
        mkdirSync(env.HOME);
        mkdirSync(env.TMPDIR);
        for (const command of shard.commands) {
          if (abort.signal.aborted) break;
          const child = processes.runLogged(namedCommand(root, command, plan.config), {cwd: root, logPath: log, env});
          code = (await child.result).code;
          if (code) break;
        }
      } finally {
        rmSync(scratch, {recursive: true, force: true});
      }
      results[index] = {name: shard.name, code, log, durationSec: (performance.now() - started) / 1000};
    }
  }
  let exitCode = 1;
  let result: ShardRun | undefined;
  let primaryError: unknown;
  let stopError: unknown;
  try {
    const settled = await Promise.allSettled(Array.from({length: Math.min(plan.concurrency, plan.shards.length)}, worker));
    const failures = settled.flatMap(entry => entry.status === 'rejected' ? [entry.reason] : []);
    if (failures.length) throw new AggregateError(failures, `Shard execution failed; see ${logDir}.`);
    exitCode = abort.signal.aborted ? Number(abort.signal.reason) : results.find(entry => entry.code !== 0)?.code ?? 0;
    result = {exitCode, logDir, results: results.filter(Boolean)};
  } catch (error) {
    primaryError = error;
  } finally {
    abort.close();
    try {
      await processes.stop();
    } catch (error) {
      exitCode = 1;
      stopError = error;
    }
    recordPerfSample({
      repo: plan.config.name, cmd: 'shards', durationSec: (performance.now() - start) / 1000,
      budgetSec: plan.config.budgets.e2eTotalSec, ok: exitCode === 0,
    }, root);
  }
  if (primaryError !== undefined) throw primaryError;
  if (stopError !== undefined) throw stopError;
  return result!;
}
