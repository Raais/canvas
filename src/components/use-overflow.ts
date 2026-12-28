import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

const NOTE_SCROLLER = '.text-body, .text-editor, .markdown-body, .code-body';

export function noteOverflowsY(root: ParentNode | null): boolean {
  const scroller = root?.querySelector(NOTE_SCROLLER);
  if (!(scroller instanceof HTMLElement)) return false;
  return scroller.scrollHeight > scroller.clientHeight + 1;
}

/** Chrome can keep a scrollbar after the text got shorter, because the scrollbar itself makes the text wrap. */
function dropStaleScrollbar(root: ParentNode | null) {
  const scroller = root?.querySelector(NOTE_SCROLLER);
  if (!(scroller instanceof HTMLElement)) return;
  scroller.style.overflow = 'hidden';
  void scroller.scrollHeight;
  scroller.style.overflow = '';
}

/** Whether the note content needs scrolling. `content` lists everything that can change its size. */
export function useOverflow(ref: RefObject<HTMLElement | null>, content: readonly unknown[]): boolean {
  const [overflows, setOverflows] = useState(false);
  const overflowed = useRef(false);
  overflowed.current = overflows;

  useLayoutEffect(() => {
    if (overflowed.current) dropStaleScrollbar(ref.current);
    setOverflows(noteOverflowsY(ref.current));
  }, content);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const observer = new ResizeObserver(() => setOverflows(noteOverflowsY(root)));
    observer.observe(root);
    return () => observer.disconnect();
  }, [ref]);

  return overflows;
}
