import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Report, cargoPackageName, gitPaths, tsExport } from './repo.mts'

const rawCargo =
  /(?:^|[\s;&|()"'\x60/])cargo(?:\s+\+\S+)?\s+(?:build|test|check|clippy|run|bench|doc)\b/
const bunxBiome = /\bbunx\s+(?:--bun\s+)?biome\b/

export function checkLocalCiPolicy(
  root: string,
  scripts: Record<string, string>,
  sources: Map<string, string>,
  report: Report,
) {
  const files = gitPaths(root, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    '.github/workflows',
    'lefthook.yml',
    'scripts',
  ])
  for (const file of [...new Set(files)].sort()) {
    let content: string
    try {
      content = readFileSync(join(root, file), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      continue
    }
    if (
      /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(file) &&
      file !== '.github/workflows/release.yml'
    ) {
      report(file, 'Only release.yml is allowed in .github/workflows.')
    }
    if (
      (file === 'lefthook.yml' || file.startsWith('scripts/')) &&
      content.split('\n').some((line) => !/^\s*#/.test(line) && bunxBiome.test(line))
    ) {
      report(file, 'Use ./node_modules/.bin/biome or a root Biome script.')
    }
  }
  for (const [name, script] of Object.entries(scripts)) {
    if (rawCargo.test(script))
      report('package.json', `Script "${name}" must run heavy Cargo commands through ./scripts/cq.`)
  }
  const generator = 'scripts/generate-types.sh'
  const codegen = readFileSync(join(root, generator), 'utf8')
  const selected = new Set(
    [...codegen.matchAll(/^[^#\n]*scripts\/cq["']?\s+test\s+-p\s+([\w-]+)\b/gm)].map(
      (match) => match[1],
    ),
  )
  const exporting = new Set<string>()
  for (const [file, content] of sources) {
    const crate = file.match(/^(crates\/[^/]+)\/src\/.*\.rs$/)?.[1]
    if (crate && tsExport.test(content)) exporting.add(crate)
  }
  for (const crate of exporting) {
    const name = cargoPackageName(root, crate)
    if (!selected.has(name)) report(generator, `Missing ts-rs export test run for ${name}.`)
  }
}
