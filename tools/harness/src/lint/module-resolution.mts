import {existsSync} from 'node:fs';
import {dirname, extname, join, resolve} from 'node:path';
import {readJsonc, repoPath, within} from '../paths.mts';
import {detectTypedConfigs, readPackage} from '../project.mts';
import type {LintContext} from './types.mts';

interface TsConfig {
  extends?: string | string[];
  compilerOptions?: {baseUrl?: string; paths?: Record<string, string[]>};
}

interface AliasGroup {
  configDir: string;
  baseDir: string;
  paths: Record<string, string[]>;
}

function readAliases(root: string, file: string, visited = new Set<string>()): AliasGroup[] {
  const absolute = resolve(root, file);
  if (visited.has(absolute) || !existsSync(absolute)) return [];
  visited.add(absolute);
  const config = readJsonc<TsConfig>(absolute);
  const dir = dirname(absolute);
  const parents = Array.isArray(config.extends) ? config.extends : config.extends ? [config.extends] : [];
  const inherited = parents.filter(parent => parent.startsWith('.')).reverse().flatMap(parent => {
    const path = resolve(dir, parent.endsWith('.json') ? parent : parent + '.json');
    const rel = repoPath(root, path);
    return rel.startsWith('../') ? [] : readAliases(root, rel, visited);
  });
  const options = config.compilerOptions;
  return [{
    configDir: repoPath(root, dir) || '.',
    baseDir: options?.baseUrl ? resolve(dir, options.baseUrl) : inherited[0]?.baseDir ?? dir,
    paths: options?.paths ?? {},
  }, ...inherited];
}

function wildcard(pattern: string, value: string): string | undefined {
  const index = pattern.indexOf('*');
  if (index < 0) return pattern === value ? '' : undefined;
  const head = pattern.slice(0, index);
  const tail = pattern.slice(index + 1);
  return value.startsWith(head) && value.endsWith(tail) && value.length >= head.length + tail.length
    ? value.slice(head.length, value.length - tail.length) : undefined;
}

function exportTargets(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(exportTargets);
  if (typeof value !== 'object' || value === null) return [];
  const conditions = value as Record<string, unknown>;
  return ['import', 'node', 'bun', 'default', 'require', 'types', 'development', 'browser'].flatMap(key => exportTargets(conditions[key]));
}

function packageTargets(exports: unknown, subpath: string): string[] {
  if (exports && typeof exports === 'object' && !Array.isArray(exports)) {
    const entries = Object.entries(exports);
    if (entries.some(([key]) => key.startsWith('.'))) {
      return entries.sort(([a], [b]) => Number(a.includes('*')) - Number(b.includes('*')) || b.length - a.length)
        .flatMap(([key, value]) => {
          const match = wildcard(key, subpath);
          return match === undefined ? [] : exportTargets(value).map(target => target.replaceAll('*', match));
        });
    }
  }
  return subpath === '.' ? exportTargets(exports) : [];
}

export function createModuleResolver({root, config}: LintContext, files: Set<string>) {
  const groups = detectTypedConfigs(root, config.workspaces, config.excludeDirs)
    .filter(file => file.endsWith('.json'))
    .sort((a, b) => Number(b.endsWith('tsconfig.json')) - Number(a.endsWith('tsconfig.json')))
    .map(file => readAliases(root, file));
  const packages = new Map(['.', ...config.workspaces].flatMap(dir => {
    const manifest = readPackage(root, dir);
    return manifest.name ? [[manifest.name, {dir, manifest}] as const] : [];
  }));
  function resolveFile(path: string): string | undefined {
    const rel = repoPath(root, path);
    if (files.has(rel)) return rel;
    const ext = extname(rel);
    const substitutions: Record<string, string[]> = {
      '.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'], '.jsx': ['.tsx'],
    };
    const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
    const candidates = [
      ...(substitutions[ext] ?? []).map(next => rel.slice(0, -ext.length) + next),
      ...extensions.flatMap(next => [rel + next, join(rel, 'index' + next)]),
    ];
    return candidates.find(candidate => files.has(candidate));
  }
  const orderedGroups = groups.sort((a, b) => (b[0]?.configDir.length ?? 0) - (a[0]?.configDir.length ?? 0));
  return (from: string, spec: string): string | undefined => {
    if (spec.startsWith('.')) return resolveFile(resolve(root, dirname(from), spec));
    const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
    for (const [local, ...inherited] of orderedGroups) {
      if (!local || !within(from, local.configDir)) continue;
      for (const {baseDir, paths} of [local, ...inherited]) {
        for (const pattern of Object.keys(paths).sort((a, b) => Number(a.includes('*')) - Number(b.includes('*')) || b.length - a.length)) {
          const match = wildcard(pattern, spec);
          if (match === undefined) continue;
          for (const target of paths[pattern]) {
            const found = resolveFile(resolve(baseDir, target.replaceAll('*', match)));
            if (found) return found;
          }
        }
      }
    }
    const pkg = packages.get(name);
    if (!pkg) return undefined;
    const suffix = spec.slice(name.length + 1);
    const subpath = suffix ? './' + suffix : '.';
    const candidates = packageTargets(pkg.manifest.exports, subpath);
    if (pkg.manifest.exports === undefined) {
      if (suffix) candidates.push(suffix, join('src', suffix));
      else candidates.push(...[pkg.manifest.module, pkg.manifest.main, pkg.manifest.types, 'src', '.']
        .filter((file): file is string => Boolean(file)));
    }
    return candidates.map(target => resolveFile(resolve(root, pkg.dir, target))).find(Boolean);
  };
}
