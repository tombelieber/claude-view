import { stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const outputPath = resolve(__dirname, '../public/og-image.png')

const info = await stat(outputPath).catch(() => null)
if (!info || info.size < 10_000) {
  throw new Error(
    `Missing or placeholder og-image.png at ${outputPath}. Commit a rendered 1200x630 PNG (< 350 KB).`,
  )
}
if (info.size > 350 * 1024) {
  throw new Error(
    `og-image.png exceeds 350 KB (${Math.round(info.size / 1024)} KB). Optimize before building.`,
  )
}
console.info(`og-image.png verified (${Math.round(info.size / 1024)} KB)`)
