/**
 * Works on the source text rather than on parsed values. JSON.parse followed by JSON.stringify
 * would round long numbers, turn 1.50 into 1.5, drop repeated keys and move number-like keys first.
 */
type Json = string | { items: Json[] } | { entries: Array<{ key: string; value: Json }> };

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

export function formatJson(json: Json, indent = ''): string {
  if (typeof json === 'string') return json;
  const inner = indent + INDENT;
  if ('items' in json) {
    if (json.items.length === 0) return '[]';
    return `[\n${json.items.map((item) => inner + formatJson(item, inner)).join(',\n')}\n${indent}]`;
  }
  if (json.entries.length === 0) return '{}';
  return `{\n${json.entries.map(({ key, value }) => `${inner}${key}: ${formatJson(value, inner)}`).join(',\n')}\n${indent}}`;
}

export function minifyJson(json: Json): string {
  if (typeof json === 'string') return json;
  if ('items' in json) return `[${json.items.map(minifyJson).join(',')}]`;
  return `{${json.entries.map(({ key, value }) => `${key}:${minifyJson(value)}`).join(',')}}`;
}

/** Sorts keys at every level. Lists keep their order. */
export function sortJsonKeys(json: Json): Json {
  if (typeof json === 'string') return json;
  if ('items' in json) return { items: json.items.map(sortJsonKeys) };
  const named = json.entries.map(({ key, value }) => ({ key, name: JSON.parse(key) as string, value: sortJsonKeys(value) }));
  named.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { entries: named.map(({ key, value }) => ({ key, value })) };
}
