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

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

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

export function parseDraft(value: unknown): PlaygroundDraft | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== PLAYGROUND_DRAFT_VERSION) return null;
  if (raw.language !== 'javascript' && raw.language !== 'typescript') return null;
  if (typeof raw.source !== 'string' || typeof raw.inputText !== 'string') return null;
  if (utf8Bytes(raw.source) > LIMITS.sourceBytes) return null;
  if (raw.inputText.length > LIMITS.inputChars || utf8Bytes(raw.inputText) > LIMITS.inputBytes) return null;
  return {
    version: PLAYGROUND_DRAFT_VERSION,
    language: raw.language,
    source: raw.source,
    inputText: raw.inputText,
    tab: isTab(raw.tab) ? raw.tab : 'result',
  };
}

export function readDraft(storage: PreferenceStorage | null): PlaygroundDraft {
  try {
    const stored = storage?.getItem(PLAYGROUND_DRAFT_KEY);
    if (!stored) return defaultDraft();
    if (stored.length > LIMITS.sourceBytes + LIMITS.inputBytes + 1024) return defaultDraft();
    return parseDraft(JSON.parse(stored) as unknown) ?? defaultDraft();
  } catch {
    return defaultDraft();
  }
}

export function writeDraft(storage: PreferenceStorage | null, draft: PlaygroundDraft): boolean {
  const parsed = parseDraft(draft);
  if (!parsed) return false;
  try {
    storage?.setItem(PLAYGROUND_DRAFT_KEY, JSON.stringify(parsed));
    return true;
  } catch {
    return false;
  }
}
