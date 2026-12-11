#!/usr/bin/env bash
# Run the shared runtime safety rule on the paths passed by Lefthook.
set -euo pipefail
[ "$#" -gt 0 ] || exit 0

cd "$(git rev-parse --show-toplevel)"
exec node --input-type=module - "$@" <<'JS'
import {loadHarnessConfig} from './tools/harness/src/config.mts'
import {checkTsRuntimeSafety} from './tools/harness/src/lint/ts-runtime-safety.mts'
import {within} from './tools/harness/src/paths.mts'

const root = process.cwd()
const config = loadHarnessConfig(root)
config.tsRuntimeSafety.roots = process.argv.slice(2).filter(file => !within(file, 'private'))
const violations = checkTsRuntimeSafety({root, config, codeFiles: [], cssFiles: [], archRatchet: {}})
for (const {file, message, fix} of violations) {
  console.error(`${file}: ${message} ${fix}`)
}
process.exitCode = Number(violations.length > 0)
JS
