import { type Report, readJson, typescriptFile } from './repo.mts'

export function isSizedSource(file: string) {
  if (
    /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures|test-utils)(?:\/|$)/.test(file) ||
    /\.(?:test|spec|stories)\.[cm]?tsx?$/.test(file)
  )
    return false
  if (file.endsWith('.rs')) {
    return (
      file.startsWith('crates/') &&
      !/(?:^|\/)(?:tests?_.+|.+_tests?|.*test_support)\.rs$/.test(file)
    )
  }
  return (
    typescriptFile.test(file) &&
    !/(?:^|\/)(?:generated|stories)(?:\/|$)/.test(file) &&
    !/\.d\.[cm]?ts$/.test(file)
  )
}

export function lineCount(source: string) {
  if (!source) return 0
  let lines = source.endsWith('\n') ? 0 : 1
  for (let index = source.indexOf('\n'); index !== -1; index = source.indexOf('\n', index + 1)) {
    lines++
  }
  return lines
}

export function checkSizeRatchet(root: string, files: Map<string, string>, report: Report) {
  const config = 'tools/size-ratchet.json'
  const { maxLines, legacyBaselines } = readJson<{
    maxLines: number
    legacyBaselines: Record<string, number>
  }>(root, config)
  if (maxLines !== 600) report(config, 'Expected a 600-line ceiling.')
  for (const [file, cap] of Object.entries(legacyBaselines)) {
    if (!files.has(file) || !isSizedSource(file) || !Number.isSafeInteger(cap) || cap <= maxLines) {
      report(config, `Remove invalid or obsolete legacy baseline for ${file}.`)
    }
  }
  for (const [file, content] of files) {
    if (!isSizedSource(file)) continue
    const lines = lineCount(content)
    const cap = legacyBaselines[file] ?? maxLines
    if (lines > cap) report(file, `${lines} lines exceeds the ${cap}-line cap.`)
    if (lines <= maxLines && Object.hasOwn(legacyBaselines, file)) {
      report(config, `Remove legacy baseline for ${file}; it is within the default cap.`)
    }
  }
}
