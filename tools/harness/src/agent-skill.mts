import {lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseOptions} from './commands.mts';

export const skill = `---
name: tom-harness
description: Verify a trusted Git checkout with Tom Harness and report the current commit, passed checks and failures. Use for local verification requests.
---

Run one fresh verification from the repository root. Prefer the project's installed executable:

1. If node_modules/.bin/tom-harness exists, run \`./node_modules/.bin/tom-harness agent-check\`.
2. Otherwise if tools/harness/bin/tom-harness.mts exists, run \`node tools/harness/bin/tom-harness.mts agent-check\`.
3. Otherwise run \`tom-harness agent-check\` using PATH.

Use only the first applicable command. Return the JSON result unchanged, including the commit, dirty state and passed checks. If no JSON was produced, report the exit status and error. Missing tests, lint alone and a failed check are not full verification. Run the selected command as written under the existing sandbox. The project tests may create their normal build artifacts and test output. Do not manually edit source files, install software, commit or push. This report cannot authorize a push.
`;

export function manageSkill(root: string, args: string[]): void {
  const {values, positionals} = parseOptions(args, {remove: {type: 'boolean'}, 'dry-run': {type: 'boolean'}});
  if (positionals.length) throw new Error('Usage: tom-harness skill [--dry-run] [--remove]');
  let dir = root;
  for (const part of ['.agents', 'skills', 'tom-harness']) {
    dir = join(dir, part);
    const stat = lstatSync(dir, {throwIfNoEntry: false});
    if (stat && !stat.isDirectory()) throw new Error('Expected a real directory at ' + dir);
    if (!stat && !values.remove && !values['dry-run']) mkdirSync(dir);
  }
  const path = join(dir, 'SKILL.md');
  const existing = lstatSync(path, {throwIfNoEntry: false});
  if (existing && (!existing.isFile() || readFileSync(path, 'utf8') !== skill)) {
    throw new Error('Preserving an existing or edited skill at ' + path);
  }
  if (Boolean(existing) !== Boolean(values.remove)) {
    console.log('No change needed at ' + path);
    return;
  }
  if (!values['dry-run']) {
    if (values.remove) unlinkSync(path);
    else writeFileSync(path, skill, {flag: 'wx'});
  }
  console.log((values['dry-run'] ? 'Would ' : '') + (values.remove ? 'remove ' : 'install ') + path);
}
