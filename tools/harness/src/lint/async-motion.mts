import {existsSync, readFileSync} from 'node:fs';
import {checkedPath} from '../paths.mts';
import type {HarnessViolation, LintContext} from './types.mts';

const required = [
  ['[aria-busy="true"]', /\[\s*aria-busy\s*=\s*(["'])true\1\s*\]/],
  ['@keyframes shell-spin', /@keyframes\s+shell-spin\s*\{/],
  ['@media (prefers-reduced-motion: reduce)', /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/],
] as const;

export function checkAsyncMotion({root, config}: LintContext): HarnessViolation[] {
  const file = config.motionCss;
  if (!file) return [];
  const path = checkedPath(root, file);
  const css = existsSync(path) ? readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') : '';
  return required.filter(([, pattern]) => !pattern.test(css)).map(([token]) => ({
    rule: 'async-motion-ux', file, message: `Missing required async motion token "${token}".`,
    fix: `Add ${token} to ${file}.`,
  }));
}
