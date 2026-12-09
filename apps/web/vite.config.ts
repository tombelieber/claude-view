import { readFileSync } from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const rootPkg = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf-8'),
)

const rustPort = process.env.CLAUDE_VIEW_PORT ?? '47892'
const sidecarPort = process.env.SIDECAR_PORT ?? '3001'

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(rootPkg.version),
    __APP_BUILD_DATE__: JSON.stringify(new Date().toISOString().split('T')[0]),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: Number(process.env.VITE_PORT ?? '5173'),
    host: true,
    proxy: {
      // Sidecar TCP — must come before /api catch-all
      '/ws/chat': {
        target: `ws://127.0.0.1:${sidecarPort}`,
        ws: true,
        // Preserve the browser Origin so the sidecar can reject cross-site connections.
      },
      '/ws/terminal': {
        target: `ws://127.0.0.1:${rustPort}`,
        ws: true,
        rewriteWsOrigin: true,
      },
      '/api/sidecar': {
        target: `http://127.0.0.1:${sidecarPort}`,
      },
      '/api/live/sessions': {
        target: `http://127.0.0.1:${rustPort}`,
        ws: true,
      },
      '/api': `http://127.0.0.1:${rustPort}`,
    },
  },
  build: {
    outDir: 'dist',
  },
})
