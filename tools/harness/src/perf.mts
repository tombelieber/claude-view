import {execFileSync} from 'node:child_process';
import {appendFileSync, existsSync, mkdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';

export interface PerfSample {
  ts: string;
  repo: string;
  branch: string;
  head: string;
  cmd: string;
  durationSec: number;
  budgetSec?: number;
  ok: boolean;
  cached?: boolean;
}

export function resolveGitCommonDir(root: string): string {
  try {
    const out = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (out) return resolve(root, out);
  } catch {}
  return existsSync(join(root, '.git')) ? join(root, '.git') : join(root, '.artifacts');
}

export function perfLogPath(root: string): string {
  return join(resolveGitCommonDir(root), 'tom-harness-perf.jsonl');
}

export function recordPerfSample(sample: Omit<PerfSample, 'ts' | 'branch' | 'head'>, root: string): void {
  try {
    const path = perfLogPath(root);
    if (!existsSync(dirname(path))) mkdirSync(dirname(path), {recursive: true});
    const read = (args: string[]) => {
      try {
        return execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
      } catch {
        return '';
      }
    };
    const entry: PerfSample = {
      ts: new Date().toISOString(),
      branch: read(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
      head: read(['rev-parse', '--short', 'HEAD']) || 'uncommitted',
      ...sample,
      durationSec: Number(sample.durationSec.toFixed(2)),
    };
    appendFileSync(path, JSON.stringify(entry) + '\n', 'utf8');
  } catch {}
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

export function summarizePerf(root: string): {samples: number; rows: {cmd: string; runs: number; p50: number; p95: number; max: number; budget?: number}[]} {
  const path = perfLogPath(root);
  if (!existsSync(path)) return {samples: 0, rows: []};
  const parsed = readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap(line => {
      try {
        return [JSON.parse(line) as PerfSample];
      } catch {
        return [];
      }
    });
  const byCmd = new Map<string, PerfSample[]>();
  for (const s of parsed) {
    const list = byCmd.get(s.cmd) ?? [];
    list.push(s);
    byCmd.set(s.cmd, list);
  }
  const rows = [...byCmd.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([cmd, list]) => {
      const vals = list.filter(s => !s.cached).map(s => s.durationSec).sort((a, b) => a - b);
      const sorted = vals.length ? vals : list.map(s => s.durationSec).sort((a, b) => a - b);
      return {
        cmd,
        runs: list.length,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        max: sorted.at(-1) ?? 0,
        budget: list.find(s => typeof s.budgetSec === 'number')?.budgetSec,
      };
    });
  return {samples: parsed.length, rows};
}
