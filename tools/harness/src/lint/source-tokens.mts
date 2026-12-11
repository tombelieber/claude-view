export interface SourceToken {
  kind: 'word' | 'string' | 'punct';
  value: string;
  offset: number;
}

const regexBefore = new Set(['=', '(', '[', '{', ',', ';', ':', '!', '?', '=>', 'return', 'throw', 'case', 'yield', 'void']);

function quotedValue(text: string): string {
  return text.replace(/\\(?:u\{([a-f\d]+)\}|u([a-f\d]{4})|x([a-f\d]{2})|([\s\S]))/gi,
    (_, codePoint, unicode, hex, char) => {
      const code = codePoint ?? unicode ?? hex;
      if (!code) return char === '\n' || char === '\r' ? '' : char;
      const point = Number.parseInt(code, 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : '';
    });
}

export function tokenize(source: string): SourceToken[] {
  const tokens: SourceToken[] = [];
  let i = 0;
  function regexEnd(start: number): number {
    let inClass = false;
    for (let end = start + 1; end < source.length; end++) {
      const char = source[end];
      if (char === '\n' || char === '\r') return start;
      if (char === '\\') end++;
      else if (char === '[') inClass = true;
      else if (char === ']') inClass = false;
      else if (char === '/' && !inClass) {
        while (/[a-z]/i.test(source[end + 1] ?? '')) end++;
        return end + 1;
      }
    }
    return start;
  }
  function scan(templateExpression: boolean): void {
    let depth = 0;
    while (i < source.length) {
      const start = i;
      const char = source[i++];
      const next = source[i];
      if (/\s/.test(char)) continue;
      if (char === '/' && next === '/') {
        while (i < source.length && !/[\r\n]/.test(source[i])) i++;
      } else if (char === '/' && next === '*') {
        const end = source.indexOf('*/', i + 1);
        i = end < 0 ? source.length : end + 2;
      } else if (char === "'" || char === '"') {
        while (i < source.length && source[i] !== char) i += source[i] === '\\' ? 2 : 1;
        tokens.push({kind: 'string', value: quotedValue(source.slice(start + 1, i)), offset: start});
        i++;
      } else if (char === '`') {
        tokens.push({kind: 'punct', value: '`', offset: start});
        while (i < source.length) {
          const item = source[i++];
          if (item === '`') break;
          if (item === '\\') i++;
          if (item === '$' && source[i] === '{') {
            tokens.push({kind: 'punct', value: '{', offset: i++});
            scan(true);
          }
        }
        tokens.push({kind: 'punct', value: '`', offset: i - 1});
      } else if (char === '/' && (!tokens.length || regexBefore.has(tokens.at(-1)!.value)) && regexEnd(start) > start) {
        i = regexEnd(start);
        tokens.push({kind: 'punct', value: '/regex/', offset: start});
      } else if (/[\w$]/.test(char)) {
        while (i < source.length && /[\w$]/.test(source[i])) i++;
        tokens.push({kind: 'word', value: source.slice(start, i), offset: start});
      } else {
        if ((char === '=' && next === '>') || (char === '?' && ['?', '.'].includes(next))) i++;
        tokens.push({kind: 'punct', value: source.slice(start, i), offset: start});
        if (char === '{') depth++;
        if (char === '}' && depth-- === 0 && templateExpression) return;
      }
    }
  }
  scan(false);
  return tokens;
}

export function importSpecifiers(tokens: SourceToken[]): string[] {
  const imports = new Set<string>();
  const add = (token?: SourceToken) => { if (token?.kind === 'string') imports.add(token.value); };
  for (const [i, token] of tokens.entries()) {
    if (token.kind !== 'word' || !['import', 'export', 'require'].includes(token.value)) continue;
    if (['.', '?.'].includes(tokens[i - 1]?.value)) continue;
    const next = tokens[i + 1];
    if (!next) continue;
    if (next.value === '(' && token.value !== 'export') {
      if ([')', ','].includes(tokens[i + 3]?.value)) add(tokens[i + 2]);
      continue;
    }
    if (token.value === 'require' || next.value === '.') continue;
    if (next.kind === 'string' && token.value === 'import') {
      add(next);
      continue;
    }
    if (token.value === 'export' && !['{', '*'].includes(next.value) &&
        !(next.value === 'type' && ['{', '*'].includes(tokens[i + 2]?.value))) continue;
    let braces = 0;
    for (let j = i + 1; j < tokens.length; j++) {
      const current = tokens[j];
      if (current.kind === 'punct' && current.value === '{') braces++;
      if (current.kind === 'punct' && current.value === '}') braces--;
      if (braces) continue;
      if (current.kind === 'word' && current.value === 'from' && tokens[j + 1]?.kind === 'string') {
        add(tokens[j + 1]);
        break;
      }
      if (current.kind === 'string' || [';', 'import', 'export', 'const', 'let', 'return'].includes(current.value)) break;
    }
  }
  return [...imports];
}
