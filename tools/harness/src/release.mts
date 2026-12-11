import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execute, parseOptions} from './commands.mts';
import {loadHarnessConfig, type HarnessConfig} from './config.mts';
import {git, tryGit} from './git.mts';
import {sha256} from './lint/integrity.mts';
import {scanPrivacy} from './lint/privacy-safety.mts';
import {checkedPath, physicalPath} from './paths.mts';
import {readPackage} from './project.mts';
import {readValidReceipt} from './receipt.mts';

export function verifyChecksums(dir: string, sumsFile = 'SHA256SUMS'): string[] {
  const file = physicalPath(dir, sumsFile);
  const verified = new Set<string>();
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const entry = /^([a-f\d]{64}) [ *](.+)$/i.exec(line);
    if (!entry) throw new Error('Invalid SHA-256 checksum entry.');
    const [, expected, relative] = entry;
    if (verified.has(relative)) throw new Error(`Duplicate SHA-256 checksum entry: ${relative}`);
    const path = physicalPath(dir, relative);
    if (!lstatSync(path).isFile() || sha256(readFileSync(path)) !== expected.toLowerCase()) {
      throw new Error(`SHA-256 checksum mismatch: ${relative}`);
    }
    verified.add(relative);
  }
  if (!verified.size) throw new Error('No SHA-256 checksums found.');
  return [...verified];
}

function probeInstall(root: string, scratch: string, env: NodeJS.ProcessEnv, config: HarnessConfig): string {
  const pkg = readPackage(root);
  if (!pkg.name) throw new Error('Install probe requires a named package.json.');
  const packed = execute('npm', ['pack', '--json', '--pack-destination', scratch], root, true, env);
  const [metadata] = JSON.parse(packed) as {filename: string}[];
  const archive = physicalPath(scratch, metadata.filename);
  const installation = join(scratch, 'install');
  mkdirSync(installation);
  execute('npm', ['install', '--no-save', '--no-package-lock', '--ignore-scripts', '--no-audit', '--no-fund', '--', archive], installation, true, env);
  const packageDir = physicalPath(installation, join('node_modules', pkg.name));
  const installed = readPackage(packageDir);
  if (installed.name !== pkg.name || installed.version !== pkg.version) throw new Error('Installed package identity does not match the release candidate.');
  const entries = typeof pkg.bin === 'string' ? {[pkg.name.split('/').at(-1)!]: pkg.bin} : pkg.bin;
  for (const [name, entry] of Object.entries(entries ?? {})) {
    const binary = physicalPath(packageDir, entry);
    const launcher = join(installation, 'node_modules', '.bin', name);
    if (!existsSync(launcher) || !lstatSync(binary).isFile()) throw new Error(`Installed binary is missing: ${name}`);
    if (/\.[cm]?js$/.test(binary)) execute('node', ['--check', binary], installation, true, env);
  }
  const findings = scanPrivacy(packageDir, {
    ...config, excludeDirs: ['.git', 'node_modules'], privacy: {...config.privacy, scanNpmPack: false, extraDirs: []},
  }, env);
  if (findings.length) throw new Error(findings.map(v => `[${v.rule}] ${v.file}: ${v.message}`).join('\n'));
  return metadata.filename;
}

export function runReleaseProof(root: string, config: HarnessConfig = loadHarnessConfig(root)) {
  const scratch = mkdtempSync(join(tmpdir(), 'tom-harness-release-'));
  try {
    const env = {
      ...process.env, HOME: join(scratch, 'home'), TMPDIR: join(scratch, 'tmp'), npm_config_cache: join(scratch, 'cache'),
      npm_config_userconfig: join(scratch, 'user.npmrc'), npm_config_globalconfig: join(scratch, 'global.npmrc'),
    };
    for (const dir of [env.HOME, env.TMPDIR, env.npm_config_cache]) mkdirSync(dir);
    const findings = scanPrivacy(root, {
      ...config, privacy: {...config.privacy, scanNpmPack: config.privacy.scanNpmPack || config.release.installProbe},
    }, env);
    if (findings.length) throw new Error(findings.map(v => `[${v.rule}] ${v.file}: ${v.message}`).join('\n'));
    const verified = config.release.artifactDir ? verifyChecksums(checkedPath(root, config.release.artifactDir)) : [];
    const packageFile = config.release.installProbe ? probeInstall(root, scratch, env, config) : null;
    return {verified, packageFile};
  } finally {
    rmSync(scratch, {recursive: true, force: true});
  }
}

function remoteTip(root: string, remote: string, ref: string): string | undefined {
  return git(root, ['ls-remote', '--refs', '--', remote, ref]).split('\n').map(line => line.split('\t'))
    .find(([, name]) => name === ref)?.[0];
}

export function runSafePush(root: string, args: string[]) {
  const {values, positionals} = parseOptions(args, {
    branch: {type: 'string'}, remote: {type: 'string'}, 'no-verify': {type: 'boolean'},
    'backup-tag': {type: 'boolean'}, 'dry-run': {type: 'boolean'},
  });
  if (positionals.length) throw new Error('Usage: tom-harness safe-push [--branch <name>] [--remote <name>] [--no-verify] [--backup-tag] [--dry-run]');
  const branch = values.branch ?? tryGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])?.trim();
  if (!branch || branch.startsWith('-')) throw new Error('Specify an explicit --branch when HEAD is detached.');
  const ref = `refs/heads/${branch}`;
  git(root, ['check-ref-format', ref]);
  const remote = values.remote ?? 'origin';
  if (!remote || remote.startsWith('-')) throw new Error('Invalid Git remote.');
  const sha = git(root, ['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  if (!values['no-verify']) {
    const clean = !git(root, ['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none']).trim();
    if (!clean || readValidReceipt(root)?.head !== sha) throw new Error('Safe push requires a clean working tree and a fresh check receipt for the exact HEAD.');
  }
  const refspec = `${sha}:${ref}`;
  const dryRun = Boolean(values['dry-run']);
  let backupTag: string | null = null;
  if (!dryRun) {
    let backupRefspec: string | undefined;
    if (values['backup-tag']) {
      const prior = remoteTip(root, remote, ref);
      if (prior) {
        git(root, ['fetch', '--no-tags', '--', remote, ref]);
        if (git(root, ['rev-parse', '--verify', 'FETCH_HEAD']).trim() !== prior) {
          throw new Error('Remote branch advanced while preparing the backup tag.');
        }
        const prefix = loadHarnessConfig(root).release.backupTagPrefix ?? 'backup';
        backupTag = `${prefix}/${branch}/${new Date().toISOString().replace(/[:.]/g, '-')}-${prior.slice(0, 12)}`;
        git(root, ['check-ref-format', `refs/tags/${backupTag}`]);
        backupRefspec = `${prior}:refs/tags/${backupTag}`;
      }
    }
    execute('git', ['push', ...(backupRefspec ? ['--atomic'] : []), '--', remote, refspec, ...(backupRefspec ? [backupRefspec] : [])], root, false);
    git(root, ['fetch', '--no-tags', '--', remote, ref]);
    if (git(root, ['rev-parse', '--verify', 'FETCH_HEAD']).trim() !== sha || remoteTip(root, remote, ref) !== sha) {
      throw new Error(`Remote tip does not match the pushed commit ${sha}.`);
    }
  }
  return {dryRun, branch, remote, sha, refspec, backupTag, backupRequested: Boolean(values['backup-tag'])};
}
