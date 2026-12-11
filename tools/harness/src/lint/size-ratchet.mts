import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {readRatchet, type SizeOverride, type SizeRatchet} from './files.mts';
import type {HarnessViolation, LintContext} from './types.mts';

const testFilePattern = /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures|test-utils|stories|generated)(?:\/|$)|(?:\.(?:test|spec|stories)|\.d)\.[cm]?[jt]sx?$|(?:^|\/)(?:tests?_.+|.+_tests?|.*test_support)\.rs$/;

export function checkSizeRatchet({root, config, codeFiles}: LintContext): HarnessViolation[] {
  const ratchet = readRatchet<SizeRatchet | SizeOverride[]>(root, config.sizeRatchetFile, {});
  const overrides = Array.isArray(ratchet) ? ratchet : ratchet.overrides;
  const flatBaselines = !Array.isArray(ratchet)
    ? Object.fromEntries(Object.entries(ratchet).filter((entry): entry is [string, number] => entry[0] !== 'maxLines' && typeof entry[1] === 'number'))
    : {};
  const limits = {
    ...flatBaselines,
    ...(Array.isArray(ratchet) ? {} : ratchet.legacyBaselines),
    ...(Array.isArray(overrides) ? Object.fromEntries(overrides.map(entry => ['file' in entry ? entry.file : entry.path, entry.maxLines])) : overrides),
    ...config.sizeRatchetOverrides,
  };
  const max = Array.isArray(ratchet) || ratchet.maxLines === undefined ? config.maxLines : Math.min(config.maxLines, ratchet.maxLines);
  const violations: HarnessViolation[] = [];
  for (const file of codeFiles) {
    if (config.sizeRatchetSkipTests && testFilePattern.test(file)) continue;
    const source = readFileSync(join(root, file), 'utf8');
    const lines = source ? source.split(/\r\n|\n|\r/).length - Number(/[\r\n]$/.test(source)) : 0;
    const cap = limits[file] ?? max;
    if (lines <= cap) continue;
    violations.push({
      rule: 'size-ratchet', file,
      message: `${file} has ${lines} lines (ratchet cap ${cap}).`,
      fix: 'Split unrelated responsibilities or explicitly record the legacy baseline.',
    });
  }
  return violations;
}
