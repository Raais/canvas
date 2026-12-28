/** Below this zoom, note text is too small to read, so notes stop being scroll areas (see `data-far` in app.css). */
export const FAR_ZOOM = 0.5;

const SETTLE_MS = 140;
const SHOWS_DOTS = '.react-flow__node:hover, .react-flow__node.selected, .react-flow__node:focus-within';

export type ZoomStyle = {
  /** Call on every pan or zoom step. */
  move(zoom: number): void;
  /** Call when the zoom is set directly, outside a gesture. */
  settle(zoom: number): void;
  dispose(): void;
};

/**
 * Keeps connection dots the same size on screen at any zoom.
 *
 * Setting `--handle-scale` on the board restyles everything inside it, which is slow with many nodes on
 * screen. While zooming, only nodes that are showing their dots are updated. The rest follow once it stops.
 */
export function createZoomStyle(root: () => HTMLElement | null): ZoomStyle {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled: number | null = null;
  const touched = new Set<HTMLElement>();

  function setFar(board: HTMLElement, zoom: number) {
    const far = zoom < FAR_ZOOM;
    if (far === (board.dataset.far !== undefined)) return;
    if (far) board.dataset.far = '';
    else delete board.dataset.far;
  }

  function settle(zoom: number) {
    clearTimeout(timer);
    timer = undefined;
    const board = root();
    if (!board) return;
    setFar(board, zoom);
    board.style.setProperty('--handle-scale', String(1 / zoom));
    for (const node of touched) node.style.removeProperty('--handle-scale');
    touched.clear();
    settled = zoom;
  }

  return {
    move(zoom) {
      if (zoom === settled && timer === undefined) return;
      const board = root();
      if (!board) return;
      setFar(board, zoom);
      for (const node of board.querySelectorAll<HTMLElement>(SHOWS_DOTS)) {
        node.style.setProperty('--handle-scale', String(1 / zoom));
        touched.add(node);
      }
      clearTimeout(timer);
      timer = setTimeout(() => settle(zoom), SETTLE_MS);
    },
    settle,
    dispose() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
