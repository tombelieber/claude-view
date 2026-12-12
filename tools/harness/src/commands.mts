import {execFileSync, spawnSync} from 'node:child_process';
import {parseArgs, type ParseArgsConfig} from 'node:util';
import {loadHarnessConfig, type HarnessConfig} from './config.mts';
import {readPackage} from './project.mts';

export function parseOptions<T extends NonNullable<ParseArgsConfig['options']>>(args: string[], options: T) {
  return parseArgs({args, options, allowPositionals: true, strict: true});
}

export function shell(command: string, root: string, stderrOnly = false): number {
  const result = spawnSync(command, {cwd: root, shell: true, stdio: stderrOnly ? ['ignore', 2, 2] : 'inherit'});
  if (result.error) throw result.error;
  return result.status ?? 1;
}

export function execute(file: string, args: string[], cwd: string, silent: boolean, env?: NodeJS.ProcessEnv): string {
  try {
    return execFileSync(file, args, {
      cwd, env, encoding: 'utf8', stdio: silent ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      maxBuffer: 16 * 1024 * 1024,
    }) ?? '';
  } catch (error) {
    const details = (error as {stderr?: string}).stderr?.trim();
    if (details) throw new Error(`${file}: ${details}`, {cause: error});
    throw error;
  }
}

export function namedCommand(root: string, name: string, config: HarnessConfig): string {
  const script = /^[\w:.-]+$/.test(name) && Object.hasOwn(readPackage(root).scripts ?? {}, name);
  const manager = config.packageManager === 'auto' ? loadHarnessConfig(root).packageManager : config.packageManager;
  return script ? `${manager} run ${name}` : name;
}

export function integerOption(value: string | undefined, fallback: number, name: string, min: number): number {
  const result = value === undefined ? fallback : /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(result) || result < min) throw new Error(`${name} must be an integer >= ${min}.`);
  return result;
}
