import {chmodSync, existsSync, lstatSync, mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {execute} from './commands.mts';
import {hookFiles} from './lint/local-ci.mts';

export interface HookOptions {
  preserve?: boolean;
}

export function installHooks(root: string, {preserve = true}: HookOptions = {}): string[] {
  const dir = join(root, '.githooks');
  if (lstatSync(dir, {throwIfNoEntry: false})?.isSymbolicLink()) throw new Error('.githooks must be a repository directory.');
  for (const file of hookFiles) {
    const stat = lstatSync(join(root, file), {throwIfNoEntry: false});
    if (stat && !stat.isFile()) throw new Error(`${file} must be a regular file.`);
  }
  execute('git', ['config', 'core.hooksPath', '.githooks'], root, true);
  mkdirSync(dir, {recursive: true});
  for (const [file, command] of hookFiles.map((file, index) => [file, index === 0 ? 'lint' : 'check --allow-cached'])) {
    const path = join(root, file);
    if (!existsSync(path) || !preserve) writeFileSync(path, [
      '#!/bin/sh',
      'set -eu',
      'cd "$(git rev-parse --show-toplevel)"',
      'if [ -f tools/harness/bin/tom-harness.mts ]; then',
      `  exec node tools/harness/bin/tom-harness.mts ${command}`,
      'fi',
      `exec tom-harness ${command}`,
      '',
    ].join('\n'));
    chmodSync(path, 0o755);
  }
  return hookFiles;
}
