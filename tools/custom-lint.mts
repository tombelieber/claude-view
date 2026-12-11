import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import ts from 'typescript'
import { cargoPackageName, tsExport } from './cargo-workspace.mts'
import type { HarnessViolation, LintContext } from './harness/src/checks.mts'
import { git, nulPaths } from './harness/src/git.mts'
import { createModuleResolver } from './harness/src/lint/module-resolution.mts'
import { within } from './harness/src/paths.mts'
import { readPackage } from './harness/src/project.mts'
import { verifySpecCoverage } from './web-e2e-shards.mts'

type Report = (file: string, message: string, fix: string) => void
const workspacePatterns = ['apps/*', 'packages/*', 'sidecar']
const isWorkspace = (dir: string) => /^(?:apps\/[^/]+|packages\/[^/]+|sidecar)$/.test(dir)
const dependencyFields = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const

function allowsDependency(source: string, target: string) {
  if (source === target) return true
  if (source === 'packages/design-tokens') return false
  if (source === 'packages/shared') return target === 'packages/design-tokens'
  return target.startsWith('packages/')
}

function checkWorkspaceLayers(ctx: LintContext, report: Report) {
  const { root, config, codeFiles } = ctx
  const declared = readPackage(root).workspaces
  if (
    !Array.isArray(declared) ||
    JSON.stringify([...declared].sort()) !== JSON.stringify(workspacePatterns)
  ) {
    report(
      'package.json',
      'Unexpected Bun workspace layout.',
      `Declare ${workspacePatterns.join(', ')}.`,
    )
  }

  const dirs = config.workspaces.filter(isWorkspace)
  for (const parent of ['apps', 'packages']) {
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      const dir = `${parent}/${entry.name}`
      if (entry.isDirectory() && !entry.name.startsWith('.') && !dirs.includes(dir)) {
        report(`${dir}/package.json`, 'Workspace manifest is missing.', 'Add the package manifest.')
      }
    }
  }
  const workspaces = new Map(dirs.map((dir) => [dir, readPackage(root, dir)]))
  const byName = new Map<string, string>()
  for (const [dir, manifest] of workspaces) {
    const file = `${dir}/package.json`
    const name = manifest.name
    if (
      !name ||
      !(name.startsWith('@claude-view/') || (dir === 'sidecar' && name === 'claude-view-sidecar'))
    ) {
      report(
        file,
        'Unexpected workspace package name.',
        'Use the repository package scope and keep the Sidecar package name.',
      )
    } else if (byName.has(name)) {
      report(file, `Duplicate workspace name "${name}".`, 'Give each workspace a unique name.')
    } else {
      byName.set(name, dir)
    }
    const keys = Object.keys(manifest.exports ?? {})
    if (
      dir.startsWith('packages/') &&
      (!keys.length || keys.some((key) => key !== '.' && !key.startsWith('./')))
    ) {
      report(file, 'Missing explicit package exports map.', 'Declare the public entry points.')
    }
  }

  for (const [dir, manifest] of workspaces) {
    for (const field of dependencyFields) {
      for (const [name, range] of Object.entries(manifest[field] ?? {})) {
        const target = byName.get(name)
        if (!target && (range.startsWith('workspace:') || name.startsWith('@claude-view/'))) {
          report(
            `${dir}/package.json`,
            `Unknown workspace dependency "${name}".`,
            'Use a declared workspace package.',
          )
        } else if (target && (target === dir || !allowsDependency(dir, target))) {
          report(
            `${dir}/package.json`,
            `${dir} cannot depend on ${target} (${field}).`,
            'Keep dependencies directed toward shared packages.',
          )
        }
      }
    }
  }

  const modules = new Set(codeFiles.filter((file) => /\.[cm]?[jt]sx?$/.test(file)))
  const resolveModule = createModuleResolver(ctx, modules)
  const ownerOf = (file: string) => dirs.find((dir) => within(file, dir))
  for (const file of modules) {
    const owner = ownerOf(file)
    if (!owner) continue
    const { importedFiles, referencedFiles } = ts.preProcessFile(
      readFileSync(join(root, file), 'utf8'),
      true,
      true,
    )
    for (const reference of [...importedFiles, ...referencedFiles]) {
      const specifier = reference.fileName
      if (specifier.startsWith('.') || referencedFiles.includes(reference)) {
        const target = ownerOf(join(dirname(file), specifier))
        if (target && target !== owner) {
          report(
            file,
            `Cross-workspace relative import "${specifier}".`,
            `Use ${workspaces.get(target)?.name} exports.`,
          )
        }
        continue
      }
      const name = specifier
        .split('/')
        .slice(0, specifier.startsWith('@') ? 2 : 1)
        .join('/')
      const resolved = resolveModule(file, specifier)
      const target = (resolved && ownerOf(resolved)) || byName.get(name)
      if (target && !allowsDependency(owner, target)) {
        report(
          file,
          `Import "${specifier}" violates the ${owner} → ${target} layer boundary.`,
          'Import from an allowed workspace layer.',
        )
      }
    }
  }
}

function checkCargoWorkspace({ root, codeFiles }: LintContext, report: Report) {
  const rawCargo =
    /(?:^|[\s;&|()"'\x60/])cargo(?:\s+\+\S+)?\s+(?:build|test|check|clippy|run|bench|doc)\b/
  for (const [name, script] of Object.entries(readPackage(root).scripts ?? {})) {
    if (rawCargo.test(script)) {
      report(
        'package.json',
        `Script "${name}" runs heavy Cargo work directly.`,
        'Run it through ./scripts/cq.',
      )
    }
  }

  const generator = 'scripts/generate-types.sh'
  const codegen = readFileSync(join(root, generator), 'utf8')
  const selected = new Set(
    [...codegen.matchAll(/^[^#\n]*scripts\/cq["']?\s+test\s+-p\s+([\w-]+)\b/gm)].map(
      (match) => match[1],
    ),
  )
  const exports = new Set<string>()
  for (const file of codeFiles) {
    const crate = file.match(/^(crates\/[^/]+)\/src\/.*\.rs$/)?.[1]
    if (crate && !exports.has(crate) && tsExport.test(readFileSync(join(root, file), 'utf8'))) {
      exports.add(crate)
    }
  }
  for (const crate of exports) {
    const name = cargoPackageName(root, crate)
    if (!selected.has(name)) {
      report(
        generator,
        `Missing ts-rs export test run for ${name}.`,
        'Run the crate export tests through ./scripts/cq.',
      )
    }
  }
}

function checkLocalBiome(root: string, report: Report) {
  const files = nulPaths(
    git(root, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'scripts',
      'lefthook.yml',
    ]),
  )
  for (const file of new Set(files)) {
    const absolute = join(root, file)
    if (!lstatSync(absolute, { throwIfNoEntry: false })?.isFile()) continue
    if (/^(?!\s*#)[^\n]*\bbunx\s+(?:--bun\s+)?biome\b/m.test(readFileSync(absolute, 'utf8'))) {
      report(
        file,
        'Invokes Biome through bunx.',
        'Use the installed Biome binary or a root Biome script.',
      )
    }
  }
}

export function runCustomLint(ctx: LintContext): HarnessViolation[] {
  const violations: HarnessViolation[] = []
  const report =
    (rule: string): Report =>
    (file, message, fix) => {
      violations.push({ rule, file, message, fix })
    }
  checkWorkspaceLayers(ctx, report('claude-view-workspaces'))
  checkCargoWorkspace(ctx, report('claude-view-cargo'))
  checkLocalBiome(ctx.root, report('claude-view-local-biome'))

  const e2e = report('claude-view-e2e')
  const [webCommand, ...extra] = ctx.config.shards.web ?? []
  if (webCommand !== 'test:e2e:local' || extra.length) {
    e2e(
      'harness.config.json',
      'The Web shard must run the local E2E runner once.',
      'Set shards.web to ["test:e2e:local"].',
    )
  }
  try {
    verifySpecCoverage(ctx.root)
  } catch (error) {
    e2e('tools/web-e2e-shards.mts', (error as Error).message, 'Assign each spec to one shard.')
  }
  return violations
}
