import { LIMITS } from '../script-runtime/limits';
import { parseInputText } from '../script-runtime/protocol';
import { utf8Bytes } from '../script-runtime/utf8';
import { addNodes, mapNode } from './board';
import { worldTopLeft } from './geometry';
import { parseStoredTimestamp } from './node-date';
import {
  SCRIPT_MIN_HEIGHT,
  SCRIPT_MIN_WIDTH,
  SCRIPT_NOTE_HEIGHT,
  SCRIPT_NOTE_WIDTH,
  SCRIPT_TITLE_LIMIT,
  type BackgroundTone,
  type Board,
  type Point,
  type ScriptLanguage,
  type ScriptNode,
  type TextNode,
  type TextTone,
} from './types';

export const SCRIPT_CONFIG_VERSION = 1 as const;
export const SCRIPT_DEFAULT_TITLE = 'Script';
export const SCRIPT_DEFAULT_INPUT = 'null';
export const SCRIPT_DEFAULT_SOURCE = `const value = input;
console.log(value);
value`;
export const SCRIPT_RESULT_NOTE_LIMIT = 1_048_576;

export type ScriptFields = {
  title: string;
  language: ScriptLanguage;
  source: string;
  inputText: string;
};

export type ScriptPatch = Partial<ScriptFields> & {
  backgroundTone?: BackgroundTone | 'default';
  textTone?: TextTone | 'default';
};

export function scriptDisplayTitle(title: string): string {
  const trimmed = title.trim();
  return trimmed || SCRIPT_DEFAULT_TITLE;
}

export function scriptLanguageLabel(language: ScriptLanguage): string {
  return language === 'typescript' ? 'TypeScript' : 'JavaScript';
}

export function isScriptLanguage(value: unknown): value is ScriptLanguage {
  return value === 'javascript' || value === 'typescript';
}

export function scriptTitleProblem(title: unknown): string | null {
  if (typeof title !== 'string') return 'title must be a string';
  if (title.length > SCRIPT_TITLE_LIMIT) return `title exceeds ${SCRIPT_TITLE_LIMIT} characters`;
  for (const char of title) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) return 'title contains a control character';
  }
  return null;
}

export function scriptSourceProblem(source: unknown): string | null {
  if (typeof source !== 'string') return 'source must be a string';
  if (utf8Bytes(source) > LIMITS.sourceBytes) return 'source exceeds 256 KiB';
  return null;
}

export function scriptInputProblem(inputText: unknown): string | null {
  if (typeof inputText !== 'string') return 'inputText must be a string';
  if (inputText.length > LIMITS.inputChars) return 'input exceeds 2,000,000 characters';
  if (utf8Bytes(inputText) > LIMITS.inputBytes) return 'input exceeds 2 MiB';
  return null;
}

export function scriptFieldsProblem(fields: { title?: unknown; language?: unknown; source?: unknown; inputText?: unknown; configVersion?: unknown }): string | null {
  if (fields.configVersion !== undefined && fields.configVersion !== SCRIPT_CONFIG_VERSION) return 'unsupported script configuration';
  if (fields.language !== undefined && !isScriptLanguage(fields.language)) return 'language must be javascript or typescript';
  if (fields.title !== undefined) {
    const problem = scriptTitleProblem(fields.title);
    if (problem) return problem;
  }
  if (fields.source !== undefined) {
    const problem = scriptSourceProblem(fields.source);
    if (problem) return problem;
  }
  if (fields.inputText !== undefined) {
    const problem = scriptInputProblem(fields.inputText);
    if (problem) return problem;
  }
  return null;
}

export function scriptRunProblem(node: Pick<ScriptNode, 'source' | 'inputText'>): string | null {
  const source = scriptSourceProblem(node.source);
  if (source) return source;
  const input = scriptInputProblem(node.inputText);
  if (input) return input;
  const parsed = parseInputText(node.inputText);
  return parsed.ok ? null : parsed.message;
}

export function executableSnapshot(node: Pick<ScriptNode, 'language' | 'source' | 'inputText'>): ScriptFields {
  return { title: '', language: node.language, source: node.source, inputText: node.inputText };
}

export function sameExecutable(left: Pick<ScriptNode, 'language' | 'source' | 'inputText'>, right: Pick<ScriptNode, 'language' | 'source' | 'inputText'>): boolean {
  return left.language === right.language && left.source === right.source && left.inputText === right.inputText;
}

export function createScriptNode(
  center: Point,
  now = new Date().toISOString(),
  options?: Partial<ScriptFields> & { parentId?: string },
): ScriptNode {
  const language = options?.language ?? 'javascript';
  return {
    id: crypto.randomUUID(),
    kind: 'script',
    ...(options?.parentId ? { parentId: options.parentId } : {}),
    x: Math.round(center.x - SCRIPT_NOTE_WIDTH / 2),
    y: Math.round(center.y - SCRIPT_NOTE_HEIGHT / 2),
    width: SCRIPT_NOTE_WIDTH,
    height: SCRIPT_NOTE_HEIGHT,
    title: options?.title ?? '',
    language,
    source: options?.source ?? SCRIPT_DEFAULT_SOURCE,
    inputText: options?.inputText ?? SCRIPT_DEFAULT_INPUT,
    configVersion: SCRIPT_CONFIG_VERSION,
    lastEditedAt: now,
  };
}

export function parseScriptNode(value: Record<string, unknown>, parentId: string | undefined, schemaVersion: number): ScriptNode | null {
  if (schemaVersion < 20) return null;
  if (value.configVersion !== SCRIPT_CONFIG_VERSION) return null;
  if (!isScriptLanguage(value.language)) return null;
  if (typeof value.title !== 'string' || scriptTitleProblem(value.title)) return null;
  if (typeof value.source !== 'string' || scriptSourceProblem(value.source)) return null;
  if (typeof value.inputText !== 'string' || scriptInputProblem(value.inputText)) return null;
  if (typeof value.width !== 'number' || typeof value.height !== 'number') return null;
  if (value.width < SCRIPT_MIN_WIDTH || value.height < SCRIPT_MIN_HEIGHT) return null;
  const backgroundTone = parseTone(value.backgroundTone, ['slate', 'sage', 'sand', 'rose'] as const);
  const textTone = parseTone(value.textTone, ['muted', 'blue', 'sage', 'warm'] as const);
  if (backgroundTone === null || textTone === null) return null;
  const lastEditedAt = parseStoredTimestamp(value.lastEditedAt);
  if (!lastEditedAt) return null;
  return {
    id: value.id as string,
    kind: 'script',
    ...(parentId ? { parentId } : {}),
    x: value.x as number,
    y: value.y as number,
    width: value.width,
    height: value.height,
    title: value.title,
    language: value.language,
    source: value.source,
    inputText: value.inputText,
    configVersion: SCRIPT_CONFIG_VERSION,
    ...(backgroundTone ? { backgroundTone } : {}),
    ...(textTone ? { textTone } : {}),
    lastEditedAt,
  };
}

export function updateScript(board: Board, id: string, patch: ScriptPatch, now = new Date().toISOString()): Board | { error: string } {
  const node = board.nodes.find((entry) => entry.id === id);
  if (!node || node.kind !== 'script') return { error: 'That node is not a script.' };
  const problem = scriptFieldsProblem(patch);
  if (problem) return { error: problem };
  const next = mapNode(board, id, (entry) => {
    if (entry.kind !== 'script') return entry;
    const updated: ScriptNode = { ...entry };
    let content = false;
    if (patch.title !== undefined && patch.title !== entry.title) {
      updated.title = patch.title;
      content = true;
    }
    if (patch.language !== undefined && patch.language !== entry.language) {
      updated.language = patch.language;
      content = true;
    }
    if (patch.source !== undefined && patch.source !== entry.source) {
      updated.source = patch.source;
      content = true;
    }
    if (patch.inputText !== undefined && patch.inputText !== entry.inputText) {
      updated.inputText = patch.inputText;
      content = true;
    }
    if (patch.backgroundTone !== undefined) {
      if (patch.backgroundTone === 'default') delete updated.backgroundTone;
      else updated.backgroundTone = patch.backgroundTone;
    }
    if (patch.textTone !== undefined) {
      if (patch.textTone === 'default') delete updated.textTone;
      else updated.textTone = patch.textTone;
    }
    if (!content && updated.backgroundTone === entry.backgroundTone && updated.textTone === entry.textTone) return entry;
    if (content) updated.lastEditedAt = now;
    return updated;
  }, now);
  return next;
}

export function canCreateScriptFromNote(node: TextNode | undefined): string | null {
  if (!node) return 'Select one unprotected JavaScript or TypeScript code note.';
  if (node.protection) return 'A password-protected note cannot become a script.';
  if (node.presentation !== 'code') return 'Only a JavaScript or TypeScript code note can become a script.';
  if (node.codeLanguage !== 'javascript' && node.codeLanguage !== 'typescript') return 'Only a JavaScript or TypeScript code note can become a script.';
  const problem = scriptSourceProblem(node.text);
  if (problem) return problem === 'source exceeds 256 KiB' ? 'That code note is larger than the 256 KiB script limit.' : problem;
  return null;
}

export function createScriptFromCodeNote(board: Board, noteId: string, now = new Date().toISOString()): { board: Board; id: string } | { error: string } {
  const node = board.nodes.find((entry) => entry.id === noteId);
  if (!node || node.kind !== 'text') return { error: 'Only an ordinary JavaScript or TypeScript code note can become a script.' };
  const problem = canCreateScriptFromNote(node);
  if (problem) return { error: problem };
  const language = node.codeLanguage === 'typescript' ? 'typescript' : 'javascript';
  const world = worldTopLeft(board.nodes, node);
  const script = createScriptNode(
    { x: world.x + node.width + 28 + SCRIPT_NOTE_WIDTH / 2, y: world.y + SCRIPT_NOTE_HEIGHT / 2 },
    now,
    { language, source: node.text, inputText: SCRIPT_DEFAULT_INPUT, title: '' },
  );
  if (node.parentId) script.parentId = node.parentId;
  return { board: addNodes(board, [script], now), id: script.id };
}

export function sourcePreview(source: string, limit = 160): string {
  const line = source.split(/\r?\n/).map((entry) => entry.trim()).find(Boolean) ?? '';
  if (!line) return 'Empty script';
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

function parseTone<T extends string>(value: unknown, allowed: readonly T[]): T | undefined | null {
  if (value == null) return undefined;
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : null;
}
