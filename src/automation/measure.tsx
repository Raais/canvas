import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { MarkdownView } from '../components/MarkdownView';
import { FACTS_CHROME, FACTS_MIN_HEIGHT } from '../domain/note-facts';
import type { NoteContent } from './layout';

/** Enough to tell that a very long note is cut off, without rendering all of it. */
const MAX_MEASURED_TEXT = 20_000;
const MAX_REMEMBERED = 1000;

const remembered = new Map<string, number>();
let stage: { element: HTMLElement; root: Root } | null = null;

/** Renders the note out of sight with the board's own styles and returns the height it needs. */
export function measureNoteHeight(note: NoteContent, width: number): number {
  const text = note.text.slice(0, MAX_MEASURED_TEXT);
  const facts = document.querySelector('.board')?.hasAttribute('data-x-facts') === true;
  const key = JSON.stringify([width, note.presentation, note.filename ?? '', Boolean(note.mirror), text, facts]);
  const known = remembered.get(key);
  if (known !== undefined) return known;

  if (!stage) {
    const element = document.createElement('div');
    element.setAttribute('aria-hidden', 'true');
    element.inert = true;
    element.style.cssText = 'position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none;';
    document.body.append(element);
    stage = { element, root: createRoot(element) };
  }
  const { element, root } = stage;
  element.style.width = `${width}px`;
  flushSync(() => root.render(
    <div className="text-note" style={{ height: 'auto' }}>
      <div className="text-note-content" style={{ height: 'auto' }}>
        {note.filename ? <p className="source-filename">{note.filename}</p> : null}
        {note.mirror ? <p className="mirror-mark">Mirror</p> : null}
        {note.presentation === 'markdown' ? (
          <MarkdownView text={text} onToggle={() => {}} />
        ) : note.presentation === 'code' ? (
          <div className="code-view"><pre className="code-body"><code>{text}</code></pre></div>
        ) : (
          <p className="text-body">{text || 'Empty note'}</p>
        )}
      </div>
    </div>,
  ));
  // Line heights are fractional, and half a pixel too little already shows a scrollbar.
  let height = Math.ceil(element.getBoundingClientRect().height);
  // Facts sit above and below the text once the note is tall enough to hold them.
  if (facts && height + FACTS_CHROME >= FACTS_MIN_HEIGHT) height += FACTS_CHROME;
  flushSync(() => root.render(null));
  // Text measured before the fonts arrive would keep a wrong height.
  if (document.fonts.status === 'loaded') {
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(key, height);
  }
  return height;
}
