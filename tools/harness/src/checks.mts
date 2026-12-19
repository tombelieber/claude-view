import {pathToFileURL} from 'node:url';
import {loadHarnessConfig, type HarnessConfig} from './config.mts';
import {physicalPath} from './paths.mts';
import {checkAsyncMotion} from './lint/async-motion.mts';
import {checkDepParity} from './lint/dep-parity.mts';
import {checkDocFreshness} from './lint/doc-freshness.mts';
import {createLintContext} from './lint/files.mts';
import {checkHarnessBudget} from './lint/harness-budget.mts';
import {checkI18n} from './lint/i18n-guard.mts';
import {checkIntegrity} from './lint/integrity.mts';
import {checkLocalCi} from './lint/local-ci.mts';
import {checkMobileOverflow} from './lint/mobile-overflow.mts';
import {checkModuleGraph} from './lint/module-graph.mts';
import {scanPrivacy} from './lint/privacy-safety.mts';
import {checkSizeRatchet} from './lint/size-ratchet.mts';
import {checkPwaSocialMeta} from './lint/pwa-social-meta.mts';
import {checkSupplyChain} from './lint/supply-chain.mts';
import {checkTsRuntimeSafety} from './lint/ts-runtime-safety.mts';
import {checkWebglSafety} from './lint/webgl-safety.mts';
import type {HarnessViolation, LintContext} from './lint/types.mts';

export type {ArchRatchet, HarnessViolation, LintContext} from './lint/types.mts';

export interface LintResult {
  filesChecked: number;
  violations: HarnessViolation[];
}

function lint(ctx: LintContext): LintResult {
  const {config, root, codeFiles} = ctx;
  return {
    filesChecked: codeFiles.length,
    violations: [
      ...checkSizeRatchet(ctx),
      ...checkMobileOverflow(ctx),
      ...checkAsyncMotion(ctx),
      ...(config.pwaSocialMeta.enabled ? checkPwaSocialMeta(ctx) : []),
      ...checkLocalCi(ctx),
      ...(config.depParity.enabled ? checkDepParity(ctx) : []),
      ...(config.cycles.enabled || config.boundaries.enabled ? checkModuleGraph(ctx) : []),
      ...(config.docFreshness.enabled ? checkDocFreshness(ctx) : []),
      ...(config.privacy.enabled ? scanPrivacy(root, config) : []),
      ...(config.supplyChain.enabled ? checkSupplyChain(ctx) : []),
      ...(config.tsRuntimeSafety.enabled ? checkTsRuntimeSafety(ctx) : []),
      ...(config.webglSafety.enabled ? checkWebglSafety(ctx) : []),
      ...(config.i18n.enabled ? checkI18n(ctx) : []),
      ...(config.harnessBudget.enabled ? checkHarnessBudget(ctx) : []),
      ...(config.integrity.enabled ? checkIntegrity(ctx) : []),
    ],
  };
}

export function lintRepository(root: string, config: HarnessConfig = loadHarnessConfig(root)): LintResult {
  return lint(createLintContext(root, config));
}

export async function lintRepositoryAsync(root: string, config: HarnessConfig = loadHarnessConfig(root)): Promise<LintResult> {
  const ctx = createLintContext(root, config);
  const result = lint(ctx);
  const file = config.customLintModule;
  if (!file) return result;
  const module = await import(pathToFileURL(physicalPath(root, file)).href) as {
    runCustomLint?: (context: LintContext) => HarnessViolation[] | Promise<HarnessViolation[]>;
  };
  if (typeof module.runCustomLint !== 'function') throw new Error(`${file} must export runCustomLint(ctx).`);
  const findings = await module.runCustomLint(ctx);
  if (!Array.isArray(findings) || findings.some(value => !value || !['rule', 'file', 'message', 'fix']
    .every(key => typeof value[key as keyof HarnessViolation] === 'string'))) {
    throw new Error(`${file} must return an array of HarnessViolation objects.`);
  }
  return {filesChecked: result.filesChecked, violations: [...result.violations, ...findings]};
}
