import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {loadHarnessConfig} from './config.mts';
import {tryGit} from './git.mts';
import {checkAsyncMotion} from './lint/async-motion.mts';
import {createLintContext} from './lint/files.mts';
import {cloudWorkflows, disallowedWorkflows, executableHook, hookFiles} from './lint/local-ci.mts';
import {checkMobileOverflow} from './lint/mobile-overflow.mts';
import {checkPwaSocialMeta} from './lint/pwa-social-meta.mts';
import {checkSupplyChain} from './lint/supply-chain.mts';
import {readPackage} from './project.mts';

export interface AuditReport {
  repo: string;
  score: number;
  maxScore: number;
  checks: {pillar: string; passed: boolean; detail: string}[];
  recommendedLevel: 'Level 1 (Hooks + Speed Budgets)' | 'Level 2 (Diff Router + Receipts)' | 'Level 3 (UI/PWA Guards)' | 'Level 4 (Typed Config + Release Gates)' | 'SOTA Complete';
}

export function auditRepository(root: string): AuditReport {
  const has = (path: string) => existsSync(join(root, path));
  const config = loadHarnessConfig(root);
  const scripts = readPackage(root).scripts ?? {};
  const script = (...names: string[]) => names.some(name => Boolean(scripts[name]));
  const ctx = createLintContext(root, config);
  const typed = config.typedConfigs;
  const hooks = hookFiles.every(file => executableHook(root, file));
  const hookPath = hooks ? tryGit(root, ['config', '--get', 'core.hooksPath'])?.trim() : undefined;
  const css = ctx.cssFiles.length > 0;
  const cssFindings = css ? [...checkMobileOverflow(ctx), ...checkAsyncMotion(ctx)] : [];
  const workflowCount = cloudWorkflows(root).length;
  const blockedWorkflows = disallowedWorkflows(root, config);
  const supplyFindings = config.supplyChain.enabled ? checkSupplyChain(ctx) : [];
  const privacy = Boolean(config.privacy.enabled || config.supplyChain.enabled || script('privacy', 'release-proof'));
  const checks: AuditReport['checks'] = [];
  function add(pillar: string, passed: boolean, observed: string, missing: string): void {
    checks.push({pillar: `${checks.length + 1}. ${pillar}`, passed, detail: passed ? observed : missing});
  }
  const portable = has('harness.config.json') || has('tools/arch-lint.mts');
  add('Portable Harness Config & Ratchet', portable,
    has('harness.config.json') ? `harness.config.json, ${config.maxLines}-line default cap` : 'Legacy architecture lint present',
    'Missing portable harness config or architecture lint');
  add('Local-First Git Hooks', hooks,
    hookPath === '.githooks' ? 'Both executable hooks configured in Git' : 'Both hook files executable; activate with tom-harness hooks',
    'Missing executable pre-commit or pre-push hook');
  const budgets = has(config.harnessBudget.budgetsFile ?? 'tools/speed-budgets.json') ||
    script('perf', 'perf:stats') || has('harness.config.json');
  add('Speed Budgets & Telemetry', budgets,
    `Fast check budget ${config.budgets.checkFastSec}s; perf writes local samples`, 'Missing harness speed budget or perf script');
  add('Diff-Aware Router', config.affectedRoutes.length > 0 || script('verify:affected', 'affected') || has('tools/verify-affected.mts'),
    'Affected verification routes or entry point present', 'Missing affected verification entry point or routes');
  add('Worktree Isolation', script('worktree:new', 'worktree') || has('tools/worktree-new.mts') || Object.keys(config.devApps).length > 0,
    'Isolated worktree or dev entry point present', 'Missing isolated worktree or dev entry point');
  const social = config.pwaSocialMeta.enabled ? checkPwaSocialMeta(ctx) : [];
  const uiIssues = [
    css && !config.motionCss ? 'Missing motion CSS configuration' : '',
    cssFindings.length ? `${cssFindings.length} CSS guard finding(s)` : '',
    ...social.map(issue => `${issue.file}: ${issue.message}`),
  ].filter(Boolean);
  const cssDetail = css ? `Overflow and motion checks pass for ${ctx.cssFiles.length} CSS file(s)` : 'No CSS detected (N/A pass)';
  add('Mobile Zero-Overflow + Async Motion', uiIssues.length === 0,
    cssDetail + (config.pwaSocialMeta.enabled ? ', social meta OK' : ''), uiIssues.join('; '));
  add('Strict Typecheck / Typed Config', typed.length > 0, typed.join(', '), 'No TypeScript, Cargo, or Python project config detected');
  add('Minimal Cloud CI Overhead', blockedWorkflows.length === 0,
    workflowCount ? `${workflowCount} allowed cloud workflow(s)` : 'Zero cloud workflows',
    `Disallowed workflows: ${blockedWorkflows.join(', ')}`);
  add('Privacy / Supply-Chain Gate', privacy && supplyFindings.length === 0,
    supplyFindings.length === 0 && config.supplyChain.enabled ? 'Bun release-age policy passes' : 'Privacy gate configured',
    supplyFindings[0]?.message ?? 'Missing privacy or dependency release-age gate');
  add('Process Supervisor / Shard Readiness',
    Object.keys(config.devApps).length > 0 || Object.keys(config.shards).length > 0 || script('dev:harness', 'test:shards') ||
      has('tools/dev-harness.mts'), 'Dev supervisor or shard entry point configured', 'Missing supervised dev apps or configured shards');
  const score = checks.filter(check => check.passed).length;
  const recommendedLevel = !checks[0].passed || !checks[1].passed || !checks[2].passed
    ? 'Level 1 (Hooks + Speed Budgets)'
    : !checks[3].passed || !checks[4].passed ? 'Level 2 (Diff Router + Receipts)'
    : !checks[5].passed ? 'Level 3 (UI/PWA Guards)'
    : score < checks.length ? 'Level 4 (Typed Config + Release Gates)' : 'SOTA Complete';
  return {repo: config.name, score, maxScore: checks.length, checks, recommendedLevel};
}
