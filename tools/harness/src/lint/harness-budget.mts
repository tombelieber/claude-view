import {existsSync, lstatSync, readFileSync} from 'node:fs';
import {checkedPath, readJson, walkFiles} from '../paths.mts';
import {tokenize} from './source-tokens.mts';
import type {HarnessViolation, LintContext} from './types.mts';

function readShardList(root: string, file: string, name: string): string[] | undefined {
  const path = checkedPath(root, file);
  if (!existsSync(path)) return undefined;
  const tokens = tokenize(readFileSync(path, 'utf8'));
  const declaration = tokens.findIndex((token, i) => token.value === 'const' && tokens[i + 1]?.value === name);
  if (declaration < 0) return undefined;
  const equals = tokens.findIndex((token, i) => i > declaration && token.value === '=');
  if (equals < 0 || tokens[equals + 1]?.value !== '[') return undefined;
  const shards: string[] = [];
  for (const token of tokens.slice(equals + 2)) {
    if (token.kind === 'punct' && token.value === ']') return shards;
    if (token.kind === 'string') shards.push(token.value);
    else if (token.value !== ',') return undefined;
  }
  return undefined;
}

export function checkHarnessBudget({root, config}: LintContext): HarnessViolation[] {
  const {budgetsFile = 'tools/speed-budgets.json', shardSync} = config.harnessBudget;
  const violations: HarnessViolation[] = [];
  const add = (file: string, message: string, fix: string) => violations.push({rule: 'harness-budget', file, message, fix});
  const path = checkedPath(root, budgetsFile);
  let maxBuilds = 1;
  if (existsSync(path)) {
    try {
      const budgets = readJson<Record<string, unknown>>(path);
      if (!budgets || typeof budgets !== 'object' || Array.isArray(budgets) || !Object.keys(budgets).length)
        throw new Error('Expected a nonempty object.');
      for (const [key, value] of Object.entries(budgets)) {
        if (key === 'maxPackageBuildsPerTestFile' && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
          maxBuilds = value;
        } else if (key === 'maxPackageBuildsPerTestFile' || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
          add(budgetsFile, `Invalid speed budget for ${key}.`, 'Use a positive finite duration or a nonnegative integer build count.');
        }
      }
    } catch {
      add(budgetsFile, 'Invalid speed budget file.', 'Use a JSON object containing numeric speed budgets.');
    }
  }
  const builds = new Map<string, string>();
  for (const file of walkFiles(root, ['test', 'tests', ...config.sourceRoots], config.excludeDirs)) {
    if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file) || !lstatSync(checkedPath(root, file)).isFile()) continue;
    const tokens = tokenize(readFileSync(checkedPath(root, file), 'utf8'));
    const counts = new Map<string, number>();
    for (const [i, token] of tokens.entries()) {
      if (token.kind !== 'word' || !/^(?:package|build)(?:[A-Z][\w$]*)?(?:Worker|App|Package|Bundle|Web)$/.test(token.value) ||
          /cache/i.test(token.value) || tokens[i + 1]?.value !== '(' ||
          ['function', '.', '?.'].includes(tokens[i - 1]?.value)) continue;
      counts.set(token.value, (counts.get(token.value) ?? 0) + 1);
    }
    for (const [name, count] of counts) {
      const prior = builds.get(name);
      if (count > maxBuilds || (maxBuilds === 1 && prior)) add(
        file, `Repeated uncached package build ${name}${prior ? ` (also seen in ${prior})` : ''}.`,
        'Reuse a cached package build across tests.',
      );
      builds.set(name, file);
    }
  }
  if (shardSync) {
    const runner = readShardList(root, shardSync.runnerFile, shardSync.runnerConst);
    const verify = readShardList(root, shardSync.verifyFile, shardSync.verifyConst);
    const sorted = (list: string[]) => JSON.stringify([...list].sort());
    if (!runner || !verify || new Set(runner).size !== runner.length || sorted(runner) !== sorted(verify)) {
      add(shardSync.verifyFile, 'Runner and verifier shard lists differ or cannot be read.', 'Keep both shard constants as matching arrays of unique names.');
    }
  }
  return violations;
}
