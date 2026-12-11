import type {HarnessConfig} from '../config.mts';

export interface HarnessViolation {
  rule: string;
  file: string;
  message: string;
  fix: string;
}

export interface DependencyExceptionEntry {
  package: string;
  file?: string;
  version?: string;
  against?: string;
  reason?: string;
}

export interface CycleExceptionEntry {
  members: string[];
  edges?: [string, string][];
}

export interface BoundaryExceptionEntry {
  from: string;
  to: string;
  reason?: string;
}

export type RatchetExceptions =
  | string[]
  | Record<string, string>
  | (string | string[] | CycleExceptionEntry | BoundaryExceptionEntry)[];

export interface ArchRatchet {
  dependencyExceptions?: string[] | Record<string, string> | DependencyExceptionEntry[];
  cycleExceptions?: RatchetExceptions;
  cycles?: RatchetExceptions;
  boundaryExceptions?: RatchetExceptions;
  mcpImports?: RatchetExceptions;
}

export interface LintContext {
  root: string;
  config: HarnessConfig;
  codeFiles: string[];
  cssFiles: string[];
  archRatchet: ArchRatchet;
}

export function exceptionIds(exceptions: RatchetExceptions | undefined): Set<string> {
  if (!exceptions) return new Set();
  if (!Array.isArray(exceptions)) return new Set(Object.keys(exceptions));
  return new Set(exceptions.map(entry => {
    if (typeof entry === 'string') return entry;
    if (Array.isArray(entry)) return [...entry].sort().join(' -> ');
    if ('members' in entry) return [...entry.members].sort().join(' -> ');
    return `${entry.from} -> ${entry.to}`;
  }));
}
