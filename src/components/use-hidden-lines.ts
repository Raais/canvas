import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { hiddenLines } from '../domain/note-facts';

const NOTE_SCROLLER = '.text-body, .text-editor, .markdown-body, .code-body';

/** Lines of a note that are below the visible part. Zero while the experiment is off, so nothing is measured. */
export function useHiddenLines(ref: RefObject<HTMLElement | null>, enabled: boolean, content: readonly unknown[]): number {
  const [lines, setLines] = useState(0);

  useLayoutEffect(() => {
    if (!enabled) {
      setLines(0);
      return;
    }
    const root = ref.current;
    const scroller = root?.querySelector(NOTE_SCROLLER);
    if (!(scroller instanceof HTMLElement)) {
      setLines(0);
      return;
    }
    const lineHeight = parseFloat(getComputedStyle(scroller).lineHeight);
    setLines(hiddenLines(scroller.scrollTop, scroller.clientHeight, scroller.scrollHeight, lineHeight));
  }, [ref, enabled, ...content]);

  useEffect(() => {
    const root = ref.current;
    if (!enabled || !root) return;
    const measure = () => {
      const scroller = root.querySelector(NOTE_SCROLLER);
      if (!(scroller instanceof HTMLElement)) return setLines(0);
      const lineHeight = parseFloat(getComputedStyle(scroller).lineHeight);
      setLines(hiddenLines(scroller.scrollTop, scroller.clientHeight, scroller.scrollHeight, lineHeight));
    };
    root.addEventListener('scroll', measure, true);
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => {
      root.removeEventListener('scroll', measure, true);
      observer.disconnect();
    };
  }, [ref, enabled]);

  return lines;
}
