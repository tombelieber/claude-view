import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {HarnessViolation, LintContext} from './types.mts';

export function checkSupplyChain({root, config}: LintContext): HarnessViolation[] {
  const file = 'bunfig.toml';
  const path = join(root, file);
  const minimum = config.supplyChain.minReleaseAgeSec ?? 259200;
  let section = '';
  const ages: number[] = [];
  if (existsSync(path)) {
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const table = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
      if (table) section = table[1].trim();
      const entry = /^\s*minimumReleaseAge\s*=\s*([\d]+(?:_[\d]+)*)\s*(?:#.*)?$/.exec(line);
      if (entry && section === 'install') ages.push(Number(entry[1].replaceAll('_', '')));
    }
  }
  return ages.length === 1 && Number.isSafeInteger(ages[0]) && ages[0] >= minimum ? [] : [{
    rule: 'supply-chain', file,
    message: `Bun [install] minimumReleaseAge must be at least ${minimum} seconds.`,
    fix: `Set minimumReleaseAge = ${minimum} in the [install] table.`,
  }];
}
