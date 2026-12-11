import {createHash} from 'node:crypto';
import {existsSync, lstatSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {checkedPath, physicalPath, readJson, walkFiles} from '../paths.mts';
import type {HarnessViolation, LintContext} from './types.mts';

export const managedHarnessDir = 'tools/harness';
export const defaultManifestPath = 'tools/harness.manifest.json';

export interface HarnessManifest {
  version: string;
  generatedAt: string;
  engineHead: string;
  files: Record<string, string>;
}

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function checkIntegrity({root, config}: LintContext): HarnessViolation[] {
  const manifestPath = config.integrity.manifestPath ?? defaultManifestPath;
  const violations: HarnessViolation[] = [];
  const add = (file: string, message: string) => violations.push({
    rule: 'integrity', file, message, fix: 'Sync the harness again from its verified engine source.',
  });
  const path = checkedPath(root, manifestPath);
  let files: Record<string, string>;
  try {
    files = readJson<HarnessManifest>(physicalPath(root, manifestPath)).files;
    if (!files || Array.isArray(files) || typeof files !== 'object' || Object.keys(files).length === 0) {
      throw new Error('Invalid files table.');
    }
  } catch {
    add(manifestPath, existsSync(path) ? 'Harness manifest is invalid.' : 'Harness manifest is missing.');
    return violations;
  }
  if (['tools', managedHarnessDir].some(dir => lstatSync(join(root, dir), {throwIfNoEntry: false})?.isSymbolicLink())) {
    add(managedHarnessDir, 'Synced harness directory must be a regular directory.');
    return violations;
  }
  const actual = new Set(walkFiles(root, [managedHarnessDir], []));
  for (const [rel, digest] of Object.entries(files)) {
    if (rel !== rel.split('/').filter(part => part && part !== '.' && part !== '..').join('/') ||
        rel.includes('\\') || typeof digest !== 'string' || !/^[a-f\d]{64}$/i.test(digest)) {
      add(manifestPath, 'Invalid file path or SHA-256 digest in harness manifest.');
      continue;
    }
    const file = `${managedHarnessDir}/${rel}`;
    if (!actual.delete(file)) add(file, 'Synced harness file is missing.');
    else if (!lstatSync(join(root, file)).isFile() || sha256(readFileSync(join(root, file))) !== digest.toLowerCase()) {
      add(file, 'Synced harness file does not match its SHA-256 digest.');
    }
  }
  for (const file of actual) add(file, 'Unexpected file in synced harness directory.');
  return violations;
}
