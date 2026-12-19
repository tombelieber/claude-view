import {existsSync, lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs';
import {isAbsolute, join, matchesGlob, relative, resolve, sep} from 'node:path';

export const defaultExcludeDirs = [
  'node_modules', '.venv', '.git', '.wrangler', 'target', 'dist', 'dist-shell', 'build', '.next', '.artifacts', 'tools/harness',
];

export function repoPath(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}

export function within(path: string, dir: string): boolean {
  const prefix = dir.replace(/^\.\//, '').replace(/\/+$/, '');
  return prefix === '.' || prefix === '' || path === prefix || path.startsWith(prefix + '/');
}

export function matchesPath(path: string, pattern: string): boolean {
  return matchesGlob(path, pattern.replace(/^\.\//, ''));
}

export function checkedPath(root: string, rel: string): string {
  const absolute = resolve(root, rel);
  if (isAbsolute(rel) || relative(root, absolute).split(sep)[0] === '..') {
    throw new Error(`Expected a path inside the repository: ${rel}`);
  }
  return absolute;
}

export function physicalPath(root: string, rel: string): string {
  const absolute = checkedPath(root, rel);
  if (relative(realpathSync(root), realpathSync(absolute)).split(sep)[0] === '..') {
    throw new Error(`Path points outside the repository: ${rel}`);
  }
  return absolute;
}

export function walkFiles(root: string, dirs: string[], excludes = defaultExcludeDirs): string[] {
  const files = new Set<string>();
  const visited = new Set<string>();
  const excluded = (path: string) => {
    const parts = path.split('/');
    return excludes.some(entry => entry.includes('/') ? within(path, entry) : parts.includes(entry));
  };
  function visit(rel: string): void {
    if (visited.has(rel) || excluded(rel)) return;
    visited.add(rel);
    for (const entry of readdirSync(join(root, rel), {withFileTypes: true})) {
      const path = rel === '.' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() || entry.isSymbolicLink()) files.add(path);
    }
  }
  for (const dir of dirs) {
    const path = checkedPath(root, dir);
    if (!existsSync(path)) continue;
    const rel = repoPath(root, path) || '.';
    const stat = lstatSync(path);
    if (excluded(rel)) continue;
    // Resolve the starting directory too, since an ancestor may be a symlink.
    physicalPath(root, rel);
    if (stat.isDirectory()) visit(rel);
    else if (stat.isFile()) files.add(rel);
  }
  return [...files].sort();
}

export function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as T;
}

export function readJsonc<T>(file: string): T {
  const source = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const withoutComments = source.replace(/"(?:\\[\s\S]|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    token => token.startsWith('"') ? token : ' ');
  return JSON.parse(withoutComments.replace(/"(?:\\[\s\S]|[^"\\])*"|,\s*(?=[}\]])/g,
    token => token.startsWith('"') ? token : '')) as T;
}
