import {lstatSync, readFileSync} from 'node:fs';
import {extname, join} from 'node:path';
import {walkFiles} from '../paths.mts';
import {scriptExtensions} from './files.mts';
import {tokenize, type SourceToken} from './source-tokens.mts';
import type {HarnessViolation, LintContext} from './types.mts';

// Split either call arguments or object properties without splitting nested expressions.
function parts(tokens: SourceToken[], open: number): SourceToken[][] {
  const result: SourceToken[][] = [];
  let start = open + 1;
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    const {kind, value} = tokens[i];
    if (kind !== 'punct') continue;
    if (['(', '{', '['].includes(value)) depth++;
    else if ([')', '}', ']'].includes(value)) {
      if (!depth) {
        if (tokens[open].value === '{' && i !== tokens.length - 1) return [];
        result.push(tokens.slice(start, i));
        return result;
      }
      depth--;
    } else if (value === ',' && !depth) {
      result.push(tokens.slice(start, i));
      start = i + 1;
    }
  }
  return result;
}

function hasContext(options: SourceToken[] = []): boolean {
  if (options[0]?.kind !== 'punct' || options[0].value !== '{' || options.at(-1)?.value !== '}') return false;
  return parts(options, 0).some(property =>
    property[0]?.kind === 'word' && property[0].value === 'context' &&
    (property.length === 1 || property[1].kind === 'punct' && property[1].value === ':'));
}

function unsafeAspect(aspect: SourceToken[] = []): boolean {
  const values = aspect.map(token => token.kind === 'string' ? '' : token.value);
  if (values.some((value, i) => ['max', '??', '?'].includes(value) ||
      (value === '|' && values[i + 1] === '|'))) return false;
  const global = (i: number) => ['window', 'globalThis'].includes(values[i]) && values[i + 1] === '.';
  const member = (i: number) => ['.', '?.'].includes(values[i - 1]);
  return values.some((value, i) => {
    if (value !== '/' || values[i - 1] !== 'innerWidth') return false;
    if (member(i - 1) && (!global(i - 3) || member(i - 3))) return false;
    return values[global(i + 1) ? i + 3 : i + 1] === 'innerHeight';
  });
}

export function checkWebglSafety({root, config, codeFiles}: LintContext): HarnessViolation[] {
  const roots = config.webglSafety.roots;
  const files = (roots ? walkFiles(root, roots, config.excludeDirs) : codeFiles)
    .filter(file => scriptExtensions.has(extname(file)) && !/(?:^|\/)(?:__tests__\/|.*\.(?:test|spec)\.[^.]+$)/.test(file));
  const violations: HarnessViolation[] = [];
  for (const file of files) {
    const path = join(root, file);
    if (!lstatSync(path).isFile()) continue;
    const source = readFileSync(path, 'utf8');
    if (!source.includes('WebGLRenderer') && !source.includes('PerspectiveCamera')) continue;
    const tokens = tokenize(source);
    for (const [i, token] of tokens.entries()) {
      if (token.kind !== 'word' || token.value !== 'new') continue;
      let j = i + 1;
      while (tokens[j]?.kind === 'word' && tokens[j + 1]?.kind === 'punct' && tokens[j + 1].value === '.') j += 2;
      if (tokens[j]?.kind !== 'word' || tokens[j + 1]?.kind !== 'punct' || tokens[j + 1].value !== '(') continue;
      const name = tokens[j].value;
      if (name !== 'WebGLRenderer' && name !== 'PerspectiveCamera') continue;
      const args = parts(tokens, j + 1);
      if (name === 'WebGLRenderer' ? hasContext(args[0]) : !unsafeAspect(args[1])) continue;
      const line = source.slice(0, token.offset).split('\n').length;
      violations.push({
        rule: 'webgl-safety', file: `${file}:${line}`,
        ...(name === 'WebGLRenderer' ? {
          message: 'new WebGLRenderer() without a pre-created fallback context crashes on strict GPU drivers.',
          fix: 'Create a WebGL 2 context through a fallback ladder (relaxing antialias and powerPreference) and pass { context } to WebGLRenderer.',
        } : {
          message: 'PerspectiveCamera aspect divides innerWidth / innerHeight directly, producing NaN on 0x0 background tabs.',
          fix: 'Clamp both dimensions with Math.max(1, innerWidth || 0) / Math.max(1, innerHeight || 0).',
        }),
      });
    }
  }
  return violations;
}
