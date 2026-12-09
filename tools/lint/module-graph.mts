import { dirname, join, normalize } from 'node:path'
import ts from 'typescript'
import { type Report, typescriptFile } from './repo.mts'
import { allowsDependency, type ExportTarget, type Package, workspaceFor } from './workspaces.mts'

const extensions = ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.d.mts', '.d.cts']

function substitutions(rules: Record<string, unknown>, specifier: string) {
  if (Object.hasOwn(rules, specifier)) return { key: specifier, wildcard: '' }
  for (const key of Object.keys(rules).sort((a, b) => b.indexOf('*') - a.indexOf('*'))) {
    if (!key.includes('*')) continue
    const [prefix, suffix] = key.split('*')
    if (
      specifier.startsWith(prefix) &&
      specifier.endsWith(suffix) &&
      specifier.length >= prefix.length + suffix.length
    ) {
      return { key, wildcard: specifier.slice(prefix.length, specifier.length - suffix.length) }
    }
  }
}

function exportPaths(target: ExportTarget): string[] {
  if (typeof target === 'string') return [target]
  if (Array.isArray(target)) return target.flatMap(exportPaths)
  return target ? Object.values(target).flatMap(exportPaths) : []
}

function resolveModule(path: string, modules: Map<string, string>) {
  const normalized = normalize(path)
  if (modules.has(normalized)) return normalized
  const sourcePath = normalized.replace(/\.[cm]?jsx?$/, '')
  for (const extension of extensions) {
    if (modules.has(sourcePath + extension)) return sourcePath + extension
    const index = join(normalized, `index${extension}`)
    if (modules.has(index)) return index
  }
}

function workspaceAliases(root: string, workspaces: Package[]) {
  return new Map(
    workspaces.map(({ dir }) => {
      const config = ts.readConfigFile(join(root, dir, 'tsconfig.json'), ts.sys.readFile).config
      const { paths = {}, baseUrl = '.' } = config?.compilerOptions ?? {}
      return [dir, { paths: paths as Record<string, string[]>, base: join(dir, baseUrl) }]
    }),
  )
}

function checkCycles(graph: Map<string, string[]>, report: Report) {
  const visited = new Set<string>()
  const inPath = new Set<string>()
  const path: string[] = []
  function visit(file: string) {
    if (inPath.has(file)) {
      report(file, `Circular dependency: ${[...path.slice(path.indexOf(file)), file].join(' → ')}.`)
      return
    }
    if (visited.has(file)) return
    visited.add(file)
    inPath.add(file)
    path.push(file)
    for (const next of graph.get(file) ?? []) visit(next)
    path.pop()
    inPath.delete(file)
  }
  for (const file of graph.keys()) visit(file)
}

export function checkModuleGraph(
  root: string,
  files: Map<string, string>,
  workspaces: Package[],
  report: Report,
) {
  const modules = new Map(
    [...files].filter(
      ([file]) => typescriptFile.test(file) && /^(?:apps|packages|sidecar|tools)\//.test(file),
    ),
  )
  const byName = new Map(workspaces.map((workspace) => [workspace.manifest.name, workspace]))
  const aliases = workspaceAliases(root, workspaces)
  const graph = new Map<string, string[]>()

  for (const [file, source] of modules) {
    const owner = workspaceFor(file, workspaces)
    const edges = new Set<string>()
    const imports = ts.preProcessFile(source, true, true)
    for (const reference of [...imports.importedFiles, ...imports.referencedFiles]) {
      const specifier = reference.fileName
      const relative = specifier.startsWith('.') || imports.referencedFiles.includes(reference)
      let targets: string[] = []
      if (relative) {
        const target = join(dirname(file), specifier)
        const workspace = workspaceFor(target, workspaces)
        if (owner && workspace && workspace !== owner) {
          report(
            file,
            `Cross-workspace relative import "${specifier}"; use ${workspace.manifest.name} exports.`,
          )
        }
        targets = [target]
      } else {
        const packageName = specifier
          .split('/')
          .slice(0, specifier.startsWith('@') ? 2 : 1)
          .join('/')
        const workspace = byName.get(packageName)
        if (workspace) {
          if (owner && !allowsDependency(owner, workspace)) {
            report(
              file,
              `Import "${specifier}" violates the ${owner.dir} → ${workspace.dir} layer boundary.`,
            )
          }
          const subpath =
            specifier === packageName ? '.' : `.${specifier.slice(packageName.length)}`
          const exports = workspace.manifest.exports
          if (exports && typeof exports === 'object' && !Array.isArray(exports)) {
            const match = substitutions(exports, subpath)
            if (match)
              targets = exportPaths(exports[match.key]).map((path) =>
                join(workspace.dir, path.replaceAll('*', match.wildcard)),
              )
          }
        }
        const alias = owner && aliases.get(owner.dir)
        const match = alias && substitutions(alias.paths, specifier)
        if (alias && match) {
          const paths = alias.paths[match.key].map((path) =>
            join(alias.base, path.replaceAll('*', match.wildcard)),
          )
          for (const path of paths) {
            const target = workspaceFor(path, workspaces)
            if (owner && target && !allowsDependency(owner, target)) {
              report(
                file,
                `Alias "${specifier}" violates the ${owner.dir} → ${target.dir} layer boundary.`,
              )
            }
          }
          targets.unshift(...paths)
        }
      }
      for (const target of targets) {
        const resolved = resolveModule(target, modules)
        if (resolved) edges.add(resolved)
      }
    }
    graph.set(file, [...edges].sort())
  }
  checkCycles(graph, report)
  return modules.size
}
