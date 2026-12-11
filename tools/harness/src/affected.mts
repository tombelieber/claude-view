import {namedCommand, parseOptions, shell} from './commands.mts';
import {loadHarnessConfig, type HarnessConfig} from './config.mts';
import {git, nulPaths, tryGit} from './git.mts';
import {matchesPath} from './paths.mts';
import {planShards, runShards} from './shards.mts';

export interface AffectedPlan {
  files: string[];
  checks: string[];
  shards: string[];
  fullRecommended: boolean;
}

function defaultBase(root: string): string {
  for (const ref of ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master']) {
    if (tryGit(root, ['rev-parse', '--verify', '--quiet', ref])) return ref;
  }
  return 'HEAD';
}

export function computeAffected(root: string, config: HarnessConfig = loadHarnessConfig(root), baseRef?: string): AffectedPlan {
  const resolveCommit = (ref: string) => git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
  const head = tryGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  const base = baseRef !== undefined || head ? resolveCommit(baseRef ?? defaultBase(root)) : undefined;
  if (base && !head) throw new Error('Cannot compare a base ref in a repository without HEAD.');
  const diff = ['diff', '--name-only', '--no-renames', '-z'];
  const files = [...new Set([
    ...(base ? nulPaths(git(root, [...diff, `${base}...HEAD`, '--'])) : []),
    ...nulPaths(git(root, [...diff, '--cached', '--'])),
    ...nulPaths(git(root, [...diff, '--'])),
    ...nulPaths(git(root, ['ls-files', '-z', '--others', '--exclude-standard'])),
  ])].sort();
  const plan: AffectedPlan = {files, checks: [], shards: [], fullRecommended: false};
  const checks = new Set<string>();
  const selectedShards = new Set<string>();
  const allShards = Object.keys(config.shards);
  const standardChecks = ['lint', 'typecheck', 'test'];
  for (const file of files) {
    const matches = config.affectedRoutes.filter(route => matchesPath(file, route.pattern));
    if (matches.length) {
      for (const route of matches) {
        for (const check of route.checks ?? []) checks.add(check);
        for (const shard of route.shards ?? []) selectedShards.add(shard);
      }
    } else if (/\.(?:md|mdx|rst)$/i.test(file)) {
      checks.add('lint');
    } else if (config.affectedRoutes.length === 0 && /\.(?:[cm]?[jt]sx?|css|rs|py|swift|kt)$/i.test(file) &&
      !/^(?:\.|tools\/harness\/)|(?:^|\/)(?:tsconfig[^/]*|bunfig)\.[^/]+$/.test(file)) {
      for (const check of standardChecks) checks.add(check);
      for (const shard of allShards) selectedShards.add(shard);
    } else {
      plan.fullRecommended = true;
    }
  }
  if (plan.fullRecommended) {
    for (const check of standardChecks) checks.add(check);
    for (const shard of allShards) selectedShards.add(shard);
  }
  plan.checks = [...checks];
  plan.shards = [...selectedShards];
  return plan;
}

export async function runAffected(root: string, args: string[], runLint: () => Promise<number>): Promise<number> {
  const {values, positionals} = parseOptions(args, {
    base: {type: 'string'}, e2e: {type: 'boolean'}, run: {type: 'boolean'}, json: {type: 'boolean'},
  });
  if (positionals.length) throw new Error('Usage: tom-harness affected [--base <ref>] [--e2e] [--run] [--json]');
  const config = loadHarnessConfig(root);
  const plan = computeAffected(root, config, values.base);
  const e2e = Boolean(values.e2e && plan.files.length && !plan.shards.length && config.commands.e2e &&
    (plan.fullRecommended || plan.checks.some(check => check !== 'lint')));
  if (e2e && !plan.checks.includes('e2e')) plan.checks.push('e2e');
  if (values.json) console.log(JSON.stringify(plan, null, 2));
  else {
    console.log(`${plan.files.length} changed file(s), checks: ${plan.checks.join(', ') || 'none'}; E2E shards: ${plan.shards.join(', ') || 'none'}`);
    if (plan.fullRecommended) console.log('Full verification recommended for changes without a dedicated route.');
  }
  if (!values.run) return 0;
  // Keep JSON reports on stdout; child process output belongs on stderr in JSON mode.
  for (const check of plan.checks) {
    if (check === 'lint') {
      const status = await runLint();
      if (status !== 0) return status;
      continue;
    }
    const command = Object.hasOwn(config.commands, check)
      ? config.commands[check as keyof typeof config.commands]
      : namedCommand(root, check, config);
    if (!command) continue;
    const status = shell(values.json ? `( ${command}\n) >&2` : command, root);
    if (status !== 0) return status;
  }
  if (values.e2e && plan.shards.length) {
    const shardPlan = planShards(['--shard', plan.shards.join(',')], config);
    const result = await runShards(root, shardPlan);
    console.error(`E2E logs: ${result.logDir}`);
    return result.exitCode;
  }
  return 0;
}
