import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {checkedPath, readJsonc} from '../paths.mts';
import {readPackage} from '../project.mts';
import {exceptionIds, type DependencyExceptionEntry, type HarnessViolation, type LintContext} from './types.mts';

function npmSpecifier(spec: string): [string, string] | undefined {
  const match = /^npm:((?:@[^/@]+\/)?[^/@]+)(?:@([^/]+))?(?:\/.*)?$/.exec(spec);
  return match ? [match[1], match[2] ?? '*'] : undefined;
}

export function checkDepParity({root, config, archRatchet}: LintContext): HarnessViolation[] {
  const rawDeps = archRatchet.dependencyExceptions;
  const isStructuredList = Array.isArray(rawDeps) && rawDeps.some(entry => typeof entry === 'object' && entry !== null);
  const structured = isStructuredList ? (rawDeps as DependencyExceptionEntry[]) : [];
  const usedStructured = new Set<DependencyExceptionEntry>();
  const waived = isStructuredList ? new Set<string>() : exceptionIds(rawDeps as string[] | Record<string, string> | undefined);
  const used = new Set<string>();
  const first = new Map<string, {version: string; file: string}>();
  const violations: HarnessViolation[] = [];
  const workspaceNames = new Set(config.workspaces.map(dir => readPackage(root, dir).name));
  function compare(name: string, version: string, file: string): void {
    if (workspaceNames.has(name)) return;
    const normalizedFile = file === './package.json' ? 'package.json' : file;
    const prior = first.get(name);
    if (!prior) first.set(name, {version, file: normalizedFile});
    else if (version !== prior.version) {
      const exact = structured.find(e => e.package === name && (!e.file || e.file === normalizedFile) && (!e.version || e.version === version) && (!e.against || e.against === prior.version));
      if (exact) usedStructured.add(exact);
      else if (waived.has(name)) used.add(name);
      else violations.push({
        rule: 'dep-parity', file: normalizedFile, message: `${name}@${version} differs from ${name}@${prior.version} in ${prior.file}.`,
        fix: 'Align the dependency declarations or record an architecture exception.',
      });
    }
  }
  for (const dir of ['.', ...config.workspaces]) {
    const pkg = readPackage(root, dir);
    const groups = config.depParity.includePeerDependencies
      ? [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies]
      : [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies];
    for (const group of groups) {
      for (const [name, value] of Object.entries(group ?? {})) {
        const npm = npmSpecifier(value);
        if (npm) compare(...npm, join(dir, 'package.json'));
        else compare(name, value, join(dir, 'package.json'));
      }
    }
  }
  const deno = config.depParity.denoConfig;
  if (deno && existsSync(checkedPath(root, deno))) {
    type Imports = Record<string, string>;
    const {imports, scopes} = readJsonc<{imports?: Imports; scopes?: Record<string, Imports>}>(join(root, deno));
    for (const entries of [imports ?? {}, ...Object.values(scopes ?? {})]) {
      for (const spec of Object.values(entries)) {
        const npm = npmSpecifier(spec);
        if (npm) compare(...npm, deno);
      }
    }
  }
  for (const name of waived) {
    if (!used.has(name)) violations.push({
      rule: 'dep-parity', file: config.archRatchetFile, message: `Unused dependency exception for ${name}.`,
      fix: 'Remove the stale dependency exception.',
    });
  }
  for (const entry of structured) {
    if (!usedStructured.has(entry)) violations.push({
      rule: 'dep-parity', file: config.archRatchetFile,
      message: `Unused dependency exception for ${entry.package}${entry.file ? ` in ${entry.file}` : ''}.`,
      fix: 'Remove the stale dependency exception.',
    });
  }
  return violations;
}
