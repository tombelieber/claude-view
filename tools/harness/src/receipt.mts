import {createHash, randomUUID} from 'node:crypto';
import {existsSync, lstatSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {loadHarnessConfig} from './config.mts';
import {runtimeInputs} from './inputs.mts';
import {git, nulPaths, tryGit} from './git.mts';
import {defaultManifestPath, managedHarnessDir} from './lint/integrity.mts';
import {checkedPath, physicalPath, walkFiles} from './paths.mts';

const DEFAULT_TTL_MS = 15 * 60 * 1000;

export interface CheckReceipt {
  fingerprint: string;
  checks: string[];
  createdAtMs: number;
  head: string;
  durationSec: number;
}

function receiptPath(root: string): string {
  return join(resolve(root, git(root, ['rev-parse', '--git-dir']).trim()), 'tom-harness-receipt.json');
}

export function computeFingerprint(root: string): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(['tom-harness-receipt-v2', process.version, process.versions.bun])).update('\0');
  const diff = ['diff', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none'];
  const status = git(root, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignore-submodules=none']);
  if (status.split('\0').some(line => /^[12] \S+ S.(?:M.|.U)/.test(line))) {
    throw new Error('Cannot fingerprint a working tree with dirty submodules.');
  }
  hash.update(git(root, ['rev-parse', '--verify', 'HEAD'])).update('\0');
  hash.update(status).update('\0');
  hash.update(git(root, [...diff, '--cached', '--'])).update('\0');
  hash.update(git(root, [...diff, '--'])).update('\0');
  const config = loadHarnessConfig(root);
  hash.update(runtimeInputs(root, config));
  const files = new Set(nulPaths(git(root, ['ls-files', '-z', '--others', '--exclude-standard'])));
  const explicitInputs = [
    'harness.config.json', config.customLintModule, config.archRatchetFile, config.sizeRatchetFile, config.motionCss,
    config.depParity.enabled && config.depParity.denoConfig,
    config.harnessBudget.enabled && config.harnessBudget.budgetsFile,
    config.integrity.enabled && (config.integrity.manifestPath ?? defaultManifestPath),
  ];
  const declared = new Set(explicitInputs.filter((file): file is string => Boolean(file)));
  for (const file of declared) if (existsSync(checkedPath(root, file))) files.add(file);
  if (config.integrity.enabled) for (const file of walkFiles(root, [managedHarnessDir], [])) files.add(file);
  for (const file of [...files].sort()) {
    const path = checkedPath(root, file);
    const stat = lstatSync(path);
    const data = declared.has(file) ? readFileSync(physicalPath(root, file))
      : stat.isFile() ? readFileSync(path) : stat.isSymbolicLink() ? readlinkSync(path) : undefined;
    if (data === undefined) throw new Error(`Cannot fingerprint untracked input ${file}.`);
    hash.update(file).update('\0').update(String(stat.mode)).update('\0');
    hash.update(createHash('sha256').update(data).digest());
  }
  return hash.digest('hex');
}

function selectedChecks(root: string): string[] {
  const {commands} = loadHarnessConfig(root);
  return ['lint', ...(['typecheck', 'test'] as const).filter(key => commands[key])];
}

export function readValidReceipt(root: string, ttlMs = DEFAULT_TTL_MS): CheckReceipt | null {
  if (process.env.TOM_HARNESS_NO_CACHE === '1') return null;
  try {
    const parsed = JSON.parse(readFileSync(receiptPath(root), 'utf8')) as CheckReceipt;
    const age = Date.now() - parsed.createdAtMs;
    if (JSON.stringify(parsed.checks) !== JSON.stringify(selectedChecks(root)) || !Number.isFinite(age) || age < 0 || age > ttlMs ||
        !Number.isFinite(parsed.durationSec) || parsed.durationSec < 0 ||
        !/^[a-f\d]{40,64}$/.test(parsed.head) ||
        parsed.head !== git(root, ['rev-parse', '--verify', 'HEAD']).trim() ||
        parsed.fingerprint !== computeFingerprint(root)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function invalidateReceipt(root: string): void {
  try {
    rmSync(receiptPath(root), {force: true});
  } catch (error) {
    if (tryGit(root, ['rev-parse', '--git-dir']) && readValidReceipt(root)) throw error;
  }
}

export function writeReceipt(root: string, durationSec: number, expectedFingerprint?: string): boolean {
  let temporary: string | undefined;
  try {
    const path = receiptPath(root);
    const head = git(root, ['rev-parse', '--verify', 'HEAD']).trim();
    const fingerprint = computeFingerprint(root);
    if (expectedFingerprint !== undefined && expectedFingerprint !== fingerprint) return false;
    const receipt: CheckReceipt = {
      checks: selectedChecks(root),
      fingerprint, createdAtMs: Date.now(), head, durationSec: Number(durationSec.toFixed(2)),
    };
    temporary = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(receipt, null, 2) + '\n', {flag: 'wx', mode: 0o600});
    renameSync(temporary, path);
    return true;
  } catch {
    return false;
  } finally {
    if (temporary) rmSync(temporary, {force: true});
  }
}
