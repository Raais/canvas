import './happy-dom-setup';
import { describe, expect, test } from 'bun:test';
import { createZoomStyle, FAR_ZOOM } from '../editor/zoom-style';

const scale = (element: HTMLElement) => element.style.getPropertyValue('--handle-scale');
const settled = () => new Promise((resolve) => setTimeout(resolve, 200));

function setup() {
  const board = document.createElement('div');
  const selected = document.createElement('div');
  selected.className = 'react-flow__node selected';
  const plain = document.createElement('div');
  plain.className = 'react-flow__node';
  board.append(selected, plain);
  const style = createZoomStyle(() => board);
  style.settle(1);
  return { board, selected, plain, style };
}

describe('zoom styling', () => {
  test('updates only nodes showing dots during a zoom, then the whole board', async () => {
    const { board, selected, plain, style } = setup();
    style.move(0.5);
    expect(scale(selected)).toBe('2');
    expect(scale(plain)).toBe('');
    expect(scale(board)).toBe('1');
    await settled();
    expect(scale(board)).toBe('2');
    expect(scale(selected)).toBe('');
  });

  test('does nothing while panning', () => {
    const { selected, style } = setup();
    style.move(1);
    expect(scale(selected)).toBe('');
  });

  test('zooming out and back in one gesture ends at the final zoom', async () => {
    const { board, selected, style } = setup();
    style.move(0.5);
    style.move(1);
    expect(scale(selected)).toBe('1');
    await settled();
    expect(scale(board)).toBe('1');
    expect(scale(selected)).toBe('');
  });

  test('marks the board as far only below the limit', () => {
    const { board, style } = setup();
    style.move(FAR_ZOOM);
    expect(board.dataset.far === undefined).toBe(true);
    style.move(FAR_ZOOM - 0.01);
    expect(board.dataset.far === undefined).toBe(false);
    style.move(FAR_ZOOM);
    expect(board.dataset.far === undefined).toBe(true);
    style.dispose();
  });
});
