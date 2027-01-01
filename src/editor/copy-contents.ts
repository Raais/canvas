import type { StepResults } from '../alchemy/run-steps';
import { resolveMirrorSource } from '../domain/mirrors';
import type { Board, ImageNode } from '../domain/types';

export type CopyPlan =
  | { kind: 'text'; text: string; done: string }
  | { kind: 'image'; node: ImageNode; done: string }
  | { kind: 'none'; reason: string };

const NOTHING_TO_COPY = 'Select one note, image or website to copy its contents.';

/** What Shift+C puts on the clipboard: the contents of one node, not the node itself. */
export function planCopy(board: Board, selected: readonly string[], unlockedText: (id: string) => string | undefined, steps?: StepResults): CopyPlan {
  const node = selected.length === 1 ? board.nodes.find((entry) => entry.id === selected[0]) : undefined;
  switch (node?.kind) {
    case 'image':
      // Most sites do not let another page read their images, so a linked image copies its address.
      return node.source.type === 'external'
        ? { kind: 'text', text: node.source.url, done: 'Image link copied.' }
        : { kind: 'image', node, done: 'Image copied.' };
    case 'website':
      return { kind: 'text', text: node.url, done: 'Website link copied.' };
    case 'text': {
      const text = node.protection ? unlockedText(node.id) : node.text;
      if (text === undefined) return { kind: 'none', reason: 'Unlock this note to copy its text.' };
      return copyNote(text);
    }
    case 'mirror': {
      const source = resolveMirrorSource(board, node.id);
      return source ? copyNote(source.text) : { kind: 'none', reason: 'The original of this mirror is missing.' };
    }
    case 'script':
      return node.source
        ? { kind: 'text', text: node.source, done: 'Script source copied.' }
        : { kind: 'none', reason: 'This script has no source to copy.' };
    case 'step': {
      const result = steps?.get(node.id);
      if (!result?.ok) return { kind: 'none', reason: result?.pending ? result.error : 'This step has no result yet.' };
      return result.text ? { kind: 'text', text: result.text, done: 'Result copied.' } : { kind: 'none', reason: 'The result of this step is empty.' };
    }
    default:
      return { kind: 'none', reason: NOTHING_TO_COPY };
  }
}

function copyNote(text: string): CopyPlan {
  return text ? { kind: 'text', text, done: 'Note text copied.' } : { kind: 'none', reason: 'This note is empty.' };
}

/** Copies the original picture. The bytes are passed as a promise because Safari only allows writing during the key press. */
export function writeImage(blob: Blob): Promise<void> {
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(blob) })]);
}

/** PNG is the only image format browsers reliably put on the clipboard. */
async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No drawing context.');
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('The image could not be converted.'))), 'image/png');
    });
  } finally {
    bitmap.close();
  }
}
