import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Report, readJson } from './repo.mts'

export const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies'] as const

export type ExportTarget = string | null | ExportTarget[] | { [condition: string]: ExportTarget }
export type Manifest = {
  name?: string
  scripts?: Record<string, string>
  workspaces?: string[]
  exports?: ExportTarget
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}
export type Package = { dir: string; file: string; manifest: Manifest }

export function packageDirs(root: string, group: string) {
  return readdirSync(join(root, group), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => `${group}/${entry.name}`)
    .sort()
}

export function readPackages(root: string, dirs: string[], report: Report) {
  const packages: Package[] = []
  for (const dir of dirs) {
    const file = dir ? `${dir}/package.json` : 'package.json'
    try {
      const manifest = readJson<Manifest>(root, file)
      if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        report(file, 'Expected a manifest object.')
        continue
      }
      if (typeof manifest.name !== 'string' || !manifest.name) report(file, 'Missing package name.')
      for (const field of [...dependencyFields, 'peerDependencies'] as const) {
        const deps = manifest[field]
        if (
          deps !== undefined &&
          (!deps ||
            typeof deps !== 'object' ||
            Array.isArray(deps) ||
            Object.values(deps).some((range) => typeof range !== 'string' || !range))
        ) {
          report(file, `Invalid ${field}; expected a map of dependency ranges.`)
          delete manifest[field]
        }
      }
      packages.push({ dir, file, manifest })
    } catch (error) {
      report(file, `Cannot read manifest: ${(error as Error).message}`)
    }
  }
  return packages
}

export function workspaceFor(path: string, workspaces: Package[]) {
  return workspaces.find((workspace) => path.startsWith(`${workspace.dir}/`))
}

export function allowsDependency(source: Package, target: Package) {
  if (source === target) return true
  if (source.dir === 'packages/design-tokens') return false
  if (source.dir === 'packages/shared') return target.dir === 'packages/design-tokens'
  return target.dir.startsWith('packages/')
}

export function checkWorkspaces(root: Package, workspaces: Package[], report: Report) {
  const expected = ['apps/*', 'packages/*', 'sidecar']
  const declared = root.manifest.workspaces
  if (!Array.isArray(declared) || [...declared].sort().join(',') !== expected.join(',')) {
    report(root.file, `Expected workspaces: ${expected.join(', ')}.`)
  }
  const byName = new Map<string, Package>()
  for (const workspace of workspaces) {
    const { dir, file, manifest } = workspace
    const { exports } = manifest
    if (manifest.name && byName.has(manifest.name)) {
      report(
        file,
        `Workspace name "${manifest.name}" is already used by ${byName.get(manifest.name)?.file}.`,
      )
    }
    if (manifest.name) byName.set(manifest.name, workspace)
    if (
      dir.startsWith('packages/') &&
      (!exports ||
        typeof exports !== 'object' ||
        Array.isArray(exports) ||
        !Object.keys(exports).length ||
        Object.keys(exports).some((key) => key !== '.' && !key.startsWith('./')))
    ) {
      report(file, 'Packages must declare an explicit exports map.')
    }
  }

  for (const source of workspaces) {
    for (const field of [...dependencyFields, 'peerDependencies'] as const) {
      for (const [name, range] of Object.entries(source.manifest[field] ?? {})) {
        const target = byName.get(name)
        if (!target && (range.startsWith('workspace:') || name.startsWith('@claude-view/'))) {
          report(source.file, `Unknown workspace dependency "${name}".`)
        }
        if (target && (target === source || !allowsDependency(source, target))) {
          report(source.file, `${source.dir} cannot depend on ${target.dir} (${field}).`)
        }
      }
    }
  }
}
