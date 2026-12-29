import { childOf, formatJson, InputError, minifyJson, readJson, readPath, sortJsonKeys, TOO_LONG } from './json';

/** How a note should show the result. `keep` uses the format of the original note, `guess` looks at the result. */
export type ResultFormat = 'keep' | 'plain' | 'json' | 'guess';

export type NoteFunction = {
  id: string;
  name: string;
  group: 'Text' | 'Lines' | 'Encoding' | 'JSON' | 'Other';
  about: string;
  /** Other words people may search for. */
  words?: string;
  format: ResultFormat;
  /** One more thing the function needs to know. */
  option?: { label: string; placeholder: string };
  /** False when it gives a different result every time, which does not suit a live step. */
  live?: false;
  /** `limit` is the longest useful result, for functions that can grow text a lot. */
  run: (text: string, option: string, limit: number) => string | Promise<string>;
};

export type Outcome = { ok: true; text: string } | { ok: false; error: string };

const RESULT_LIMIT = 20_000_000;

/** Runs one function. Bad input gives an error message instead of throwing. */
export async function runFunction(fn: NoteFunction, text: string, option = '', limit = RESULT_LIMIT): Promise<Outcome> {
  try {
    const result = await fn.run(text, fn.option ? option : '', limit);
    return result.length > limit ? { ok: false, error: TOO_LONG } : { ok: true, text: result };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    return { ok: false, error: 'This function could not handle the text.' };
  }
}

// Text

const eachLine = (text: string, change: (line: string) => string) => text.replace(/[^\r\n]+/g, change);

function wordsOf(line: string): string[] {
  return line
    .replace(/['’]/g, '')
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

const capital = (word: string) => word.replace(/^./u, (first) => first.toUpperCase());

/** Renames each line on its own and keeps its indentation. */
const joinWords = (separator: string, change: (word: string, index: number) => string) => (text: string) =>
  eachLine(text, (line) => (/^\s*/.exec(line)?.[0] ?? '') + wordsOf(line).map(change).join(separator));

const titleCase = (text: string) => text.toLowerCase().replace(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu, capital);

const sentenceCase = (text: string) =>
  text.toLowerCase().replace(/(^|[.!?]\s+|\n)([^\p{L}\p{N}\n]*)(\p{L})/gu, (_, before: string, between: string, letter: string) => before + between + letter.toUpperCase());

/** By visible character, so emoji and accents stay whole. */
function reverseText(text: string): string {
  return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment).reverse().join('');
}

// Lines

/** A final line break belongs to the text and is not treated as one more empty line. */
const onLines = (change: (lines: string[]) => string[]) => (text: string) => {
  const lines = text.split(/\r\n|\r|\n/);
  const ending = lines.length > 1 && lines.at(-1) === '';
  if (ending) lines.pop();
  return change(lines).join('\n') + (ending ? '\n' : '');
};

const byName = new Intl.Collator(undefined, { numeric: true });

function shuffle(lines: string[]): string[] {
  for (let index = lines.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [lines[index], lines[other]] = [lines[other]!, lines[index]!];
  }
  return lines;
}

/** Empty lines stay, because they separate paragraphs. */
function withoutRepeats(lines: string[]): string[] {
  const seen = new Set<string>();
  return lines.filter((line) => {
    if (!line.trim()) return true;
    if (seen.has(line)) return false;
    seen.add(line);
    return true;
  });
}

// Encoding

function toBytes(text: string): Uint8Array<ArrayBuffer> {
  if (/\p{Surrogate}/u.test(text)) throw new InputError('The text contains half of a broken emoji or symbol, so it cannot be encoded.');
  return new TextEncoder().encode(text);
}

function fromBytes(bytes: Uint8Array, kind: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new InputError(`This ${kind} holds something other than text, such as a file.`);
  }
}

function toBase64(text: string): string {
  const bytes = toBytes(text);
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

/** Also reads the URL-safe alphabet and text without the closing `=` signs. */
function fromBase64(text: string): string {
  let binary: string;
  try {
    binary = atob(text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    throw new InputError('This is not valid Base64.');
  }
  return fromBytes(Uint8Array.from(binary, (character) => character.charCodeAt(0)), 'Base64');
}

const hexOf = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

function fromHex(text: string): string {
  const digits = text.replace(/0x|[\s:,]/gi, '');
  if (digits.length % 2 !== 0 || /[^\da-f]/i.test(digits)) throw new InputError('This is not valid hex. It needs pairs of the digits 0–9 and a–f.');
  return fromBytes(Uint8Array.from(digits.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16)), 'hex');
}

function encodeUrl(text: string): string {
  toBytes(text);
  return encodeURIComponent(text);
}

function decodeUrl(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    throw new InputError('This is not valid URL encoding. A % must be followed by two hex digits.');
  }
}

const HTML_CODES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const encodeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => HTML_CODES[character] ?? character);

/** The browser knows every HTML code. It is only ever given a single code, never the text around it. */
function decodeHtml(text: string): string {
  const known = new Map<string, string>();
  const element = document.createElement('i');
  return text.replace(/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, (code) => {
    let character = known.get(code);
    if (character === undefined) {
      element.innerHTML = code;
      character = element.textContent ?? code;
      // HTML reads an unknown code such as &notes; as &not; plus "es;". Leave those as written.
      if (character.length > 1 && character.endsWith(';')) character = code;
      known.set(code, character);
    }
    return character;
  });
}

// JSON

type JsonTree = ReturnType<typeof readJson>;

/** Accepts JSON inside a ``` block, which is how it is often pasted. */
const onJson = (write: (json: JsonTree, option: string, limit: number) => string) => (text: string, option: string, limit: number) => {
  const source = /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(text)?.[1] ?? text;
  try {
    return write(readJson(source), option, limit);
  } catch (error) {
    if (error instanceof InputError) throw error;
    if (error instanceof RangeError) throw new InputError('This JSON is nested too deeply.');
    throw new InputError(`This is not valid JSON. ${error instanceof Error ? error.message : ''}`.trim());
  }
};

/** Text comes out without its quotes, everything else as JSON. */
function extractField(json: JsonTree, path: string, limit: number): string {
  if (!path.trim()) throw new InputError('Type which field to take, such as user.email or items[0].');
  const parts = readPath(path);
  if (!parts) throw new InputError('This path is not valid. Write it like user.email or items[0].name.');
  let value = json;
  parts.forEach((part, index) => {
    const next = childOf(value, part);
    if (next === undefined) throw new InputError(`There is no "${part}" in ${index === 0 ? 'this JSON' : parts.slice(0, index).join('.')}.`);
    value = next;
  });
  return typeof value === 'string' && value.startsWith('"') ? (JSON.parse(value) as string) : formatJson(value, limit);
}

// Other

const sha = (name: 'SHA-1' | 'SHA-256' | 'SHA-512') => async (text: string) => hexOf(new Uint8Array(await crypto.subtle.digest(name, toBytes(text))));

function decodeJwt(text: string): string {
  const parts = text.trim().replace(/^bearer\s+/i, '').split('.');
  if (parts.length === 5) throw new InputError('This token is encrypted, so it cannot be read without its key.');
  const [header, payload] = parts;
  if (parts.length !== 3 || !header || !payload) throw new InputError('This is not a JWT. It needs three parts separated by dots.');
  try {
    return formatJson({ entries: [
      { key: '"header"', value: readJson(fromBase64(header)) },
      { key: '"payload"', value: readJson(fromBase64(payload)) },
    ] });
  } catch {
    throw new InputError('This is not a JWT. Its parts could not be read.');
  }
}

function count(text: string): string {
  let characters = 0;
  for (const _ of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) characters += 1;
  let words = 0;
  for (const part of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) if (part.isWordLike) words += 1;
  return [
    `Characters: ${characters}`,
    `Words: ${words}`,
    `Lines: ${text.split(/\r\n|\r|\n/).length}`,
    `Bytes: ${new TextEncoder().encode(text).length}`,
  ].join('\n');
}

export const NOTE_FUNCTIONS: readonly NoteFunction[] = [
  { id: 'upper', name: 'UPPERCASE', group: 'Text', about: 'Every letter as a capital', words: 'case capitals caps', format: 'keep', run: (text) => text.toUpperCase() },
  { id: 'lower', name: 'lowercase', group: 'Text', about: 'Every letter small', words: 'case small', format: 'keep', run: (text) => text.toLowerCase() },
  { id: 'title', name: 'Title Case', group: 'Text', about: 'Each word starts with a capital', words: 'capitalize', format: 'keep', run: titleCase },
  { id: 'sentence', name: 'Sentence case', group: 'Text', about: 'Each sentence and line starts with a capital', words: 'capitalize', format: 'keep', run: sentenceCase },
  { id: 'camel', name: 'camelCase', group: 'Text', about: 'Each line as one name', words: 'variable', format: 'keep', run: joinWords('', (word, index) => (index === 0 ? word.toLowerCase() : capital(word.toLowerCase()))) },
  { id: 'pascal', name: 'PascalCase', group: 'Text', about: 'Each line as one name', words: 'variable class', format: 'keep', run: joinWords('', (word) => capital(word.toLowerCase())) },
  { id: 'snake', name: 'snake_case', group: 'Text', about: 'Each line as one name', words: 'variable underscore', format: 'keep', run: joinWords('_', (word) => word.toLowerCase()) },
  { id: 'kebab', name: 'kebab-case', group: 'Text', about: 'Each line as one name', words: 'dash hyphen slug', format: 'keep', run: joinWords('-', (word) => word.toLowerCase()) },
  { id: 'constant', name: 'CONSTANT_CASE', group: 'Text', about: 'Each line as one name', words: 'variable env', format: 'keep', run: joinWords('_', (word) => word.toUpperCase()) },
  { id: 'trim', name: 'Trim', group: 'Text', about: 'Remove space before and after the text', words: 'strip whitespace', format: 'keep', run: (text) => text.trim() },
  { id: 'collapse', name: 'Collapse spaces', group: 'Text', about: 'Several spaces in a row become one', words: 'whitespace squeeze', format: 'keep', run: (text) => text.replace(/(\S)[^\S\r\n]+(?=\S)/g, '$1 ') },
  { id: 'reverse', name: 'Reverse text', group: 'Text', about: 'Last character first', words: 'backwards flip', format: 'keep', run: reverseText },

  { id: 'sort', name: 'Sort lines A to Z', group: 'Lines', about: 'Numbers sort by value', words: 'order alphabetical ascending', format: 'keep', run: onLines((lines) => lines.sort(byName.compare)) },
  { id: 'sort-down', name: 'Sort lines Z to A', group: 'Lines', about: 'Numbers sort by value', words: 'order alphabetical descending', format: 'keep', run: onLines((lines) => lines.sort((a, b) => byName.compare(b, a))) },
  { id: 'reverse-lines', name: 'Reverse lines', group: 'Lines', about: 'Last line first', words: 'order flip', format: 'keep', run: onLines((lines) => lines.reverse()) },
  { id: 'shuffle', name: 'Shuffle lines', group: 'Lines', about: 'Random order', words: 'randomize mix', format: 'keep', live: false, run: onLines(shuffle) },
  { id: 'dedupe', name: 'Remove duplicate lines', group: 'Lines', about: 'Keep the first of each', words: 'unique dedupe repeated', format: 'keep', run: onLines(withoutRepeats) },
  { id: 'no-empty', name: 'Remove empty lines', group: 'Lines', about: 'Delete lines without text', words: 'blank', format: 'keep', run: onLines((lines) => lines.filter((line) => line.trim())) },
  { id: 'trim-lines', name: 'Trim each line', group: 'Lines', about: 'Remove space before and after every line', words: 'strip whitespace indentation', format: 'keep', run: onLines((lines) => lines.map((line) => line.trim())) },

  { id: 'base64', name: 'Base64 encode', group: 'Encoding', about: 'Text to Base64', format: 'plain', run: toBase64 },
  { id: 'base64-decode', name: 'Base64 decode', group: 'Encoding', about: 'Base64 to text', words: 'unencode', format: 'guess', run: fromBase64 },
  { id: 'url', name: 'URL encode', group: 'Encoding', about: 'Make text safe inside a link', words: 'percent uri escape', format: 'plain', run: encodeUrl },
  { id: 'url-decode', name: 'URL decode', group: 'Encoding', about: 'Turn %20 and similar back into text', words: 'percent uri unescape', format: 'guess', run: decodeUrl },
  { id: 'hex', name: 'Hex encode', group: 'Encoding', about: 'Text to hex bytes', words: 'hexadecimal', format: 'plain', run: (text) => hexOf(toBytes(text)) },
  { id: 'hex-decode', name: 'Hex decode', group: 'Encoding', about: 'Hex bytes to text', words: 'hexadecimal', format: 'guess', run: fromHex },
  { id: 'html', name: 'HTML encode', group: 'Encoding', about: 'Make text safe inside HTML', words: 'entities escape', format: 'plain', run: encodeHtml },
  { id: 'html-decode', name: 'HTML decode', group: 'Encoding', about: 'Turn &amp; and similar back into text', words: 'entities unescape', format: 'guess', run: decodeHtml },

  { id: 'json-format', name: 'Format JSON', group: 'JSON', about: 'One value per line, indented', words: 'pretty beautify indent', format: 'json', run: onJson((json, _option, limit) => formatJson(json, limit)) },
  { id: 'json-minify', name: 'Minify JSON', group: 'JSON', about: 'As short as possible', words: 'compact compress', format: 'json', run: onJson(minifyJson) },
  { id: 'json-sort', name: 'Sort JSON keys', group: 'JSON', about: 'Keys A to Z at every level', words: 'order alphabetical', format: 'json', run: onJson((json, _option, limit) => formatJson(sortJsonKeys(json), limit)) },
  { id: 'json-field', name: 'Extract field', group: 'JSON', about: 'Take one value out of JSON', words: 'path get pick value query', format: 'guess', option: { label: 'Field', placeholder: 'user.items[0].email' }, run: onJson(extractField) },

  { id: 'md5', name: 'MD5', group: 'Other', about: 'Checksum. Not safe for security', words: 'hash digest', format: 'plain', run: async (text) => (await import('./md5')).md5(toBytes(text)) },
  { id: 'sha1', name: 'SHA-1', group: 'Other', about: 'Checksum. Not safe for security', words: 'hash digest', format: 'plain', run: sha('SHA-1') },
  { id: 'sha256', name: 'SHA-256', group: 'Other', about: 'Secure hash', words: 'hash digest checksum', format: 'plain', run: sha('SHA-256') },
  { id: 'sha512', name: 'SHA-512', group: 'Other', about: 'Secure hash', words: 'hash digest checksum', format: 'plain', run: sha('SHA-512') },
  { id: 'jwt', name: 'Decode JWT', group: 'Other', about: 'Show what a token contains. Does not check its signature', words: 'token bearer', format: 'json', run: decodeJwt },
  { id: 'count', name: 'Count', group: 'Other', about: 'Characters, words, lines and bytes', words: 'length statistics', format: 'plain', run: count },
];

export function findFunction(id: string): NoteFunction | undefined {
  return NOTE_FUNCTIONS.find((fn) => fn.id === id);
}

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const split = (text: string) => text.split(/\s+/).map(squash).filter(Boolean);

/** Every typed word must match. Matches at the start of a name come first. */
export function findFunctions(query: string): readonly NoteFunction[] {
  const typed = split(query);
  if (typed.length === 0) return NOTE_FUNCTIONS;
  const found: Array<{ fn: NoteFunction; score: number }> = [];
  for (const fn of NOTE_FUNCTIONS) {
    const name = squash(fn.name);
    const nameWords = split(fn.name);
    const others = split(`${fn.words ?? ''} ${fn.group}`);
    let score = 0;
    const all = typed.every((word) => {
      const points = name.startsWith(word) ? 4 : nameWords.some((entry) => entry.startsWith(word)) ? 3 : name.includes(word) ? 2 : others.some((entry) => entry.startsWith(word)) ? 1 : 0;
      score += points;
      return points > 0;
    });
    // Typing the name without spaces, such as "sortlines", works too.
    if (all) found.push({ fn, score });
    else if (name.includes(squash(query))) found.push({ fn, score: 2 });
  }
  return found.sort((a, b) => b.score - a.score).map((entry) => entry.fn);
}
