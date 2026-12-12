import {execFileSync} from 'node:child_process';
import {chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {engineRoot} from './project.mts';

const packageRoot = engineRoot(import.meta.url);
export const DEFAULT_TEMPLATE_NAME = 'pwa-cloudflare';

export function resolveTemplateDir(templateName = DEFAULT_TEMPLATE_NAME): string {
  const dir = join(packageRoot, 'templates', templateName);
  if (!existsSync(dir)) {
    throw new Error(`Unknown template "${templateName}". Expected directory at ${dir}`);
  }
  return dir;
}

export function scaffoldProject(targetDir: string, options: {templateName?: string; initGit?: boolean} = {}): string {
  const dest = resolve(targetDir);
  if (existsSync(dest) && readdirSync(dest).length > 0) {
    throw new Error(`Target directory "${dest}" already exists and is not empty.`);
  }
  const source = resolveTemplateDir(options.templateName ?? DEFAULT_TEMPLATE_NAME);
  mkdirSync(dirname(dest), {recursive: true});
  cpSync(source, dest, {
    recursive: true,
    filter: src => {
      const base = src.split('/').pop() ?? '';
      return base !== 'node_modules' && base !== '.git' && !src.endsWith('/apps/web/dist') && !src.endsWith('/packages/design-tokens/dist');
    },
  });

  if ((options.templateName ?? DEFAULT_TEMPLATE_NAME) === DEFAULT_TEMPLATE_NAME && !existsSync(join(dest, '.gitignore'))) {
    copyFileSync(join(packageRoot, 'dist/starter-ignore'), join(dest, '.gitignore'));
  }
  for (const hook of ['.githooks/pre-commit', '.githooks/pre-push']) {
    const abs = join(dest, hook);
    if (existsSync(abs)) chmodSync(abs, 0o755);
  }

  if (options.initGit !== false) {
    execFileSync('git', ['init', '-b', 'main'], {cwd: dest, stdio: 'ignore'});
  }
  return dest;
}
