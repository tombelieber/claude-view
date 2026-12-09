import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

const webDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(webDir, '../..')
const rustPort = process.env.CLAUDE_VIEW_PORT ?? '47892'
const sidecarPort = process.env.SIDECAR_PORT ?? '3001'
const webPort = process.env.VITE_PORT ?? '5173'
const external = process.env.PW_EXTERNAL_STACK === '1'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  timeout: 180000,
  use: {
    baseURL:
      process.env.PW_BASE_URL ??
      (external ? `http://127.0.0.1:${rustPort}` : `http://localhost:${webPort}`),
    trace: 'on-first-retry',
    actionTimeout: 15000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: external
    ? undefined
    : {
        command:
          'exec bun tools/dev-harness.mts --json --rust-port "$CLAUDE_VIEW_PORT" --sidecar-port "$SIDECAR_PORT" --web-port "$VITE_PORT"',
        cwd: repoRoot,
        env: {
          CLAUDE_VIEW_SKIP_HOOKS: '1',
          CLAUDE_VIEW_PORT: rustPort,
          SIDECAR_PORT: sidecarPort,
          VITE_PORT: webPort,
        },
        wait: { stdout: /^\{"mode":"dev",/m },
        gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 },
        timeout: 300000,
      },
})
