import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Report } from './repo.mts'

const pathRoots =
  /^(?:\.\/)?(?:apps|packages|sidecar|crates|tools|scripts|docs|infra|test|e2e|\.agents|\.github|\.claude)\//
const pathFile = /^(?:\.\/)?[\w.][\w./-]*\.(?:[cm]?[jt]sx?|rs|md|json|toml|ya?ml|sh|sql)$/

export function checkDocFreshness(root: string, scripts: Record<string, string>, report: Report) {
  const docs = ['AGENTS.md', 'CLAUDE.md', 'docs/architecture.md']
  const skills = join(root, '.agents/skills')
  if (existsSync(skills)) {
    for (const name of readdirSync(skills).sort()) {
      const file = `.agents/skills/${name}/SKILL.md`
      if (existsSync(join(root, file))) docs.push(file)
    }
  }
  for (const doc of docs) {
    const absolute = join(root, doc)
    if (!existsSync(absolute)) {
      report(doc, 'Required repository documentation is missing.')
      continue
    }
    const content = readFileSync(absolute, 'utf8')
    function issue(index: number, message: string) {
      const line = content.slice(0, index).split('\n').length
      report(`${doc}:${line}`, message)
    }
    for (const match of content.matchAll(
      /\[[^\]\n]+\]\(\s*(?:<([^>]+)>|([^\s)]+))|^\s{0,3}\[[^\]\n]+\]:\s*(?:<([^>]+)>|([^\s]+))/gm,
    )) {
      const target = match[1] ?? match[2] ?? match[3] ?? match[4]
      if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(target)) continue
      const pathname = target.split(/[?#]/, 1)[0]
      try {
        if (!existsSync(resolve(dirname(absolute), decodeURIComponent(pathname)))) {
          issue(match.index, `Broken local link "${target}".`)
        }
      } catch {
        issue(match.index, `Malformed link "${target}".`)
      }
    }
    for (const match of content.matchAll(/(?<!`)\x60([^\x60\n]+)\x60(?!`)/g)) {
      const code = match[1]
      const script = code.match(/^bun run\s+([\w][\w:-]*)/)?.[1]
      if (script && !Object.hasOwn(scripts, script))
        issue(match.index, `Unknown root script "${script}".`)
      const path = code.match(/^((?:\.\/)?[\w.][\w./-]*)(?:\s|$)/)?.[1]
      const concrete = path && (pathRoots.test(path) || pathFile.test(path))
      if (
        concrete &&
        !/[*<>]/.test(code) &&
        !existsSync(resolve(root, path)) &&
        !existsSync(resolve(dirname(absolute), path))
      ) {
        issue(match.index, `Missing repository path "${path}".`)
      }
    }
  }
}
