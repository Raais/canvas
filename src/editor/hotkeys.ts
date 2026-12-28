/** `mod` is Cmd on a Mac and Ctrl elsewhere. */
export type Key = string | 'mod';

export type Hotkey = { keys: Key[][]; what: string };

export type HotkeyGroup = { title: string; items: Hotkey[] };

/** Every shortcut canvas handles. Keep this in step with the key handlers it describes. */
export const HOTKEY_GROUPS: HotkeyGroup[] = [
  {
    title: 'Board',
    items: [
      { keys: [['mod', 'K']], what: 'Search' },
      { keys: [['P']], what: 'Pen' },
      { keys: [['E']], what: 'Eraser' },
      { keys: [['['], [']']], what: 'Zoom out or in one step, or hold to keep going' },
      { keys: [['Space']], what: 'Hold and drag to pan, also while drawing' },
      { keys: [['Esc']], what: 'Back to Select, or close what is open' },
    ],
  },
  {
    title: 'Selection',
    items: [
      { keys: [['G']], what: 'Bring the selected node into view' },
      { keys: [['Z']], what: 'Zoom out to fit everything, with nothing selected' },
      { keys: [['U']], what: 'Shrink the selected node to its smallest size' },
      { keys: [['Enter']], what: 'Edit the selected note, or change the selected live step' },
      { keys: [['F']], what: 'Change the note text: case, sorting, Base64, JSON and more' },
      { keys: [['L']], what: 'Link two selected nodes' },
      { keys: [['Shift', 'C']], what: 'Copy what is inside: image, link or note text' },
      { keys: [['mod', 'C']], what: 'Copy the selected nodes' },
      { keys: [['mod', 'V']], what: 'Paste' },
      { keys: [['mod', 'D']], what: 'Duplicate' },
      { keys: [['mod', 'G']], what: 'Group' },
      { keys: [['mod', 'Shift', 'G']], what: 'Ungroup' },
      { keys: [['Delete'], ['Backspace']], what: 'Delete' },
      { keys: [['Shift']], what: 'Drag on empty canvas to select several' },
      { keys: [['mod']], what: 'Click to add to or remove from the selection' },
      { keys: [['Shift']], what: 'Drag one node to reverse the pulling setting' },
    ],
  },
  {
    title: 'History',
    items: [
      { keys: [['mod', 'Z']], what: 'Undo' },
      { keys: [['mod', 'Shift', 'Z'], ['mod', 'Y']], what: 'Redo' },
    ],
  },
  {
    title: 'Editing a note',
    items: [
      { keys: [['mod', 'Enter'], ['Esc']], what: 'Finish editing' },
      { keys: [['mod', 'Z']], what: 'Undo typing' },
      { keys: [['mod', 'Shift', 'Z'], ['mod', 'Y']], what: 'Redo typing' },
    ],
  },
  {
    title: 'Search',
    items: [
      { keys: [['↑'], ['↓']], what: 'Move through results' },
      { keys: [['Enter']], what: 'Go to the result' },
    ],
  },
  {
    title: 'Changing note text',
    items: [
      { keys: [['Enter']], what: 'Put the result in a new note' },
      { keys: [['Shift', 'Enter']], what: 'Replace the text' },
      { keys: [['mod', 'Enter']], what: 'Add a live step that stays up to date' },
    ],
  },
  {
    title: 'PDF preview',
    items: [
      { keys: [['mod', 'F']], what: 'Find in the PDF' },
      { keys: [['←'], ['→']], what: 'Previous or next page' },
    ],
  },
];

export function keyLabel(key: Key, mac: boolean): string {
  if (key !== 'mod') return key;
  return mac ? '⌘' : 'Ctrl';
}

export function isMac(platform: string): boolean {
  return /mac/i.test(platform);
}
