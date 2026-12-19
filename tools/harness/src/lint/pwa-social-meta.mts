import {readFileSync, statSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {physicalPath} from '../paths.mts';
import type {HarnessViolation, LintContext} from './types.mts';

const defaults = ['apps/web/src/index.html', 'apps/web/src/shell/index.html', 'publish/index.html', 'src/index.html'];
const assetDirs = ['', 'public', 'src/public', 'apps/web/src/public', 'apps/web/public', 'publish'];
const required = ['og:title', 'og:description', 'og:type', 'og:image', 'twitter:card', 'twitter:image'];

function localFile(root: string, file: string, nonempty = false): string | undefined {
  try {
    const path = physicalPath(root, file);
    const stat = statSync(path);
    if (stat.isFile() && (!nonempty || stat.size > 0)) return path;
  } catch {
    // Missing files and symlinks outside the repository cannot satisfy the check.
  }
}

function metadata(html: string): Map<string, string> {
  const values = new Map<string, string>();
  const source = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  for (const [tag] of source.matchAll(/<meta(?=\s)(?:[^"'>]|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = new Map<string, string>();
    for (const [, key, value] of tag.matchAll(/\s+([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
      attrs.set(key.toLowerCase(), value.slice(1, -1).trim());
    }
    for (const key of required) {
      const attr = key.startsWith('og:') ? 'property' : 'name';
      if (!values.has(key) && attrs.get(attr)?.toLowerCase() === key) {
        values.set(key, attrs.get('content') ?? '');
      }
    }
  }
  return values;
}

function imagePath(value: string): string | undefined {
  if (!/^(?:https:\/\/[^/?#\s]+|%[A-Z0-9_]+%)?\/(?!\/)/.test(value) || /[\s\\]/.test(value)) return;
  if (value.startsWith('https://') && !URL.canParse(value)) return;
  const path = value.replace(/^https:\/\/[^/]+|^%[A-Z0-9_]+%/, '').split(/[?#]/)[0];
  if (path.length > 1 && !path.split('/').includes('..')) return path;
}

export function checkPwaSocialMeta({root, config}: LintContext): HarnessViolation[] {
  const {enabled, htmlFiles} = config.pwaSocialMeta;
  if (!enabled) return [];
  const findings: HarnessViolation[] = [];
  function add(file: string, message: string, fix: string): void {
    findings.push({rule: 'pwa-social-meta', file, message, fix});
  }
  let found = false;
  for (const file of htmlFiles?.length ? htmlFiles : defaults) {
    const path = localFile(root, file);
    if (!path) {
      if (htmlFiles?.length) add(file, 'Configured HTML file is unavailable.', 'Check pwaSocialMeta.htmlFiles.');
      continue;
    }
    found = true;
    const values = metadata(readFileSync(path, 'utf8'));
    for (const key of required) {
      const value = values.get(key);
      if (!value) {
        add(file, 'Missing or empty ' + key + '.', 'Set non-empty content on the corresponding meta tag.');
      } else if (key === 'twitter:card' && value !== 'summary_large_image') {
        add(file, 'Invalid twitter:card.', 'Set twitter:card to summary_large_image.');
      } else if (key.endsWith(':image')) {
        const pathname = imagePath(value);
        if (!pathname) {
          add(file, 'Invalid ' + key + ' URL.', 'Use HTTPS, /image.png or %VITE_ORIGIN%/image.png.');
        } else if (key === 'og:image' && ![dirname(file), ''].some(base =>
          assetDirs.some(dir => localFile(root, join(base, dir, pathname), true)))) {
          add(file, 'Missing or empty og:image file at ' + pathname, 'Generate the image in a public asset directory.');
        }
      }
    }
  }
  if (!found) add('harness.config.json', 'No HTML files found.', 'Set pwaSocialMeta.htmlFiles to existing entry points.');
  return findings;
}
