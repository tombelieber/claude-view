import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import type {HarnessViolation, LintContext} from './types.mts';

function withoutMinmax(value: string): string {
  let result = '';
  let end = 0;
  for (const match of value.matchAll(/\bminmax\s*\(/gi)) {
    if (match.index < end) continue;
    result += value.slice(end, match.index) + ' ';
    end = match.index + match[0].length;
    let depth = 1;
    while (depth && end < value.length) {
      const char = value[end++];
      if (char === '(') depth++;
      if (char === ')') depth--;
    }
  }
  return result + value.slice(end);
}

interface Declaration {
  property: string;
  value: string;
  important: boolean;
  offset: number;
}

interface LayoutRule {
  selectors: string[];
  media: string[];
  declarations: Declaration[];
  offset: number;
}

function readLayoutRules(source: string): LayoutRule[] {
  const rules: LayoutRule[] = [];
  const blocks: LayoutRule[] = [];
  let start = 0;
  let depth = 0;
  let selectors: string[] = [];
  // Treat strings and escapes as whole tokens so their punctuation stays inside the value.
  for (const {0: token, index} of source.matchAll(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\[\s\S]|[()[\]{},;]/g)) {
    if (token === '(' || token === '[') depth++;
    else if (token === ')' || token === ']') depth--;
    else if (!depth && token.length === 1) {
      const raw = source.slice(start, index);
      const segment = raw.trim();
      const offset = index - raw.trimStart().length;
      const parent = blocks.at(-1);
      if (token === ',') {
        selectors.push(segment);
        start = index + 1;
        continue;
      }
      if (token === '{') {
        const prelude = [...selectors, segment];
        const atRule = prelude[0].startsWith('@');
        const mediaQuery = /^@media(?=\s|\()(.*)$/is.exec(prelude.join(','));
        const block: LayoutRule = {
          selectors: atRule ? parent?.selectors ?? [] : prelude,
          media: mediaQuery ? [...parent?.media ?? [], mediaQuery[1]] : parent?.media ?? [],
          declarations: [],
          offset,
        };
        blocks.push(block);
        if (block.selectors.length) rules.push(block);
      } else {
        const declaration = /^([\w-]+)\s*:\s*([\s\S]+)$/.exec([...selectors, segment].join(','));
        if (parent && declaration) {
          const value = declaration[2].trim();
          const priority = /\s*!\s*important$/i;
          parent.declarations.push({
            property: declaration[1].toLowerCase(), value: value.replace(priority, ''),
            important: priority.test(value), offset,
          });
        }
        if (token === '}') blocks.pop();
      }
      start = index + 1;
      selectors = [];
    }
  }
  return rules;
}

function matchesMedia(query: string, feature: RegExp): boolean {
  return query.split(',').some(branch => !/^\s*not\b/i.test(branch) &&
    feature.test(branch.replace(/\bnot\s*\([^()]*\)/gi, '')));
}

const mobileWidth = /\(\s*(?:max-width\s*:|width\s*<=?)/i;
const installedMode = /\(\s*display-mode\s*:\s*(?:standalone|fullscreen)\s*\)/i;
const reducedTransparency = /\(\s*prefers-reduced-transparency\s*:\s*reduce\s*\)/i;
const mobileShell = /^(?:[a-z][\w-]*)?\.shell(?:\s*:\s*not\(\s*\.shell-standalone\s*\))?$/;

function matchesSelector(rule: LayoutRule, selector: RegExp): boolean {
  return rule.selectors.some(candidate => selector.test(candidate));
}

function mobileStyle(rules: LayoutRule[]) {
  // Base declarations carry into mobile layout. Desktop and accessibility overrides are separate.
  const applicable = rules.filter(rule => rule.media.every(query =>
    matchesMedia(query, mobileWidth) && !matchesMedia(query, reducedTransparency)));
  if (!applicable.length) return;
  const declarations = new Map<string, Declaration>();
  for (const rule of applicable) {
    for (const declaration of rule.declarations) {
      if (declaration.important || !declarations.get(declaration.property)?.important) {
        declarations.set(declaration.property, declaration);
      }
    }
  }
  return {declarations, offset: applicable[0].offset};
}

function checkViewportAndGlass(source: string, file: string, later: LayoutRule[]): HarnessViolation[] {
  const violations: HarnessViolation[] = [];
  const report = (offset: number, message: string, fix: string) => {
    violations.push({rule: 'mobile-overflow-layout', file: `${file}:${source.slice(0, offset).split('\n').length}`, message, fix});
  };
  const rules = readLayoutRules(source);
  const fullViewportHosts = new Set<string>();
  for (const rule of rules) {
    const targetsInstalled = rule.media.some(query => matchesMedia(query, installedMode));
    const targetsMobileShell = rule.media.some(query => matchesMedia(query, mobileWidth)) && matchesSelector(rule, mobileShell);
    if (targetsInstalled || targetsMobileShell) {
      for (const {property, value, offset} of rule.declarations) {
        if (property !== 'height' || !/^100l?vh$/i.test(value)) continue;
        report(offset, `height: ${value} exceeds the iOS standalone WKWebView height with apple-mobile-web-app-status-bar-style="default" and pushes floating bottom controls off-screen.`,
          'Use height: 100dvh.');
      }
    }
    const isViewportGrid = rule.declarations.some(d => d.property === 'height' && /^100dvh$/i.test(d.value))
      && rule.declarations.some(d => d.property === 'grid-template-rows' && /auto\s+minmax\(\s*0\s*,\s*1fr\s*\)/i.test(d.value));
    if (isViewportGrid) for (const sel of rule.selectors) fullViewportHosts.add(sel);
  }
  for (const rule of rules) {
    if (!rule.selectors.some(sel => fullViewportHosts.has(sel) || /^(?:[a-z][\w-]*)?\.live-game-page$/.test(sel))) continue;
    for (const {property, value, offset} of rule.declarations) {
      if (property !== 'padding-bottom' || /^0(?:px|rem|em|%)?$/i.test(value)) continue;
      report(offset, `Outer 100dvh viewport host sets padding-bottom: ${value}, creating an opaque cutoff band that hides scrolling or embedded content.`,
        'Keep padding-bottom: 0 on outer 100dvh hosts and reserve gesture clearance inside the inner scrollport.');
    }
  }

  const waitingLayouts = rules.filter(rule => matchesSelector(rule, /^(?:[a-z][\w-]*)?\.waiting-layout$/));
  const waitingActions = rules.filter(rule => matchesSelector(rule, /^(?:[a-z][\w-]*)?\.waiting-action$/));
  if (waitingLayouts.length && waitingActions.length) {
    for (const layout of waitingLayouts) {
      if (!layout.media.some(query => matchesMedia(query, mobileWidth))) continue;
      for (const {property, value, offset} of layout.declarations) {
        if (property === 'grid-template-rows' && /minmax\(\s*0\s*,\s*1fr\s*\)\s+auto/i.test(value)) {
          report(offset, 'Mobile .waiting-layout grid-template-rows: minmax(0, 1fr) auto clips scrolling cards above .waiting-action.',
            'Let .waiting-scroll fill 100dvh full-bleed and float .waiting-action with position: absolute and backdrop-filter blur.');
        }
      }
    }
    const mobileAction = mobileStyle(waitingActions);
    if (mobileAction) {
      for (const [property, pattern, expected] of [
        ['position', /^(?:absolute|fixed)$/i, 'absolute or fixed'],
        ['-webkit-backdrop-filter', /(?:^|\s)blur\(/i, 'blur(...)'],
        ['backdrop-filter', /(?:^|\s)blur\(/i, 'blur(...)'],
      ] as const) {
        const declaration = mobileAction.declarations.get(property);
        if (!pattern.test(declaration?.value ?? '')) {
          report(declaration?.offset ?? mobileAction.offset, `Mobile .waiting-action requires ${property}: ${expected}.`,
            `Declare ${property}: ${expected} on the mobile .waiting-action overlay.`);
        }
      }
    }
  }

  const rails = rules.filter(rule => matchesSelector(rule, /^(?:[a-z][\w-]*)?\.shell-rail$/));
  const navs = rules.filter(rule => matchesSelector(rule, /^(?:[a-z][\w-]*)?\.shell-nav$/));
  if (!rails.length || !navs.length) return violations;
  for (const rail of rails) {
    for (const {property, value, offset} of rail.declarations) {
      if (property === 'grid-row' && value === '2') {
        report(offset, '.shell-rail grid-row: 2 clips scrolling content into a solid strip above the nav.',
          'Float .shell-rail over the scrollport with position: absolute or position: fixed.');
      }
    }
  }

  const rail = mobileStyle(rails);
  const cascade = [...rules, ...later];
  const nav = mobileStyle(cascade.filter(rule => matchesSelector(rule, /^([a-z][\w-]*)?\.shell-nav$/)));
  const tokens = mobileStyle(cascade.filter(rule => matchesSelector(rule, /^:root$/)));
  if (!rail || !nav) return violations;
  const requirements = [
    {style: rail, property: 'position', value: /^(?:absolute|fixed)$/i, expected: 'absolute or fixed', selector: '.shell-rail'},
    {style: rail, property: 'pointer-events', value: /^none$/i, expected: 'none', selector: '.shell-rail'},
    {style: nav, property: 'pointer-events', value: /^auto$/i, expected: 'auto', selector: '.shell-nav'},
    ...['-webkit-backdrop-filter', 'backdrop-filter'].map(property =>
      ({style: nav, property, value: /(?:^|\s)blur\(/i, expected: 'blur(...)', selector: '.shell-nav'})),
  ];
  for (const {style, property, value, expected, selector} of requirements) {
    const declaration = style.declarations.get(property);
    const raw = declaration?.value ?? '';
    const token = /^var\(\s*(--[a-z0-9-]+)\s*\)$/.exec(raw)?.[1];
    const resolved = token && property.endsWith('backdrop-filter')
      ? nav.declarations.get(token)?.value ?? tokens?.declarations.get(token)?.value ?? '' : raw;
    if (!value.test(resolved)) {
      report(declaration?.offset ?? style.offset, `Mobile ${selector} requires ${property}: ${expected}.`,
        `Declare ${property}: ${expected} on the mobile ${selector} rule.`);
    }
  }
  return violations;
}

export function checkMobileOverflow({root, cssFiles}: LintContext): HarnessViolation[] {
  const violations: HarnessViolation[] = [];
  const sources = new Map(cssFiles.map(file => [file, readFileSync(join(root, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))]));
  // Only follow unconditional, local imports already inside the lint inventory.
  const bundles = new Map<string, string[][]>();
  for (const [entry, css] of sources) {
    const imports = [...css.matchAll(/^\s*@import\s+(['"])(\.\/[^'"]+\.css)\1\s*;/gm)]
      .map(match => join(dirname(entry), match[2])).filter(file => sources.has(file));
    imports.forEach((file, index) => {
      const paths = [...imports.slice(index + 1), entry];
      bundles.set(file, [...(bundles.get(file) ?? []), paths]);
    });
  }
  for (const [file, source] of sources) {
    for (const match of source.matchAll(/\bgrid-template-columns\s*:\s*([^;{}]+)/gi)) {
      if (!/\b\d*\.?\d+fr\b/i.test(withoutMinmax(match[1]))) continue;
      violations.push({
        rule: 'mobile-overflow-layout', file: `${file}:${source.slice(0, match.index).split('\n').length}`,
        message: 'Bare fr track in grid-template-columns can overflow narrow viewports.',
        fix: 'Wrap flexible tracks in minmax(0, 1fr).',
      });
    }
    for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/(?:^|;)\s*margin-inline\s*:\s*auto\b/i.test(body) ||
          !/(?:^|;)\s*max-width\s*:/i.test(body) || /(?:^|;)\s*width\s*:/i.test(body)) continue;
      violations.push({
        rule: 'mobile-overflow-layout', file,
        message: `Selector "${selector.trim()}" uses margin-inline: auto and max-width without an explicit width.`,
        fix: 'Declare an explicit width such as width: min(100%, <max>).',
      });
    }
    if (/\b100l?vh\b/i.test(source) || /\bpadding-bottom\b/i.test(source) ||
        (source.includes('.shell-rail') && source.includes('.shell-nav')) ||
        (source.includes('.waiting-layout') && source.includes('.waiting-action'))) {
      const paths = bundles.get(file);
      const later = paths?.length === 1 ? paths[0].flatMap(path => readLayoutRules(sources.get(path)!)) : [];
      violations.push(...checkViewportAndGlass(source, file, later));
    }
  }
  return violations;
}
