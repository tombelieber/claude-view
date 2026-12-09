import { checkDepParity } from './lint/dep-parity.mts'
import { checkDocFreshness } from './lint/doc-freshness.mts'
import { checkLocalCiPolicy } from './lint/local-ci-policy.mts'
import { checkModuleGraph } from './lint/module-graph.mts'
import { readSources, repoRoot } from './lint/repo.mts'
import { checkSizeRatchet } from './lint/size-ratchet.mts'
import { checkWorkspaces, packageDirs, readPackages } from './lint/workspaces.mts'

const start = performance.now()
const violations: string[] = []
const report = (file: string, message: string) => violations.push(`${file}: ${message}`)
const [root] = readPackages(repoRoot, [''], report)
if (!root) throw new Error(violations.join('\n'))
const workspaceDirs = [
  ...packageDirs(repoRoot, 'apps'),
  ...packageDirs(repoRoot, 'packages'),
  'sidecar',
]
const workspaces = readPackages(repoRoot, workspaceDirs, report)
const infra = readPackages(repoRoot, packageDirs(repoRoot, 'infra'), report)
const sources = readSources(repoRoot, ['apps', 'packages', 'sidecar', 'infra', 'tools', 'crates'])
const scripts = root.manifest.scripts ?? {}
checkWorkspaces(root, workspaces, report)
const moduleCount = checkModuleGraph(repoRoot, sources, workspaces, report)
checkDepParity(
  [root, ...workspaces, ...infra],
  new Set(workspaces.flatMap(({ manifest }) => (manifest.name ? [manifest.name] : []))),
  report,
)
checkSizeRatchet(repoRoot, sources, report)
checkDocFreshness(repoRoot, scripts, report)
checkLocalCiPolicy(repoRoot, scripts, sources, report)

for (const violation of violations.sort()) console.error(violation)
console.info(
  `Architecture lint: ${workspaces.length} workspaces, ${moduleCount} modules, ${violations.length} violations (${Math.round(performance.now() - start)}ms).`,
)
process.exitCode = violations.length ? 1 : 0
