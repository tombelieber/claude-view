import {existsSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {defaultExcludeDirs, readJson, walkFiles} from './paths.mts';
import {detectTypedConfigs, discoverWorkspaces, readPackage} from './project.mts';

export interface SpeedBudgets {
  checkFastSec: number;
  typecheckSec: number;
  unitTestsSec: number;
  e2eTotalSec: number;
}

export interface HarnessConfig {
  cache?: {env?: string[]; files?: string[]; tools?: string[]};
  name: string;
  packageManager: 'auto' | 'npm' | 'bun';
  sourceRoots: string[];
  excludeDirs: string[];
  webCssDirs: string[];
  motionCss: string | null;
  maxLines: number;
  sizeRatchetFile: string;
  sizeRatchetSkipTests: boolean;
  sizeRatchetOverrides: Record<string, number>;
  archRatchetFile: string;
  disallowCloudCi: boolean;
  allowedCloudWorkflows: string[];
  workspaces: string[];
  depParity: {enabled?: boolean; denoConfig?: string; includePeerDependencies?: boolean};
  cycles: {enabled?: boolean; roots?: string[]};
  boundaries: {
    enabled?: boolean;
    rules?: {from: string; denyImportsFrom: string[]; reason?: string}[];
    domFreeRoots?: string[];
  };
  docFreshness: {enabled?: boolean; docs?: string[]; checkSkills?: boolean};
  privacy: {enabled?: boolean; scanNpmPack?: boolean; extraDirs?: string[]; allowedEmailDomains?: string[]; ignorePaths?: string[]};
  supplyChain: {enabled?: boolean; minReleaseAgeSec?: number};
  tsRuntimeSafety: {enabled?: boolean; roots?: string[]};
  webglSafety: {enabled?: boolean; roots?: string[]};
  pwaSocialMeta: {enabled?: boolean; htmlFiles?: string[]};
  i18n: {enabled?: boolean; localesDir?: string; referenceLocale?: string; jsxRoots?: string[]; safeLiterals?: string[]};
  harnessBudget: {
    enabled?: boolean;
    budgetsFile?: string;
    shardSync?: {runnerFile: string; runnerConst: string; verifyFile: string; verifyConst: string};
  };
  integrity: {enabled?: boolean; manifestPath?: string};
  customLintModule: string | null;
  affectedRoutes: {pattern: string; checks?: string[]; shards?: string[]}[];
  shards: Record<string, string[]>;
  shardConcurrency?: number;
  devApps: Record<string, {cmd: string; readyPattern?: string; portEnv?: string}>;
  release: {artifactDir?: string; installProbe?: boolean; backupTagPrefix?: string};
  budgets: SpeedBudgets;
  commands: {fast: string; typecheck: string; test: string; e2e?: string};
}

export type ResolvedHarnessConfig = HarnessConfig & {
  packageManager: 'npm' | 'bun';
  typedConfigs: string[];
};

type ConfigFile = Partial<Omit<HarnessConfig, 'budgets' | 'commands'>> & {
  budgets?: Partial<SpeedBudgets>;
  commands?: Partial<HarnessConfig['commands']>;
};

export function loadHarnessConfig(root: string): ResolvedHarnessConfig {
  const has = (path: string) => existsSync(join(root, path));
  const pkg = readPackage(root);
  const scripts = pkg.scripts ?? {};
  const raw = has('harness.config.json') ? readJson<ConfigFile>(join(root, 'harness.config.json')) : {};
  const packageManager = raw.packageManager && raw.packageManager !== 'auto' ? raw.packageManager
    : has('bun.lock') || has('bun.lockb') ? 'bun'
    : has('package-lock.json') || has('npm-shrinkwrap.json') ? 'npm'
    : /^bun(?:@|$)/.test(pkg.packageManager ?? '') ? 'bun' : 'npm';
  const run = (name: string) => scripts[name] ? `${packageManager} run ${name}` : '';
  const excludeDirs = raw.excludeDirs ?? [...defaultExcludeDirs];
  const workspacePatterns = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages;
  const workspaces = discoverWorkspaces(root, raw.workspaces ?? workspacePatterns ?? [], excludeDirs, raw.workspaces !== undefined);
  const typedConfigs = detectTypedConfigs(root, workspaces, excludeDirs);
  const fallbackRoots = [...new Set(['apps', 'packages', 'src', 'tools', 'scripts', 'bin', 'skills', 'test', ...workspaces])]
    .filter(has);
  const webCssDirs = raw.webCssDirs ?? ['apps/web/src', 'src', 'web/src']
    .filter(dir => has(dir) && walkFiles(root, [dir], excludeDirs).some(file => file.endsWith('.css')));
  const autoMotion = ['apps/web/src/shell/motion.css', 'apps/web/src/motion.css', 'src/motion.css', 'web/src/motion.css']
    .find(has) ?? null;
  const denoConfig = raw.depParity?.denoConfig ?? ['deno.json', 'deno.jsonc'].find(has);
  const budgetsFile = raw.harnessBudget?.budgetsFile ?? 'tools/speed-budgets.json';
  const manifestPath = raw.integrity?.manifestPath ?? 'tools/harness.manifest.json';

  return {
    cache: raw.cache,
    name: raw.name ?? pkg.name ?? basename(resolve(root)),
    packageManager,
    typedConfigs,
    sourceRoots: raw.sourceRoots ?? (fallbackRoots.length ? fallbackRoots : ['.']),
    excludeDirs,
    webCssDirs,
    motionCss: raw.motionCss === undefined ? autoMotion : raw.motionCss,
    maxLines: raw.maxLines ?? 600,
    sizeRatchetFile: raw.sizeRatchetFile ?? 'tools/size-ratchet.json',
    sizeRatchetSkipTests: raw.sizeRatchetSkipTests ?? false,
    sizeRatchetOverrides: raw.sizeRatchetOverrides ?? {},
    archRatchetFile: raw.archRatchetFile ?? 'tools/arch-ratchet.json',
    disallowCloudCi: raw.disallowCloudCi ?? true,
    allowedCloudWorkflows: raw.allowedCloudWorkflows ?? [],
    workspaces,
    depParity: {enabled: raw.depParity !== undefined || workspaces.length > 0 || denoConfig !== undefined, ...raw.depParity, denoConfig},
    cycles: {enabled: raw.cycles !== undefined || has('package.json') || typedConfigs.some(file => file.endsWith('.json')), ...raw.cycles},
    boundaries: {enabled: raw.boundaries !== undefined, ...raw.boundaries},
    docFreshness: {enabled: true, checkSkills: true, ...raw.docFreshness},
    privacy: {enabled: raw.privacy !== undefined, ...raw.privacy},
    supplyChain: {enabled: has('bunfig.toml') || raw.supplyChain !== undefined, minReleaseAgeSec: 259200, ...raw.supplyChain},
    tsRuntimeSafety: {enabled: raw.tsRuntimeSafety !== undefined, ...raw.tsRuntimeSafety},
    webglSafety: {enabled: true, ...raw.webglSafety},
    pwaSocialMeta: {enabled: false, ...raw.pwaSocialMeta},
    i18n: {enabled: false, ...raw.i18n},
    harnessBudget: {enabled: has(budgetsFile) || raw.harnessBudget !== undefined, ...raw.harnessBudget, budgetsFile},
    integrity: {enabled: has(manifestPath) || raw.integrity !== undefined, ...raw.integrity, manifestPath},
    customLintModule: raw.customLintModule ?? null,
    affectedRoutes: raw.affectedRoutes ?? [],
    shards: raw.shards ?? {},
    shardConcurrency: raw.shardConcurrency,
    devApps: raw.devApps ?? {},
    release: raw.release ?? {},
    budgets: {
      checkFastSec: 1.5,
      typecheckSec: 3,
      unitTestsSec: 8,
      e2eTotalSec: 45,
      ...raw.budgets,
    },
    commands: {
      fast: run('check:fast') || run('lint'),
      typecheck: run('typecheck') || (typedConfigs.includes('Cargo.toml') ? 'cargo check' : ''),
      test: scripts.test ? (packageManager === 'npm' ? 'npm test' : 'bun run test')
        : typedConfigs.includes('Cargo.toml') ? 'cargo test' : '',
      e2e: run('test:e2e') || run('e2e') || undefined,
      ...raw.commands,
    },
  };
}
