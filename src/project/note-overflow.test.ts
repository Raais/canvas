import './happy-dom-setup';
import { describe, expect, test } from 'bun:test';
import { noteOverflowsY, textEditorHistoryCommand } from '../components/TextNoteNode';

function scroller(className: string, scrollHeight: number, clientHeight: number): HTMLElement {
  const root = document.createElement('div');
  const body = document.createElement(className === 'text-editor' ? 'textarea' : 'div');
  body.className = className;
  Object.defineProperty(body, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(body, 'clientHeight', { configurable: true, value: clientHeight });
  root.appendChild(body);
  return root;
}

describe('text note vertical overflow', () => {
  test('locks zoom only when the note content is taller than the note', () => {
    expect(noteOverflowsY(scroller('text-body', 240, 140))).toBe(true);
    expect(noteOverflowsY(scroller('markdown-body', 140, 140))).toBe(false);
    expect(noteOverflowsY(scroller('code-body', 141, 140))).toBe(false);
    expect(noteOverflowsY(scroller('text-editor', 142, 140))).toBe(true);
    expect(noteOverflowsY(null)).toBe(false);
    expect(noteOverflowsY(document.createElement('div'))).toBe(false);
  });

  test('keeps undo and redo inside the text editor', () => {
    const command = (key: string, extra: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => textEditorHistoryCommand({
      key,
      metaKey: extra.meta === true,
      ctrlKey: extra.ctrl === true,
      altKey: extra.alt === true,
      shiftKey: extra.shift === true,
    });
    expect(command('z', { ctrl: true })).toBe('undo');
    expect(command('z', { meta: true })).toBe('undo');
    expect(command('z', { ctrl: true, shift: true })).toBe('redo');
    expect(command('y', { ctrl: true })).toBe('redo');
    expect(command('z')).toBeNull();
    expect(command('z', { ctrl: true, alt: true })).toBeNull();
  });
});
