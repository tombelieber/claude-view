import {existsSync, lstatSync, readFileSync} from 'node:fs';
import {extname, join} from 'node:path';
import {checkedPath, readJson, walkFiles} from '../paths.mts';
import {tokenize, type SourceToken} from './source-tokens.mts';
import type {HarnessViolation, LintContext} from './types.mts';

function jsonKeys(value: unknown, prefix = ''): string[] {
  if (value === null || Array.isArray(value) || typeof value !== 'object') return prefix ? [prefix] : [];
  return Object.entries(value).flatMap(([key, entry]) => jsonKeys(entry, prefix ? `${prefix}.${key}` : key));
}

function typescriptKeys(tokens: SourceToken[]): string[] {
  const keys: string[] = [];
  const punct = (i: number, value: string) => tokens[i]?.kind === 'punct' && tokens[i]?.value === value;
  let i = tokens.findIndex((token, index) =>
    (token.value === 'default' || token.value === '=') && punct(index + 1, '{')) + 1;
  if (!i) throw new Error('No static locale object found.');
  function object(prefix: string): void {
    i++;
    while (i < tokens.length && !punct(i, '}')) {
      if (punct(i, ',')) {
        i++;
        continue;
      }
      const key = tokens[i++];
      if (key.kind === 'punct' || !punct(i, ':')) throw new Error('Expected a static locale key.');
      const path = prefix ? `${prefix}.${key.value}` : key.value;
      i++;
      if (punct(i, '{')) object(path);
      else {
        keys.push(path);
        let depth = 0;
        while (i < tokens.length) {
          if (!depth && (punct(i, ',') || punct(i, '}'))) break;
          if (tokens[i].kind === 'punct' && ['(', '[', '{'].includes(tokens[i].value)) depth++;
          if (tokens[i].kind === 'punct' && [')', ']', '}'].includes(tokens[i].value)) depth--;
          i++;
        }
      }
    }
    if (!punct(i++, '}')) throw new Error('Unclosed static locale object.');
  }
  object('');
  return keys;
}

function localeSets(root: string, dir: string, excludes: string[]): Map<string, {files: string[]; keys: Set<string>}> {
  const locales = new Map<string, {files: string[]; keys: Set<string>}>();
  for (const file of walkFiles(root, [dir], excludes)) {
    if (!lstatSync(join(root, file)).isFile() || !/\.(?:json|[cm]?ts)$/.test(file) || file.endsWith('.d.ts')) continue;
    const parts = file.slice(dir.length + 1).split('/');
    const locale = parts[0].slice(0, parts.length === 1 ? -extname(file).length : undefined);
    const group = locales.get(locale) ?? {files: [], keys: new Set<string>()};
    const absolute = checkedPath(root, file);
    let keys: string[];
    try {
      keys = file.endsWith('.json') ? jsonKeys(readJson(absolute)) : typescriptKeys(tokenize(readFileSync(absolute, 'utf8')));
    } catch (error) {
      throw new Error(`${file}: ${(error as Error).message}`);
    }
    const namespace = parts.length > 1 ? parts.slice(1).join('.').replace(/\.(?:json|[cm]?ts)$/, '') : '';
    for (const key of keys) group.keys.add(namespace ? `${namespace}.${key}` : key);
    group.files.push(file);
    locales.set(locale, group);
  }
  return locales;
}

export function checkI18n({root, config}: LintContext): HarnessViolation[] {
  const {localesDir = 'locales', referenceLocale = 'en', jsxRoots = [], safeLiterals = []} = config.i18n;
  const violations: HarnessViolation[] = [];
  const add = (file: string, message: string, fix: string) => violations.push({rule: 'i18n-guard', file, message, fix});
  if (!existsSync(checkedPath(root, localesDir))) {
    add(localesDir, 'Locale directory is missing.', 'Create the locale directory or configure localesDir.');
  } else {
    try {
      const locales = localeSets(root, localesDir.replace(/\/+$|^\.\//g, ''), config.excludeDirs);
      const reference = locales.get(referenceLocale);
      if (!reference) add(localesDir, `Reference locale "${referenceLocale}" is missing.`, 'Add the reference locale or update referenceLocale.');
      else for (const [name, {files, keys}] of locales) {
        if (name === referenceLocale) continue;
        for (const key of reference.keys) if (!keys.has(key)) add(files[0], `Locale "${name}" is missing ${key}.`, 'Add the missing translation key.');
      }
    } catch (error) {
      add(localesDir, (error as Error).message, 'Use valid JSON or a static TypeScript locale object.');
    }
  }
  const safe = new Set(safeLiterals);
  for (const file of walkFiles(root, jsxRoots, config.excludeDirs)) {
    if (!/\.[jt]sx$/.test(file) || !lstatSync(join(root, file)).isFile()) continue;
    const source = readFileSync(join(root, file), 'utf8');
    const codeOffsets = new Set(tokenize(source).filter(token => token.value === '<' || token.value === '}').map(token => token.offset));
    for (const match of source.matchAll(/(<[\w.:\-]*(?:\s+[^<>]*)?>|})([^<>\u007b\u007d]+)(?=<\/?[\w>]|\{)/g)) {
      if (!codeOffsets.has(match.index)) continue;
      const text = match[2].trim();
      if (/\p{L}/u.test(text) && !safe.has(text)) add(
        `${file}:${source.slice(0, match.index).split('\n').length}`, 'Hardcoded JSX text.',
        'Use a locale lookup or record an intentional safe literal.',
      );
    }
  }
  return violations;
}
