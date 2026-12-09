import type { Report } from './repo.mts'
import { dependencyFields, type Package } from './workspaces.mts'

export function checkDepParity(packages: Package[], workspaceNames: Set<string>, report: Report) {
  const versions = new Map<string, { range: string; file: string }>()
  for (const { file, manifest } of packages) {
    // Peers declare supported consumer versions rather than an installed version.
    for (const field of dependencyFields) {
      for (const [dependency, range] of Object.entries(manifest[field] ?? {}).sort()) {
        if (workspaceNames.has(dependency)) continue
        const existing = versions.get(dependency)
        if (!existing) versions.set(dependency, { range, file })
        else if (existing.range !== range) {
          report(
            file,
            `${dependency}@${range} differs from ${dependency}@${existing.range} in ${existing.file}.`,
          )
        }
      }
    }
  }
}
