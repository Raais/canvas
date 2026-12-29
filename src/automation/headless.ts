import { createStepRunner } from '../alchemy/run-steps';
import { createEmptyBoard } from '../domain/board';
import type { Board, Viewport } from '../domain/types';
import { createCanvasApi, type CanvasHost } from './canvas-api';
import type { MeasureNote } from './layout';

/** Close to the real 14px text, for places without a page to measure in. */
export const estimateNoteHeight: MeasureNote = (note, width) => {
  const perLine = Math.max(1, Math.floor((width - 30) / 7.2));
  const lines = note.text.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(line.length / perLine)), 0);
  return lines * 21 + 26;
};

/** An in-memory canvas with the same API as an open tab. Used by the tests and by mcp/eval.ts. */
export function headlessCanvas(start: Board = createEmptyBoard()) {
  const state = {
    board: start,
    editing: null as string | null,
    busy: null as string | null,
    undone: [] as Board[],
    redone: [] as Board[],
    camera: { x: 0, y: 0, zoom: 1 } as Viewport,
    selection: [] as string[],
  };
  const runner = createStepRunner(() => {});
  const host: CanvasHost = {
    board: () => state.board,
    selection: () => state.selection,
    editingId: () => state.editing,
    viewport: () => state.camera,
    pane: () => ({ width: 1000, height: 800 }),
    busy: () => state.busy,
    commit(next, before) {
      if (before) {
        state.undone.push(before);
        state.redone = [];
      }
      state.board = next;
    },
    moveCamera(viewport) {
      state.camera = viewport;
    },
    select(ids) {
      state.selection = ids;
    },
    undo() {
      const previous = state.undone.pop();
      if (!previous) return;
      state.redone.push(state.board);
      state.board = previous;
    },
    redo() {
      const next = state.redone.pop();
      if (!next) return;
      state.undone.push(state.board);
      state.board = next;
    },
    noteHeight: estimateNoteHeight,
    results() {
      runner.update(state.board.nodes);
      return runner.results();
    },
    settle: () => runner.settle(() => state.board.nodes),
    picture: async (_node, limit) => ({ mimeType: 'image/jpeg', data: 'AAAA', width: limit, height: limit }),
  };
  return { state, api: createCanvasApi(host, 'test') };
}
