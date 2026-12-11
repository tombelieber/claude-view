import {existsSync, lstatSync} from 'node:fs';
import {extname, join} from 'node:path';
import type {HarnessConfig} from '../config.mts';
import {checkedPath, readJson, walkFiles} from '../paths.mts';
import type {ArchRatchet, LintContext} from './types.mts';

export const scriptExtensions = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const codeExtensions = new Set([...scriptExtensions, '.rs', '.py', '.swift', '.kt']);

export type SizeOverride = ({file: string} | {path: string}) & {maxLines: number};

export interface SizeRatchet {
  maxLines?: number;
  overrides?: Record<string, number> | SizeOverride[];
  legacyBaselines?: Record<string, number>;
}

export function readRatchet<T>(root: string, path: string, fallback: T): T {
  const file = checkedPath(root, path);
  return existsSync(file) ? readJson<T>(file) : fallback;
}

export function createLintContext(root: string, config: HarnessConfig): LintContext {
  const regularFiles = (dirs: string[]) => walkFiles(root, dirs, config.excludeDirs)
    .filter(file => lstatSync(join(root, file)).isFile());
  const codeFiles = regularFiles(config.sourceRoots).filter(file => codeExtensions.has(extname(file)));
  const cssFiles = regularFiles(config.webCssDirs).filter(file => file.endsWith('.css'));
  const archRatchet = readRatchet<ArchRatchet>(root, config.archRatchetFile, {});
  return {root, config, codeFiles, cssFiles, archRatchet};
}
