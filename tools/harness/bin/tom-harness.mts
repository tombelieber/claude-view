#!/usr/bin/env node
import {existsSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {runAffected} from '../src/affected.mts';
import {auditRepository} from '../src/audit.mts';
import {lintRepositoryAsync} from '../src/checks.mts';
import {parseOptions} from '../src/commands.mts';
import {loadHarnessConfig} from '../src/config.mts';
import {installHooks} from '../src/hooks.mts';
import {scanPrivacy} from '../src/lint/privacy-safety.mts';
import {perfLogPath, summarizePerf} from '../src/perf.mts';
import {runDevHarness} from '../src/process-supervisor.mts';
import {engineRoot} from '../src/project.mts';
import {runReleaseProof, runSafePush} from '../src/release.mts';
import {scaffoldProject} from '../src/scaffold.mts';
import {planShards, runShards} from '../src/shards.mts';
import {syncAllRepos, syncHarnessToRepo} from '../src/sync.mts';
import {printLint, runCheck} from '../src/verified-check.mts';
import {createWorktree} from '../src/worktree.mts';

const commands = 'init, hooks, lint, check, affected, worktree, dev, shards, perf, audit, privacy, release-proof, safe-push, sync, scaffold';
const printJson = (value: unknown) => console.log(JSON.stringify(value, null, 2));

async function runLint(root: string, json = false, toStderr = false): Promise<number> {
  const start = performance.now();
  const result = await lintRepositoryAsync(root);
  if (!json) return printLint(result, (performance.now() - start) / 1000, toStderr);
  printJson(result);
  return Number(result.violations.length > 0);
}

function initialize(root: string): void {
  const path = join(root, 'harness.config.json');
  if (existsSync(path)) {
    console.log(`harness.config.json already exists at ${path}`);
    return;
  }
  const config = loadHarnessConfig(root);
  const template = {
    name: config.name, packageManager: 'auto', sourceRoots: config.sourceRoots, webCssDirs: config.webCssDirs,
    ...(config.motionCss ? {motionCss: config.motionCss} : {}),
    maxLines: config.maxLines, disallowCloudCi: config.disallowCloudCi, budgets: config.budgets,
  };
  writeFileSync(path, JSON.stringify(template, null, 2) + '\n', {flag: 'wx'});
  console.log(`Initialized ${path}`);
}

async function main(command: string, args: string[]): Promise<number> {
  const cwd = process.cwd();
  switch (command) {
    case 'help':
    case '--help':
    case '-h':
      console.log(`Usage: tom-harness <command> [options]\nCommands: ${commands}`);
      return 0;
    case 'affected':
      return runAffected(cwd, args, () => runLint(cwd, false, args.includes('--json')));
    case 'dev':
      return runDevHarness(cwd, args);
    case 'shards': {
      const plan = planShards(args, loadHarnessConfig(cwd));
      if (plan.list) {
        if (plan.json) printJson({shards: plan.shards, concurrency: plan.concurrency, staggerMs: plan.staggerMs});
        else for (const shard of plan.shards) console.log(shard.name);
        return 0;
      }
      const result = await runShards(cwd, plan);
      if (plan.json) printJson(result);
      else if (!result.results.length) console.log('No shards configured.');
      else for (const shard of result.results) console.log(`[${shard.code ? 'FAIL' : 'PASS'}] ${shard.name} (${shard.log})`);
      return result.exitCode;
    }
    case 'worktree': {
      const plan = createWorktree(args, cwd);
      if (plan.json) printJson(plan);
      else console.log(`${plan.dryRun ? '[dry-run] ' : ''}Worktree ${plan.branch}: ${plan.targetDir}`);
      return 0;
    }
    case 'safe-push': {
      const plan = runSafePush(cwd, args);
      console.log(`${plan.dryRun ? '[dry-run] Would push' : 'Verified push of'} ${plan.refspec} to ${plan.remote}`);
      if (plan.backupTag) console.log(`Backup tag: ${plan.backupTag}`);
      return 0;
    }
    case 'sync': {
      const {values, positionals} = parseOptions(args, {all: {type: 'boolean'}, 'no-register': {type: 'boolean'}});
      if (positionals.length > 1 || (values.all && positionals.length)) throw new Error('Usage: tom-harness sync [repo | --all]');
      const engine = engineRoot(import.meta.url);
      if (values.all) {
        const results = syncAllRepos(engine);
        printJson(results);
        return Number(results.some(result => result.error));
      }
      const target = resolve(positionals[0] ?? cwd);
      const manifest = syncHarnessToRepo(engine, target, {register: !values['no-register']});
      console.log(`Synced harness ${manifest.version} to ${target} (${Object.keys(manifest.files).length} files).`);
      return 0;
    }
    case 'scaffold': {
      const {positionals} = parseOptions(args, {});
      if (positionals.length !== 1) throw new Error('Usage: tom-harness scaffold <target-dir>');
      const dest = scaffoldProject(positionals[0]);
      console.log(`Scaffolded PWA + Cloudflare starter at ${dest}`);
      console.log(`Next:\n  cd ${dest}\n  npm install --prefer-offline && npm run build:web && npm run check`);
      return 0;
    }
  }

  const {values, positionals} = parseOptions(args, {
    json: {type: 'boolean'}, 'allow-cached': {type: 'boolean'}, preserve: {type: 'boolean'},
  });
  if (positionals.length > 1) throw new Error(`Usage: tom-harness ${command} [repo-path]`);
  const root = resolve(positionals[0] ?? cwd);
  switch (command) {
    case 'init':
      initialize(root);
      return 0;
    case 'hooks':
      installHooks(root, {preserve: values.preserve ?? true});
      console.log('Installed executable local Git hooks.');
      return 0;
    case 'lint':
      return runLint(root, values.json);
    case 'check':
      return runCheck(root, values['allow-cached']);
    case 'privacy': {
      const violations = scanPrivacy(root);
      if (values.json) printJson({violations});
      else if (violations.length) for (const v of violations) console.error(`[${v.rule}] ${v.file}: ${v.message}`);
      else console.log('[tom-harness] privacy passed (0 violations)');
      return Number(violations.length > 0);
    }
    case 'perf': {
      const {samples, rows} = summarizePerf(root);
      if (values.json) printJson({path: perfLogPath(root), samples, rows});
      else {
        console.log(`Log file: ${perfLogPath(root)} (${samples} samples)`);
        for (const r of rows) {
          console.log(`  ${r.cmd.padEnd(14)} runs=${r.runs} P50=${r.p50.toFixed(2)}s P95=${r.p95.toFixed(2)}s Max=${r.max.toFixed(2)}s${r.budget ? ` (budget ${r.budget}s)` : ''}`);
        }
      }
      return 0;
    }
    case 'audit': {
      const report = auditRepository(root);
      if (values.json) printJson(report);
      else {
        console.log(`=== @tomtang/harness Audit: ${report.repo} (${report.score}/${report.maxScore}) ===`);
        for (const c of report.checks) console.log(`  [${c.passed ? 'PASS' : 'MISS'}] ${c.pillar}: ${c.detail}`);
        console.log(`Recommended next migration step: ${report.recommendedLevel}`);
      }
      return 0;
    }
    case 'release-proof': {
      const result = runReleaseProof(root);
      if (values.json) printJson(result);
      else console.log(`Release proof passed (${result.verified.length} verified artifact(s)${result.packageFile ? `, installed ${result.packageFile}` : ''}).`);
      return 0;
    }
    default:
      throw new Error(`Unknown command "${command}". Run tom-harness --help.`);
  }
}

try {
  process.exitCode = await main(process.argv[2] ?? 'help', process.argv.slice(3));
} catch (error) {
  console.error(`[tom-harness] ${(error as Error).message}`);
  process.exitCode = 1;
}
