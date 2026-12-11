import {lintRepositoryAsync, type LintResult} from './checks.mts';
import {shell} from './commands.mts';
import {loadHarnessConfig} from './config.mts';
import {recordPerfSample} from './perf.mts';
import {computeFingerprint, invalidateReceipt, readValidReceipt, writeReceipt} from './receipt.mts';

export function printLint(result: LintResult, seconds: number, toStderr = false): number {
  if (result.violations.length) {
    for (const v of result.violations) console.error(`[${v.rule}] ${v.file}: ${v.message} (${v.fix})`);
    return 1;
  }
  const message = `[tom-harness] lint passed (${result.filesChecked} files, 0 violations, ${seconds.toFixed(2)}s)`;
  if (toStderr) console.error(message);
  else console.log(message);
  return 0;
}

export async function runCheck(root: string, allowCached = false): Promise<number> {
  const config = loadHarnessConfig(root);
  const start = performance.now();
  const elapsed = (since: number) => (performance.now() - since) / 1000;
  const record = (cmd: string, durationSec: number, ok: boolean, budgetSec?: number, cached?: boolean) =>
    recordPerfSample({repo: config.name, cmd, durationSec, ok, budgetSec, cached}, root);
  const hit = allowCached ? readValidReceipt(root) : null;
  if (hit) {
    console.log(`[tom-harness] Reusing verified receipt for ${hit.head.slice(0, 12)} (${hit.durationSec.toFixed(2)}s).`);
    record('check', elapsed(start), true, undefined, true);
    return 0;
  }
  invalidateReceipt(root);
  let fingerprint: string | undefined;
  try { fingerprint = computeFingerprint(root); } catch {}
  let ok = false;
  try {
    const t0 = performance.now();
    const result = await lintRepositoryAsync(root, config);
    const lintSec = elapsed(t0);
    const lintStatus = printLint(result, lintSec);
    record('lint', lintSec, lintStatus === 0, config.budgets.checkFastSec);
    if (lintStatus) return lintStatus;
    for (const [label, command, budget] of [
      ['typecheck', config.commands.typecheck, config.budgets.typecheckSec],
      ['test', config.commands.test, config.budgets.unitTestsSec],
    ] as const) {
      if (!command) continue;
      const before = performance.now();
      const status = shell(command, root);
      record(label, elapsed(before), status === 0, budget);
      if (status !== 0) return status;
    }
    if (fingerprint !== undefined && fingerprint !== computeFingerprint(root)) {
      console.error('[tom-harness] Repository inputs changed during verification. Run check again.');
      return 1;
    }
    const duration = elapsed(start);
    const cached = fingerprint !== undefined && writeReceipt(root, duration, fingerprint);
    console.log(`[tom-harness] check passed in ${duration.toFixed(2)}s.${cached ? '' : ' Receipt unavailable.'}`);
    ok = true;
    return 0;
  } finally {
    record('check', elapsed(start), ok);
  }
}
