import {lstatSync, readFileSync} from 'node:fs';
import {extname, join} from 'node:path';
import {matchesPath, walkFiles, within} from '../paths.mts';
import {scriptExtensions} from './files.mts';
import {createModuleResolver} from './module-resolution.mts';
import {importSpecifiers, tokenize} from './source-tokens.mts';
import {exceptionIds, type HarnessViolation, type LintContext} from './types.mts';

const domNames = new Set(['window', 'document', 'HTMLElement', 'localStorage', 'sessionStorage']);
type Graph = Map<string, string[]>;
const inRoots = (file: string, roots: string[]) => roots.some(dir => within(file, dir) || matchesPath(file, dir));

// Tarjan's algorithm with a separate DFS stack so deep import trees do not exhaust the call stack.
export function findCycles(graph: Graph): string[][] {
  const visited = new Map<string, {index: number; low: number}>();
  const stack: string[] = [];
  const active = new Set<string>();
  const cycles: string[][] = [];
  let index = 0;
  for (const start of graph.keys()) {
    if (visited.has(start)) continue;
    const frames: {node: string; next: number}[] = [];
    const enter = (node: string) => {
      frames.push({node, next: 0});
      visited.set(node, {index, low: index++});
      stack.push(node);
      active.add(node);
    };
    enter(start);
    while (frames.length) {
      const frame = frames.at(-1)!;
      const node = frame.node;
      const edges = graph.get(node)!;
      const state = visited.get(node)!;
      if (frame.next < edges.length) {
        const neighbor = edges[frame.next++];
        if (!graph.has(neighbor)) continue;
        const prior = visited.get(neighbor);
        if (!prior) enter(neighbor);
        else if (active.has(neighbor)) state.low = Math.min(state.low, prior.index);
        continue;
      }
      frames.pop();
      const parent = frames.at(-1);
      if (parent) {
        const prior = visited.get(parent.node)!;
        prior.low = Math.min(prior.low, state.low);
      }
      if (state.low !== state.index) continue;
      const component: string[] = [];
      do {
        const item = stack.pop()!;
        active.delete(item);
        component.push(item);
      } while (component.at(-1) !== node);
      if (component.length > 1 || edges.includes(node)) cycles.push(component.sort());
    }
  }
  return cycles;
}

export function checkModuleGraph(ctx: LintContext): HarnessViolation[] {
  const {root, config, codeFiles, archRatchet} = ctx;
  const cycleRoots = config.cycles.roots ?? config.sourceRoots;
  const {rules = [], domFreeRoots = []} = config.boundaries;
  const extraRoots = [
    ...config.workspaces,
    ...(config.cycles.enabled ? cycleRoots.filter(dir => !config.sourceRoots.includes(dir)) : []),
    ...(config.boundaries.enabled ? [...domFreeRoots, ...rules.flatMap(rule => [rule.from, ...rule.denyImportsFrom])] : []),
  ].map(dir => {
    const globStart = dir.search(/[?*{\[]/);
    return globStart < 0 ? dir : dir.slice(0, dir.lastIndexOf('/', globStart) + 1).replace(/\/$/, '') || '.';
  });
  const files = new Set([...codeFiles, ...walkFiles(root, extraRoots, config.excludeDirs)]
    .filter(file => scriptExtensions.has(extname(file)) && lstatSync(join(root, file)).isFile()));
  const resolve = createModuleResolver(ctx, files);
  const nodes: Graph = new Map();
  const violations: HarnessViolation[] = [];
  const cycles = new Set([
    ...exceptionIds(archRatchet.cycleExceptions),
    ...exceptionIds(archRatchet.cycles),
  ]);
  const boundaries = exceptionIds(archRatchet.boundaryExceptions);
  const usedCycles = new Set<string>();
  const usedBoundaries = new Set<string>();
  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    const tokens = tokenize(source);
    const edges = [...new Set(importSpecifiers(tokens).map(spec => resolve(file, spec))
      .filter((resolved): resolved is string => resolved !== undefined))];
    if (config.cycles.enabled && inRoots(file, cycleRoots)) nodes.set(file, edges);
    if (!config.boundaries.enabled) continue;
    for (const target of edges) {
      const rule = rules.find(rule => inRoots(file, [rule.from]) && inRoots(target, rule.denyImportsFrom));
      if (!rule) continue;
      const id = `${file} -> ${target}`;
      if (boundaries.has(id)) usedBoundaries.add(id);
      else violations.push({
        rule: 'boundaries', file, message: `Forbidden import ${id}.${rule.reason ? ' ' + rule.reason : ''}`,
        fix: 'Move the dependency behind an allowed layer or record an architecture exception.',
      });
    }
    if (inRoots(file, domFreeRoots)) {
      const names = new Set(tokens.filter(t => t.kind === 'word' && domNames.has(t.value)).map(t => t.value));
      if (names.size) violations.push({
        rule: 'dom-free', file, message: `DOM identifiers in a DOM-free module: ${[...names].join(', ')}.`,
        fix: 'Move browser access behind a platform-specific boundary.',
      });
    }
  }
  for (const component of findCycles(nodes)) {
    const id = component.join(' -> ');
    if (cycles.has(id)) usedCycles.add(id);
    else violations.push({
      rule: 'cycles', file: component[0], message: `Circular dependency group: ${id}.`,
      fix: 'Break the import cycle or record this group in the architecture ratchet.',
    });
  }
  for (const [enabled, rule, exceptions, used] of [
    [config.cycles.enabled, 'cycles', cycles, usedCycles],
    [config.boundaries.enabled, 'boundaries', boundaries, usedBoundaries],
  ] as const) {
    if (!enabled) continue;
    for (const id of exceptions) {
      if (!used.has(id)) violations.push({
        rule, file: config.archRatchetFile, message: `Unused ${rule} exception: ${id}.`,
        fix: 'Remove the stale architecture exception.',
      });
    }
  }
  return violations;
}
