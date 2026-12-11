import {existsSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import type {HarnessConfig} from '../config.mts';
import {matchesPath} from '../paths.mts';
import type {HarnessViolation, LintContext} from './types.mts';

export const hookFiles = ['.githooks/pre-commit', '.githooks/pre-push'];

export function executableHook(root: string, file: string): boolean {
  const stat = statSync(join(root, file), {throwIfNoEntry: false});
  return Boolean(stat?.isFile() && (stat.mode & 0o111));
}

export function cloudWorkflows(root: string): string[] {
  const dir = join(root, '.github/workflows');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, {withFileTypes: true})
    .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && /\.ya?ml$/i.test(entry.name))
    .map(entry => entry.name).sort();
}

export function disallowedWorkflows(root: string, config: HarnessConfig): string[] {
  return config.disallowCloudCi ? cloudWorkflows(root).filter(file => !config.allowedCloudWorkflows.some(
    pattern => matchesPath(file, pattern) || matchesPath(`.github/workflows/${file}`, pattern),
  )) : [];
}

export function checkLocalCi({root, config}: LintContext): HarnessViolation[] {
  const workflows = disallowedWorkflows(root, config).map(file => ({
    rule: 'local-ci-policy', file: `.github/workflows/${file}`, message: 'Cloud CI workflow found in a local-first repository.',
    fix: 'Move verification to Git hooks or allow the workflow in allowedCloudWorkflows.',
  }));
  const hooks = hookFiles.filter(file => existsSync(join(root, file)) && !executableHook(root, file)).map(file => ({
    rule: 'local-ci-policy', file, message: 'Git hook is not executable.',
    fix: `Run chmod +x ${file}.`,
  }));
  return [...workflows, ...hooks];
}
