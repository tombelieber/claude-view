import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const tsExport = /\bts\s*\(\s*export\b/

export function cargoPackageName(root: string, directory: string) {
  const file = `${directory}/Cargo.toml`
  const manifest = readFileSync(join(root, file), 'utf8')
  const section = manifest.split(/^\s*(?=\[)/m).find((table) => /^\[package\]/.test(table))
  const name = section?.match(/^\s*name\s*=\s*["']([\w-]+)["']\s*(?:#.*)?$/m)?.[1]
  if (!name) throw new Error(`Missing [package].name in ${file}`)
  return name
}
