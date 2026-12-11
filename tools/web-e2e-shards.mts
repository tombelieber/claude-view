import { readdirSync } from 'node:fs'
import { join } from 'node:path'

export const shards = {
  smoke: ['smoke'],
  dashboard: [
    'dashboard',
    'dashboard-ai-generation',
    'dashboard-heatmap-tooltips',
    'dashboard-sync-button',
    'dashboard-time-range',
    'insights-range-contract',
  ],
  'sessions-settings': [
    'accessibility',
    'command-palette',
    'export',
    'plugins',
    'session-detail',
    'sessions',
    'settings',
    'settings-storage-overview',
  ],
  'chat-ui': ['chat-v2-dockview', 'chat-v2-keyboard', 'chat-v2-resume', 'chat-v2-takeover'],
  'chat-live': ['chat-lifecycle', 'chat-fsm-modes', 'chat-v2-full-lifecycle'],
}
export type Shard = keyof typeof shards
export const shardNames = Object.keys(shards) as Shard[]

export function verifySpecCoverage(root: string) {
  const actual = readdirSync(join(root, 'apps/web/e2e'), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.spec.ts'))
    .map((entry) => entry.name)
    .sort()
  const configured = Object.values(shards)
    .flat()
    .map((name) => `${name}.spec.ts`)
    .sort()
  if (actual.join('\n') !== configured.join('\n')) {
    throw new Error('Shard assignments must cover each apps/web/e2e/*.spec.ts file exactly once')
  }
}
