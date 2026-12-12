import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {loadHarnessConfig} from './config.mts';
import {tryGit} from './git.mts';
import {runtimeInputs, version} from './inputs.mts';
import {readValidReceipt} from './receipt.mts';

export function diagnose(root: string) {
  const config = loadHarnessConfig(root);
  const issues: string[] = [];
  const head = tryGit(root, ['rev-parse', '--verify', 'HEAD'])?.trim();
  if (!head) issues.push('Create an initial Git commit to enable verification receipts.');
  if (!config.commands.test && !config.commands.typecheck) {
    issues.push('Only lint is enabled. Add a test or typecheck script to package.json.');
  }
  try { runtimeInputs(root, config); } catch (error) {
    issues.push((error as Error).message + ' Check cache.files, cache.tools and PATH.');
  }
  const receipt = readValidReceipt(root);
  return {version, head, packageManager: config.packageManager, configured: existsSync(join(root, 'harness.config.json')),
    checks: ['lint', ...(['typecheck', 'test'] as const).filter(key => config.commands[key])],
    receipt: receipt ? {head: receipt.head, checks: receipt.checks, createdAtMs: receipt.createdAtMs} : null, issues};
}
