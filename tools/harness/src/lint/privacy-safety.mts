import {execFileSync} from 'node:child_process';
import {lstatSync, readFileSync, readlinkSync} from 'node:fs';
import {basename} from 'node:path';
import {loadHarnessConfig, type HarnessConfig} from '../config.mts';
import {git, nulPaths, tryGit} from '../git.mts';
import {checkedPath, matchesPath, walkFiles, within} from '../paths.mts';
import type {HarnessViolation} from './types.mts';

export const personalPathPattern = /(?:^|[^\w./-]|file:\/\/)(?:\/(?:Users|home)\/[\w.@+-]+(?:\/|\b)|[A-Z]:[\\/]Users[\\/][\w.@+-]+)/m;
const secretPatterns = [
  ['OpenAI API key', /\bsk-(?:(?:proj|svcacct|admin)-)?[A-Za-z0-9_-]{20,}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['AWS secret access key', /\b(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY)\s*["']?\s*[:=]\s*["']?[A-Za-z0-9/+=]{40}\b/i],
  ['private key header', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
  ['literal bearer token', /\bBearer[ \t]+[A-Za-z0-9_+=./~-]{16,}(?=["'\x60\s;,)}\]]|$)/i],
  ['Cloudflare Access team domain', /\b(?!(?:example|test|invalid|team|your-team)\.)[a-z0-9-]{2,63}\.cloudflareaccess\.com\b/i],
] as const;
const emailPattern = /(?<![\w.%+/@-])[\w][\w.!#$%&'*+=?^\x60{|}~-]*@(?:[\w-]+\.)+[a-z]{2,}\b/gi;

function exampleDomain(domain: string): boolean {
  return /(?:^|\.)example\.(?:com|org|net)$|\.(?:example|test|invalid|localhost)$/.test(domain);
}

export function privacyFindings(source: string, allowedEmailDomains: string[] = []): string[] {
  const findings = secretPatterns.filter(([, pattern]) => pattern.test(source)).map(([name]) => String(name));
  if (personalPathPattern.test(source)) findings.push('personal filesystem path');
  const allowed = allowedEmailDomains.map(domain => domain.toLowerCase());
  for (const [email] of source.matchAll(emailPattern)) {
    const domain = email.split('@').at(-1)!.toLowerCase();
    if (exampleDomain(domain) || allowed.some(entry => domain === entry || (entry.startsWith('*.') && domain.endsWith(entry.slice(1))))) continue;
    findings.push('non-example email address');
    break;
  }
  return findings;
}

function packedPaths(root: string, env?: NodeJS.ProcessEnv): string[] {
  const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts', '--offline', '--logs-max=0'], {
    cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  const [pack] = JSON.parse(output) as {files: {path: string}[]}[];
  return pack.files.map(file => file.path);
}

export function scanPrivacy(root: string, config: HarnessConfig = loadHarnessConfig(root), env?: NodeJS.ProcessEnv): HarnessViolation[] {
  const {extraDirs = [], ignorePaths = [], allowedEmailDomains, scanNpmPack} = config.privacy;
  const violation = (file: string, message: string): HarnessViolation => ({
    rule: 'privacy-safety', file, message, fix: 'Remove the sensitive content or replace it with a portable example.',
  });
  const violations: HarnessViolation[] = [];
  const inGit = tryGit(root, ['rev-parse', '--is-inside-work-tree'])?.trim() === 'true';
  const tracked = inGit
    ? nulPaths(git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.']))
    : walkFiles(root, ['.'], config.excludeDirs);
  const files = new Set([...tracked, ...walkFiles(root, extraDirs, config.excludeDirs)]);
  if (scanNpmPack) {
    try {
      for (const file of packedPaths(root, env)) files.add(file);
    } catch {
      violations.push(violation('package.json', 'Could not enumerate the npm package payload.'));
    }
  }
  for (const file of [...files].sort()) {
    if (ignorePaths.some(pattern => within(file, pattern) || matchesPath(file, pattern))) continue;
    const path = checkedPath(root, file);
    const stat = lstatSync(path, {throwIfNoEntry: false});
    if (!stat) continue;
    if (/^\.env(?!\.(?:example|sample|template)$)/i.test(basename(file)) || /\.(?:pem|key|sqlite|db|map)$/i.test(file)) {
      violations.push(violation(file, 'Forbidden artifact.'));
      continue;
    }
    if (!stat.isFile() && !stat.isSymbolicLink()) continue;
    const content = stat.isSymbolicLink() ? Buffer.from(readlinkSync(path)) : readFileSync(path);
    if (content.includes(0)) continue;
    for (const finding of privacyFindings(content.toString('utf8'), allowedEmailDomains)) violations.push(violation(file, `Detected ${finding}.`));
  }
  return violations;
}
