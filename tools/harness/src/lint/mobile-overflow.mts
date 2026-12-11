import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {HarnessViolation, LintContext} from './types.mts';

function withoutMinmax(value: string): string {
  let result = '';
  let end = 0;
  for (const match of value.matchAll(/\bminmax\s*\(/gi)) {
    if (match.index < end) continue;
    result += value.slice(end, match.index) + ' ';
    end = match.index + match[0].length;
    let depth = 1;
    while (depth && end < value.length) {
      const char = value[end++];
      if (char === '(') depth++;
      if (char === ')') depth--;
    }
  }
  return result + value.slice(end);
}

export function checkMobileOverflow({root, cssFiles}: LintContext): HarnessViolation[] {
  const violations: HarnessViolation[] = [];
  for (const file of cssFiles) {
    const source = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
    for (const match of source.matchAll(/\bgrid-template-columns\s*:\s*([^;{}]+)/gi)) {
      if (!/\b\d*\.?\d+fr\b/i.test(withoutMinmax(match[1]))) continue;
      violations.push({
        rule: 'mobile-overflow-layout', file: `${file}:${source.slice(0, match.index).split('\n').length}`,
        message: 'Bare fr track in grid-template-columns can overflow narrow viewports.',
        fix: 'Wrap flexible tracks in minmax(0, 1fr).',
      });
    }
    for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/(?:^|;)\s*margin-inline\s*:\s*auto\b/i.test(body) ||
          !/(?:^|;)\s*max-width\s*:/i.test(body) || /(?:^|;)\s*width\s*:/i.test(body)) continue;
      violations.push({
        rule: 'mobile-overflow-layout', file,
        message: `Selector "${selector.trim()}" uses margin-inline: auto and max-width without an explicit width.`,
        fix: 'Declare an explicit width such as width: min(100%, <max>).',
      });
    }
  }
  return violations;
}
