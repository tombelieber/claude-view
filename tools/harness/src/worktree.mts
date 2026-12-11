import {existsSync} from 'node:fs';
import {basename, dirname, join, resolve} from 'node:path';
import {execute, parseOptions} from './commands.mts';
import {loadHarnessConfig} from './config.mts';

export interface WorktreePlan {
  branch: string;
  baseRef: string;
  targetDir: string;
  existing: boolean;
  dryRun: boolean;
  json: boolean;
  skipInstall: boolean;
  packageManager: 'npm' | 'bun';
  gitArgs: string[];
  installCommand: string[] | null;
}

function installPlan(root: string, skipInstall: boolean): Pick<WorktreePlan, 'packageManager' | 'installCommand'> {
  const packageManager = loadHarnessConfig(root).packageManager === 'bun' ? 'bun' : 'npm';
  const args = packageManager === 'bun' ? ['install', '--frozen-lockfile'] : ['ci', '--prefer-offline', '--no-audit', '--no-fund'];
  return {packageManager, installCommand: skipInstall ? null : [packageManager, ...args]};
}

export function planWorktree(args: string[], root = process.cwd()): WorktreePlan {
  const {values, positionals: [branch, positionalBase, ...extra]} = parseOptions(args, {
    dir: {type: 'string'}, base: {type: 'string'}, existing: {type: 'boolean'}, 'dry-run': {type: 'boolean'},
    json: {type: 'boolean'}, 'no-install': {type: 'boolean'},
  });
  if (!branch || extra.length || (positionalBase && values.base) || (values.existing && (positionalBase || values.base))) {
    throw new Error('Usage: tom-harness worktree <branch> [base] [--dir <path>] [--existing] [--dry-run] [--json] [--no-install]');
  }
  const baseRef = positionalBase ?? values.base ?? 'HEAD';
  const existing = Boolean(values.existing);
  const skipInstall = Boolean(values['no-install']);
  const baseDir = resolve(root);
  const slug = branch.replace(/[^\w.-]+/g, '-');
  const targetDir = values.dir ? resolve(baseDir, values.dir) : join(dirname(baseDir), `${basename(baseDir)}-${slug}`);
  const gitArgs = existing ? ['worktree', 'add', '--', targetDir, branch]
    : ['worktree', 'add', '-b', branch, '--', targetDir, baseRef];
  return {
    branch, baseRef, targetDir, existing, skipInstall, gitArgs, dryRun: Boolean(values['dry-run']), json: Boolean(values.json),
    ...installPlan(baseDir, skipInstall),
  };
}

export function createWorktree(args: string[], root = process.cwd()): WorktreePlan {
  const plan = planWorktree(args, root);
  execute('git', ['check-ref-format', '--branch', plan.branch], root, true);
  if (plan.dryRun) return plan;
  execute('git', plan.gitArgs, root, plan.json);
  Object.assign(plan, installPlan(plan.targetDir, plan.skipInstall));
  if (existsSync(join(plan.targetDir, '.githooks'))) execute('git', ['config', 'core.hooksPath', '.githooks'], plan.targetDir, true);
  if (plan.installCommand) {
    const [manager, ...command] = plan.installCommand;
    try {
      execute(manager, command, plan.targetDir, plan.json);
    } catch (error) {
      throw new Error(`Worktree exists at ${plan.targetDir}, but dependency installation failed: ${(error as Error).message}`, {cause: error});
    }
  }
  return plan;
}
