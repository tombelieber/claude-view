import {randomUUID} from 'node:crypto';
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {tryGit} from './git.mts';
import {defaultManifestPath, managedHarnessDir, sha256, type HarnessManifest} from './lint/integrity.mts';
import {personalPathPattern} from './lint/privacy-safety.mts';
import {physicalPath, readJson, walkFiles} from './paths.mts';
import {readPackage} from './project.mts';

interface Registry {
  repos: string[];
}

export function registryPath(): string {
  return join(homedir(), '.config', 'tom-harness', 'repos.json');
}

function readRegistry(): Registry {
  const file = registryPath();
  if (!existsSync(file)) return {repos: []};
  const value = readJson<Registry | string[]>(file);
  const repos = Array.isArray(value) ? value : value.repos;
  if (!Array.isArray(repos) || repos.some(repo => typeof repo !== 'string')) throw new Error('Invalid harness repository registry.');
  return {repos};
}

function register(target: string): void {
  const file = registryPath();
  mkdirSync(dirname(file), {recursive: true, mode: 0o700});
  const lock = file + '.lock';
  mkdirSync(lock, {mode: 0o700});
  const temporary = join(lock, randomUUID());
  try {
    const repos = [...new Set([...readRegistry().repos, target])].sort();
    writeFileSync(temporary, JSON.stringify({repos}, null, 2) + '\n', {flag: 'wx', mode: 0o600});
    renameSync(temporary, file);
  } finally {
    rmSync(lock, {recursive: true, force: true});
  }
}

function verifyNoSymlink(root: string, file: string): void {
  const path = join(root, file);
  if (lstatSync(path, {throwIfNoEntry: false})?.isSymbolicLink()) throw new Error(`Refusing to sync through symbolic link ${file}.`);
}

function sameFileHashes(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

function installedFilesMatch(target: string, payload: {file: string}[], hashes: Record<string, string>): boolean {
  return payload.every(({file}) => {
    const installed = join(target, managedHarnessDir, file);
    const stat = lstatSync(installed, {throwIfNoEntry: false});
    return Boolean(stat?.isFile() && sha256(readFileSync(installed)) === hashes[file]);
  });
}

export function syncHarnessToRepo(engineRoot: string, targetRepo: string, {register: shouldRegister = true} = {}): HarnessManifest {
  const target = resolve(targetRepo);
  if (!lstatSync(target, {throwIfNoEntry: false})?.isDirectory()) throw new Error('Sync target must be an existing repository directory.');
  const version = readPackage(engineRoot).version;
  if (!version) throw new Error('The harness engine package has no version.');
  const paths = ['bin/tom-harness.mts', ...walkFiles(engineRoot, ['src']).filter(file => file.endsWith('.mts'))];
  const payload = paths.map(file => {
    const path = physicalPath(engineRoot, file);
    if (!lstatSync(path).isFile()) throw new Error(`Harness source must be a regular file: ${file}`);
    const data = readFileSync(path);
    if (personalPathPattern.test(data.toString('utf8'))) throw new Error(`Harness source contains a personal filesystem path: ${file}`);
    return {file, data};
  });
  const manifest: HarnessManifest = {
    version, generatedAt: new Date().toISOString(), engineHead: tryGit(engineRoot, ['rev-parse', 'HEAD'])?.trim() || 'unknown',
    files: Object.fromEntries(payload.map(({file, data}) => [file, sha256(data)])),
  };
  for (const rel of ['tools', managedHarnessDir, defaultManifestPath]) verifyNoSymlink(target, rel);
  const tools = join(target, 'tools');
  mkdirSync(tools, {recursive: true});
  const lock = join(tools, '.harness-sync.lock');
  mkdirSync(lock);
  let preserveBackup = false;
  let result = manifest;
  try {
    const oldManifest = join(target, defaultManifestPath);
    const previous = existsSync(oldManifest) ? readJson<HarnessManifest>(oldManifest) : null;
    const previouslyManaged = previous ? Object.keys(previous.files) : [];
    const managed = new Set([...paths, ...previouslyManaged].map(file => `${managedHarnessDir}/${file}`));
    const unmanaged = walkFiles(target, [managedHarnessDir], []).filter(file => !managed.has(file));
    if (unmanaged.length) throw new Error(`Unmanaged files in ${managedHarnessDir}: ${unmanaged.join(', ')}`);
    if (
      previous &&
      previous.version === version &&
      previous.engineHead === manifest.engineHead &&
      sameFileHashes(previous.files, manifest.files) &&
      installedFilesMatch(target, payload, manifest.files)
    ) {
      result = previous;
    } else {
      const stage = mkdtempSync(join(lock, 'stage-'));
      const stagedFiles = join(stage, 'harness');
      for (const {file, data} of payload) {
        const destination = join(stagedFiles, file);
        mkdirSync(dirname(destination), {recursive: true});
        writeFileSync(destination, data, {mode: file.startsWith('bin/') ? 0o755 : 0o644});
      }
      const stagedManifest = join(stage, 'manifest.json');
      writeFileSync(stagedManifest, JSON.stringify(manifest, null, 2) + '\n');
      const destination = join(target, managedHarnessDir);
      const backup = join(lock, 'previous');
      const destinationManifest = join(target, defaultManifestPath);
      const hadPrevious = existsSync(destination);
      if (hadPrevious) renameSync(destination, backup);
      let installed = false;
      try {
        renameSync(stagedFiles, destination);
        installed = true;
        renameSync(stagedManifest, destinationManifest);
      } catch (error) {
        try {
          if (installed) rmSync(destination, {recursive: true});
          if (hadPrevious) renameSync(backup, destination);
        } catch (restoreError) {
          preserveBackup = true;
          throw new AggregateError([error, restoreError], `Sync failed and its previous copy is in ${lock}.`);
        }
        throw error;
      }
    }
  } finally {
    if (!preserveBackup) rmSync(lock, {recursive: true, force: true});
  }
  if (shouldRegister) register(target);
  return result;
}

export function syncAllRepos(engineRoot: string): {repo: string; version?: string; error?: string}[] {
  return [...new Set(readRegistry().repos)].filter(repo => lstatSync(repo, {throwIfNoEntry: false})?.isDirectory()).map(repo => {
    try {
      return {repo, version: syncHarnessToRepo(engineRoot, repo, {register: false}).version};
    } catch (error) {
      return {repo, error: (error as Error).message};
    }
  });
}
