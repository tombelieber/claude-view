import {createHash} from 'node:crypto';
import {existsSync, readFileSync, statSync} from 'node:fs';
import {delimiter, resolve} from 'node:path';
import type {HarnessConfig} from './config.mts';
import {physicalPath} from './paths.mts';

export const version = '1.2.0';

export function runtimeInputs(root: string, config: HarnessConfig): string {
  if (config.cache !== undefined && (!config.cache || typeof config.cache !== 'object' ||
    Array.isArray(config.cache) || Object.keys(config.cache).some(key => !['env', 'tools', 'files'].includes(key)))) {
    throw new Error('Invalid cache config. Use env, files and tools.');
  }
  const {env = [], files = [], tools = []} = config.cache ?? {};
  for (const list of [env, files, tools]) {
    if (!Array.isArray(list) || list.some(item => typeof item !== 'string' || !item)) {
      throw new Error('cache.env, files and tools must be arrays of non-empty strings.');
    }
  }
  const hash = createHash('sha256');
  const add = (value: unknown) => hash.update(JSON.stringify(value)).update('\0');
  add([version, process.platform, process.arch, process.execPath, process.versions, config.commands]);
  // Preserve absent vs empty values. Never serialize environment contents in a receipt.
  const names = new Set([...Object.keys(process.env), ...env]);
  for (const name of [...names].sort()) add([name, process.env[name] ?? null]);
  for (const file of files) {
    const path = physicalPath(root, file);
    if (!statSync(path).isFile()) throw new Error('Cache inputs must be regular files.');
    add([file, statSync(path).mode, createHash('sha256').update(readFileSync(path)).digest('hex')]);
  }
  for (const tool of new Set([config.packageManager, ...tools])) {
    const path = tool.includes('/')
      ? physicalPath(root, tool)
      : (process.env.PATH ?? '').split(delimiter).map(dir => resolve(root, dir, tool)).find(p => existsSync(p));
    if (!path || !statSync(path).isFile()) throw new Error('Cannot resolve cache tool ' + tool);
    const stat = statSync(path, {bigint: true});
    add([tool, path, String(stat.ino), String(stat.ctimeNs), String(stat.size)]);
    if (tools.includes(tool)) add(createHash('sha256').update(readFileSync(path)).digest('hex'));
  }
  return hash.digest('hex');
}
