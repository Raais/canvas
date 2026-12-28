import { describe, expect, test } from 'bun:test';
import { HOTKEY_GROUPS, isMac, keyLabel } from '../editor/hotkeys';

const listed = HOTKEY_GROUPS.flatMap((group) => group.items.flatMap((item) => item.keys.map((combo) => combo.join('+'))));

describe('keyboard shortcut list', () => {
  test('lists each shortcut the board handles', () => {
    for (const combo of ['mod+K', 'P', 'E', 'Space', 'Esc', 'G', 'Z', '[', ']', 'U', 'F', 'Enter', 'Shift+Enter', 'L', 'Shift+C', 'mod+C', 'mod+V', 'mod+D', 'mod+G', 'mod+Shift+G', 'Delete', 'mod+Z', 'mod+Shift+Z', 'mod+F']) {
      expect(listed).toContain(combo);
    }
  });

  test('shows Cmd on a Mac and Ctrl elsewhere', () => {
    expect(isMac('MacIntel')).toBe(true);
    expect(isMac('Win32')).toBe(false);
    expect(keyLabel('mod', true)).toBe('⌘');
    expect(keyLabel('mod', false)).toBe('Ctrl');
    expect(keyLabel('Shift', true)).toBe('Shift');
  });
});
