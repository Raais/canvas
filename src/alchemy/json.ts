/**
 * Works on the source text rather than on parsed values. JSON.parse followed by JSON.stringify
 * would round long numbers, turn 1.50 into 1.5, drop repeated keys and move number-like keys first.
 */
type Json = string | { items: Json[] } | { entries: Array<{ key: string; value: Json }> };

/** A problem with the input, worded for the person using the function. */
export class InputError extends Error {}

export const TOO_LONG = 'The result is too long.';

const TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g;
const INDENT = '  ';

/** Throws the browser's own SyntaxError when the text is not JSON. */
export function readJson(text: string): Json {
  JSON.parse(text);
  const tokens = text.match(TOKEN) ?? [];
  let at = 0;
  const value = (): Json => {
    const token = tokens[at++] ?? '';
    if (token === '[') {
      const items: Json[] = [];
      while (tokens[at] !== ']') {
        items.push(value());
        if (tokens[at] === ',') at += 1;
      }
      at += 1;
      return { items };
    }
    if (token === '{') {
      const entries: Array<{ key: string; value: Json }> = [];
      while (tokens[at] !== '}') {
        const key = tokens[at] ?? '';
        at += 2;
        entries.push({ key, value: value() });
        if (tokens[at] === ',') at += 1;
      }
      at += 1;
      return { entries };
    }
    return token;
  };
  return value();
}

/** Indentation can make deeply nested JSON many times longer, so the limit is checked while writing. */
export function formatJson(json: Json, limit = Infinity): string {
  const parts: string[] = [];
  let length = 0;
  const add = (part: string) => {
    length += part.length;
    if (length > limit) throw new InputError(TOO_LONG);
    parts.push(part);
  };
  const write = (value: Json, indent: string) => {
    if (typeof value === 'string') return add(value);
    const inner = indent + INDENT;
    const isList = 'items' in value;
    const count = isList ? value.items.length : value.entries.length;
    if (count === 0) return add(isList ? '[]' : '{}');
    add(isList ? '[' : '{');
    for (let index = 0; index < count; index += 1) {
      add(`${index > 0 ? ',' : ''}\n${inner}`);
      if (isList) write(value.items[index] ?? '', inner);
      else {
        const entry = value.entries[index];
        if (!entry) continue;
        add(`${entry.key}: `);
        write(entry.value, inner);
      }
    }
    add(`\n${indent}${isList ? ']' : '}'}`);
  };
  write(json, '');
  return parts.join('');
}

export function minifyJson(json: Json): string {
  if (typeof json === 'string') return json;
  if ('items' in json) return `[${json.items.map(minifyJson).join(',')}]`;
  return `{${json.entries.map(({ key, value }) => `${key}:${minifyJson(value)}`).join(',')}}`;
}

/** Reads a path such as `user.items[0].email` or `$["odd key"]`. Null when it is not one. */
export function readPath(path: string): string[] | null {
  const text = path.trim().replace(/^\$(?=[.[]|$)/, '');
  const part = /\.?([^.[\]"']+)|\[(\d+)\]|\[("(?:[^"\\]|\\.)*")\]|\['([^']*)'\]/y;
  const parts: string[] = [];
  while (part.lastIndex < text.length) {
    const found = part.exec(text);
    if (!found) return null;
    try {
      parts.push(found[1] ?? found[2] ?? found[4] ?? (JSON.parse(found[3] ?? '') as string));
    } catch {
      return null;
    }
  }
  return parts;
}

/** A repeated key gives its last value, as it does in JavaScript. */
export function childOf(json: Json, name: string): Json | undefined {
  if (typeof json === 'string') return undefined;
  if ('items' in json) return /^\d+$/.test(name) ? json.items[Number(name)] : undefined;
  return json.entries.filter(({ key }) => JSON.parse(key) === name).at(-1)?.value;
}

/** Sorts keys at every level. Lists keep their order. */
export function sortJsonKeys(json: Json): Json {
  if (typeof json === 'string') return json;
  if ('items' in json) return { items: json.items.map(sortJsonKeys) };
  const named = json.entries.map(({ key, value }) => ({ key, name: JSON.parse(key) as string, value: sortJsonKeys(value) }));
  named.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { entries: named.map(({ key, value }) => ({ key, value })) };
}
