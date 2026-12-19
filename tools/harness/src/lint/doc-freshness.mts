import {existsSync, readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {tryGit} from '../git.mts';
import {checkedPath, walkFiles} from '../paths.mts';
import {readPackage} from '../project.mts';
import type {HarnessViolation, LintContext} from './types.mts';

function withoutFences(source: string): string[] {
  let fence = '';
  return source.split(/\r?\n/).map(line => {
    const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length && !match[2].trim()) fence = '';
      return '';
    }
    if (!match) return line;
    fence = match[1];
    return '';
  });
}

function localTarget(target: string): string | undefined {
  if (/^(?:[\w+.-]+:|\/\/|#)/.test(target)) return undefined;
  const path = target.replace(/^<|>$/g, '').split(/[?#]/, 1)[0];
  try {
    return decodeURIComponent(path) || undefined;
  } catch {
    return path || undefined;
  }
}

export function checkDocFreshness({root, config}: LintContext): HarnessViolation[] {
  const {docs = ['AGENTS.md', 'GEMINI.md', 'README.md', 'CLAUDE.md'], checkSkills} = config.docFreshness;
  const files = new Set(docs);
  if (checkSkills !== false) {
    const ignored = new Set((tryGit(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', '.agents/skills']) ?? '')
      .split('\0').filter(Boolean));
    for (const file of walkFiles(root, ['.agents/skills'], config.excludeDirs)) {
      if (/^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(file) && !ignored.has(file)) files.add(file);
    }
  }
  const scripts = readPackage(root).scripts ?? {};
  const violations: HarnessViolation[] = [];
  for (const file of files) {
    const path = checkedPath(root, file);
    if (!existsSync(path)) continue;
    for (const [index, line] of withoutFences(readFileSync(path, 'utf8')).entries()) {
      const add = (message: string, fix: string) => violations.push({
        rule: 'doc-freshness', file: `${file}:${index + 1}`, message, fix,
      });
      const links = /!?\[[^\]]*\]\(\s*(<[^>]+>|[^\s)]+)|^\s*\[[^\]]+\]:\s*(<[^>]+>|\S+)/g;
      for (const link of line.matchAll(links)) {
        const target = localTarget(link[1] ?? link[2]);
        if (target && !existsSync(resolve(dirname(path), target))) {
          add(`Broken local documentation link "${target}".`, 'Update the link to an existing path.');
        }
      }
      const codePaths = /`((?:\.\.?\/|(?:apps|bin|crates|docs|packages|scripts|src|templates|test|tools|\.agents|\.githooks|\.github)\/)[\w./-]+)`/g;
      for (const match of line.matchAll(codePaths)) {
        const base = match[1].startsWith('.') && /^\.\.?\//.test(match[1]) ? dirname(path) : root;
        if (!existsSync(resolve(base, match[1]))) {
          add(`Referenced repository path "${match[1]}" does not exist.`, 'Update the path to match the repository.');
        }
      }
      for (const [, tool, script] of line.matchAll(/\b(npm|bun)\s+run\s+([\w:@./-]*[\w:@/-])/g)) {
        if (tool === 'bun' && /\.[cm]?[jt]sx?$/.test(script) && !script.split('/').includes('..') &&
            !script.startsWith('/') && existsSync(resolve(root, script))) continue;
        if (!Object.hasOwn(scripts, script)) add(`Documented command "${tool} run ${script}" is missing in package.json.`, 'Define the script or update the command.');
      }
    }
  }
  return violations;
}
