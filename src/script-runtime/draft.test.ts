import { describe, expect, test } from 'bun:test';
import { defaultDraft, loadDraft, parseDraft, PLAYGROUND_DRAFT_KEY, readDraft, writeDraft } from './draft';
import { LIMITS } from './limits';

function memoryStorage(memory = new Map<string, string>()) {
  return {
    memory,
    storage: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => { memory.set(key, value); },
    },
  };
}

describe('playground draft', () => {
  test('round-trips a valid draft and rejects corrupt storage', () => {
    const { memory, storage } = memoryStorage();
    const draft = defaultDraft();
    expect(writeDraft(storage, draft)).toBe(true);
    expect(readDraft(storage).source).toBe(draft.source);
    memory.set(PLAYGROUND_DRAFT_KEY, '{');
    expect(loadDraft(storage).status).toBe('corrupt');
    expect(readDraft(storage).source).toBe(defaultDraft().source);
    expect(parseDraft({ version: 99, language: 'typescript', source: '1', inputText: '', tab: 'result' })).toBeNull();
  });

  test('restores a valid-sized draft that needs substantial JSON escaping', () => {
    const { storage } = memoryStorage();
    const draft = { ...defaultDraft(), language: 'javascript' as const, source: 'keep-me', inputText: '"'.repeat(1_200_000) };
    expect(writeDraft(storage, draft)).toBe(true);
    const restored = loadDraft(storage);
    expect(restored.status).toBe('ok');
    expect(restored.draft.source).toBe('keep-me');
    expect(restored.draft.inputText).toBe(draft.inputText);
    expect(restored.draft.inputText.length).toBeLessThanOrEqual(LIMITS.inputChars);
  });

  test('reports storage unavailability instead of claiming success', () => {
    expect(writeDraft(null, defaultDraft())).toBe(false);
    expect(loadDraft(null).status).toBe('unavailable');
    const throwing = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); },
    };
    expect(writeDraft(throwing, defaultDraft())).toBe(false);
    expect(loadDraft(throwing).status).toBe('corrupt');
  });

  test('uses the same serialized size cap for reads and writes', () => {
    const { memory, storage } = memoryStorage();
    memory.set(PLAYGROUND_DRAFT_KEY, 'x'.repeat(LIMITS.draftBytes + 1));
    expect(loadDraft(storage).status).toBe('oversized');
    const huge = { ...defaultDraft(), source: 'keep-me', inputText: '\u0001'.repeat(1_000_000) };
    expect(writeDraft(storage, huge)).toBe(false);
  });
});
