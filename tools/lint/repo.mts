import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
export const tsExport = /\bts\s*\(\s*export\b/
export const typescriptFile = /\.[cm]?tsx?$/

export type Report = (file: string, message: string) => void

export function git(root: string, args: string[]) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' })
}

export function gitPaths(root: string, args: string[]) {
  return git(root, args).split('\0').filter(Boolean)
}

export function readSources(root: string, directories: string[]) {
  const paths = gitPaths(root, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    ...directories,
  ])
  const files = new Map<string, string>()
  for (const file of [...new Set(paths)].sort()) {
    if (!typescriptFile.test(file) && !file.endsWith('.rs')) continue
    try {
      files.set(file, readFileSync(join(root, file), 'utf8'))
    } catch (error) {
      // An unstaged deletion can still appear in the Git index.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return files
}

export function readJson<T>(root: string, file: string): T {
  return JSON.parse(readFileSync(join(root, file), 'utf8')) as T
}

export function cargoPackageName(root: string, directory: string): string {
  const file = `${directory}/Cargo.toml`
  const cargo = Bun.TOML.parse(readFileSync(join(root, file), 'utf8')) as {
    package?: { name?: string }
  }
  if (!cargo.package?.name) throw new Error(`Missing [package].name in ${file}`)
  return cargo.package.name
}
