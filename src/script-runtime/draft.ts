import { LIMITS } from './limits';
import type { Language } from './protocol';
import { utf8Bytes } from './utf8';

export const PLAYGROUND_DRAFT_KEY = 'raais-canvas-script-playground-v1';
export const PLAYGROUND_DRAFT_VERSION = 1;

export type PlaygroundTab = 'result' | 'console' | 'problems' | 'emitted';

export interface PlaygroundDraft {
  version: typeof PLAYGROUND_DRAFT_VERSION;
  language: Language;
  source: string;
  inputText: string;
  tab: PlaygroundTab;
}

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem'>;

export type DraftLoadStatus = 'ok' | 'empty' | 'corrupt' | 'oversized' | 'unavailable';

export interface DraftLoad {
  status: DraftLoadStatus;
  draft: PlaygroundDraft;
}

export const DEFAULT_TS_SOURCE = `interface User {
  name: string;
  active: boolean;
}

const users = input as User[];
console.log('Total:', users.length);
users.filter(u => u.active).map(u => u.name);
`;

export const DEFAULT_JS_SOURCE = `const users = input;
console.log('Total:', users.length);
users.filter(u => u.active).map(u => u.name);
`;

export const DEFAULT_INPUT = `[
  {"name":"Alex","active":true},
  {"name":"Sam","active":false}
]`;

export function defaultDraft(language: Language = 'typescript'): PlaygroundDraft {
  return {
    version: PLAYGROUND_DRAFT_VERSION,
    language,
    source: language === 'typescript' ? DEFAULT_TS_SOURCE : DEFAULT_JS_SOURCE,
    inputText: DEFAULT_INPUT,
    tab: 'result',
  };
}

function isTab(value: unknown): value is PlaygroundTab {
  return value === 'result' || value === 'console' || value === 'problems' || value === 'emitted';
}

export function draftFitsLimits(draft: Pick<PlaygroundDraft, 'source' | 'inputText'>): boolean {
  return utf8Bytes(draft.source) <= LIMITS.sourceBytes
    && draft.inputText.length <= LIMITS.inputChars
    && utf8Bytes(draft.inputText) <= LIMITS.inputBytes;
}

export function serializeDraft(draft: PlaygroundDraft): string | null {
  const parsed = parseDraft(draft);
  if (!parsed) return null;
  const serialized = JSON.stringify(parsed);
  if (serialized.length > LIMITS.draftBytes || utf8Bytes(serialized) > LIMITS.draftBytes) return null;
  return serialized;
}

export function parseDraft(value: unknown): PlaygroundDraft | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== PLAYGROUND_DRAFT_VERSION) return null;
  if (raw.language !== 'javascript' && raw.language !== 'typescript') return null;
  if (typeof raw.source !== 'string' || typeof raw.inputText !== 'string') return null;
  if (!draftFitsLimits({ source: raw.source, inputText: raw.inputText })) return null;
  return {
    version: PLAYGROUND_DRAFT_VERSION,
    language: raw.language,
    source: raw.source,
    inputText: raw.inputText,
    tab: isTab(raw.tab) ? raw.tab : 'result',
  };
}

export function loadDraft(storage: DraftStorage | null): DraftLoad {
  if (!storage) return { status: 'unavailable', draft: defaultDraft() };
  try {
    const stored = storage.getItem(PLAYGROUND_DRAFT_KEY);
    if (!stored) return { status: 'empty', draft: defaultDraft() };
    if (stored.length > LIMITS.draftBytes || utf8Bytes(stored) > LIMITS.draftBytes) {
      return { status: 'oversized', draft: defaultDraft() };
    }
    const parsed = parseDraft(JSON.parse(stored) as unknown);
    if (!parsed) return { status: 'corrupt', draft: defaultDraft() };
    return { status: 'ok', draft: parsed };
  } catch {
    return { status: 'corrupt', draft: defaultDraft() };
  }
}

export function readDraft(storage: DraftStorage | null): PlaygroundDraft {
  return loadDraft(storage).draft;
}

export function writeDraft(storage: DraftStorage | null, draft: PlaygroundDraft): boolean {
  if (!storage) return false;
  const serialized = serializeDraft(draft);
  if (!serialized) return false;
  try {
    storage.setItem(PLAYGROUND_DRAFT_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}
