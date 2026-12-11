import {existsSync, globSync, lstatSync, readdirSync, statSync} from 'node:fs';
import {basename, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkedPath, defaultExcludeDirs, physicalPath, readJson, within} from './paths.mts';

export interface PackageManifest {
  name?: string;
  version?: string;
  packageManager?: string;
  scripts?: Record<string, string>;
  workspaces?: string[] | {packages?: string[]};
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  exports?: unknown;
  main?: string;
  module?: string;
  types?: string;
  bin?: string | Record<string, string>;
}

export function readPackage(root: string, dir = '.'): PackageManifest {
  const file = join(root, dir, 'package.json');
  return existsSync(file) ? readJson<PackageManifest>(file) : {};
}

export function discoverWorkspaces(root: string, patterns: string[], excludes = defaultExcludeDirs, explicit = false): string[] {
  const dirs = new Set<string>();
  const excludeGlobs = excludes.map(dir => dir.includes('/') ? dir : `**/${dir}`);
  for (const pattern of patterns) {
    const omit = pattern.startsWith('!');
    const dirGlob = pattern.replace(/^!/, '').replace(/\/$/, '');
    const path = checkedPath(root, dirGlob);
    const matches = explicit && !/[?*{\[]/.test(dirGlob) && lstatSync(path, {throwIfNoEntry: false})?.isDirectory()
      ? [dirGlob.replace(/^\.\//, '')]
      : globSync(`${dirGlob}/package.json`, {cwd: root, exclude: excludeGlobs}).map(file => dirname(file));
    for (const dir of matches) {
      if (dir === '.' || excludes.some(entry => entry.includes('/') ? within(dir, entry) : dir.split('/').includes(entry))) continue;
      physicalPath(root, dir);
      if (omit) dirs.delete(dir);
      else dirs.add(dir);
    }
  }
  return [...dirs].sort();
}

function children(root: string, dir: string): string[] {
  const path = join(root, dir);
  if (!existsSync(path) || !statSync(path).isDirectory()) return [];
  return readdirSync(path, {withFileTypes: true})
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(entry => dir === '.' ? entry.name : `${dir}/${entry.name}`);
}

export function detectTypedConfigs(root: string, workspaces: string[], excludes = defaultExcludeDirs): string[] {
  const paths = new Set(['tsconfig.json', 'tsconfig.base.json', 'Cargo.toml', 'pyproject.toml']
    .filter(file => existsSync(join(root, file))));
  const dirs = new Set([...workspaces, ...['.', 'apps', 'packages'].flatMap(dir => children(root, dir))]);
  for (const dir of dirs) {
    if (excludes.some(excluded => within(dir, excluded)) || !existsSync(join(root, dir))) continue;
    for (const entry of readdirSync(join(root, dir), {withFileTypes: true})) {
      if (entry.isFile() && /^tsconfig.*\.json$/.test(entry.name)) paths.add(join(dir, entry.name));
    }
  }
  return [...paths].sort();
}

export function engineRoot(moduleUrl: string): string {
  const directory = fileURLToPath(new URL('../', moduleUrl));
  const parent = dirname(directory.replace(/[\\/]$/, ''));
  return basename(directory) === 'dist' && !existsSync(join(directory, 'package.json')) && existsSync(join(parent, 'package.json'))
    ? parent : directory;
}
