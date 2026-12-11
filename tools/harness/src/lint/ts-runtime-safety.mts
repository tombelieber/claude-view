import {lstatSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {walkFiles} from '../paths.mts';
import {tokenize} from './source-tokens.mts';
import type {HarnessViolation, LintContext} from './types.mts';

const operations = new Set(['values', 'keys', 'entries']);

export function checkTsRuntimeSafety({root, config, codeFiles}: LintContext): HarnessViolation[] {
  const roots = config.tsRuntimeSafety.roots;
  const files = roots ? walkFiles(root, roots, config.excludeDirs) : codeFiles;
  const violations: HarnessViolation[] = [];
  for (const file of files.filter(file => /\.[cm]?tsx?$/.test(file))) {
    if (!lstatSync(join(root, file)).isFile()) continue;
    const source = readFileSync(join(root, file), 'utf8');
    const tokens = tokenize(source);
    for (let i = 0; i < tokens.length - 4; i++) {
      if (tokens[i].kind !== 'word' || tokens[i].value !== 'Object' || tokens[i + 1].value !== '.' ||
          !operations.has(tokens[i + 2].value) || tokens[i + 3].value !== '(' || tokens[i - 1]?.value === '?') continue;
      let end = i + 4;
      let depth = 1;
      while (end < tokens.length && depth > 0) {
        const token = tokens[end++];
        if (token.kind !== 'punct') continue;
        if (token.value === '(') depth++;
        if (token.value === ')') depth--;
      }
      const args = tokens.slice(i + 4, end - 1).filter(token => token.kind !== 'string');
      if (args.some(token => ['??', '?'].includes(token.value))) continue;
      const expression = args.map(token => token.value).join('');
      if (!/^[\w$]+(?:(?:\.|\?\.)[\w$]+)+!?$/.test(expression.replace(/^\((.*)\)$/, '$1'))) continue;
      const line = source.slice(0, tokens[i].offset).split('\n').length;
      violations.push({
        rule: 'ts-runtime-safety', file: `${file}:${line}`,
        message: `Object.${tokens[i + 2].value} reads a property that could be nullish at runtime.`,
        fix: 'Provide an empty-object fallback with ?? or a ternary guard.',
      });
    }
  }
  return violations;
}
