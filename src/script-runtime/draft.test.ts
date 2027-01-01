import { describe, expect, test } from 'bun:test';
import { defaultDraft, parseDraft, PLAYGROUND_DRAFT_KEY, readDraft, writeDraft } from './draft';

describe('playground draft', () => {
  test('round-trips a valid draft and rejects corrupt storage', () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => { memory.set(key, value); },
    };
    const draft = defaultDraft();
    expect(writeDraft(storage, draft)).toBe(true);
    expect(readDraft(storage).source).toBe(draft.source);
    memory.set(PLAYGROUND_DRAFT_KEY, '{');
    expect(readDraft(storage).source).toBe(defaultDraft().source);
    expect(parseDraft({ version: 99, language: 'typescript', source: '1', inputText: '', tab: 'result' })).toBeNull();
  });
});
