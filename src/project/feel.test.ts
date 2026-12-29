import { describe, expect, test } from 'bun:test';
import { addNodes, createEmptyBoard } from '../domain/board';
import { createZoomSteps, revealChange } from '../domain/camera';
import { connectNodes } from '../domain/graph';
import type { Board, BoardNode } from '../domain/types';
import { systemAppearance } from '../persistence/db';

declare const Bun: { file(path: URL): { text(): Promise<string> } };

const now = '2026-12-29T00:00:00.000Z';
const CAMERA = { x: 0, y: 0, zoom: 1 };

function note(id: string, x: number, y: number, text = id): BoardNode {
  return { id, kind: 'text', x, y, width: 200, height: 100, text };
}

function boardOf(...nodes: BoardNode[]): Board {
  return addNodes(createEmptyBoard(now), nodes, now);
}

const near = (value: number, expected: number) => Math.abs(value - expected) < 1e-9;

describe('zoom steps', () => {
  test('quick steps add up, and a later step starts from the real zoom', () => {
    const step = createZoomSteps(150);
    expect(near(step('out', 1, 0), 1 / 1.2)).toBe(true);
    expect(near(step('out', 0.95, 50), 1 / 1.2 ** 2)).toBe(true);
    expect(near(step('in', 0.9, 100), 1 / 1.2)).toBe(true);
    expect(near(step('in', 2, 1000), 2.4)).toBe(true);
  });

  test('stays inside the zoom limits', () => {
    const step = createZoomSteps(150);
    expect(step('in', 5.9, 0)).toBe(6);
    expect(near(step('out', 5.95, 10), 5)).toBe(true);
    expect(createZoomSteps(150)('out', 0.1, 0)).toBe(0.1);
  });
});

describe('showing what undo changed', () => {
  const close = note('close', 100, 100);

  test('stays put when the change can be seen or nothing changed', () => {
    const board = boardOf(close, note('far', 5000, 0));
    expect(revealChange(board, board, CAMERA, 800, 600)).toBeNull();
    expect(revealChange(board, boardOf(note('close', 100, 100, 'edited'), note('far', 5000, 0)), CAMERA, 800, 600)).toBeNull();
    expect(revealChange(board, boardOf(close, note('far', 300, 0)), CAMERA, 800, 600)).toBeNull();
    expect(revealChange(board, boardOf(note('far', 5000, 0)), CAMERA, 800, 600)).toBeNull();
  });

  test('centers an off-screen change at the same zoom', () => {
    const view = revealChange(boardOf(close), boardOf(close, note('far', 5000, 3000)), CAMERA, 800, 600);
    expect(view).toEqual({ x: 400 - 5100, y: 300 - 3050, zoom: 1 });
    expect(revealChange(boardOf(close, note('far', 5000, 3000)), boardOf(close), CAMERA, 800, 600)).toEqual(view);
  });

  test('zooms out when the change does not fit, and ignores a sliver at the edge', () => {
    const wide = revealChange(boardOf(close), boardOf(close, note('a', 5000, 0), note('b', 9000, 0)), CAMERA, 800, 600);
    expect(wide!.zoom < 1).toBe(true);
    expect(revealChange(boardOf(close), boardOf(close, note('edge', 790, 100)), CAMERA, 800, 600) === null).toBe(false);
  });

  test('a changed link leads to the notes it joins', () => {
    const board = boardOf(close, note('a', 5000, 0), note('b', 5300, 0));
    const linked = connectNodes(board, 'a', 'b', 'right', 'left', now)!;
    expect(revealChange(linked, board, CAMERA, 800, 600)).toEqual({ x: 400 - 5250, y: 300 - 50, zoom: 1 });
  });
});

describe('first theme', () => {
  test('follows the system, and is dark when that is unknown', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const withSystem = (light: boolean) => Object.defineProperty(globalThis, 'window', { configurable: true, value: { matchMedia: () => ({ matches: light }) } });
    try {
      withSystem(true);
      expect(createEmptyBoard(now, systemAppearance()).appearance).toBe('light');
      withSystem(false);
      expect(systemAppearance()).toBe('dark');
    } finally {
      if (original) Object.defineProperty(globalThis, 'window', original);
      else delete (globalThis as { window?: unknown }).window;
    }
    expect(createEmptyBoard(now).appearance).toBe('dark');
  });
});

describe('readable colors', () => {
  type Color = number[];
  const hex = (value: string): Color => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
  const luminance = (color: Color) => color
    .map((part) => part / 255)
    .map((part) => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
    .reduce((sum, part, at) => sum + part * [0.2126, 0.7152, 0.0722][at]!, 0);
  const contrast = (a: Color, b: Color) => {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light! + 0.05) / (dark! + 0.05);
  };

  test('note text, links and code reach 4.5:1 on every note color in both themes', async () => {
    const css = await Bun.file(new URL('../styles/app.css', import.meta.url)).text();
    const vars = (selector: string) => {
      const start = css.indexOf(`${selector} {`);
      expect(start).toBeGreaterThan(-1);
      return Object.fromEntries([...css.slice(start, css.indexOf('}', start)).matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((match) => [match[1]!, match[2]!]));
    };
    const tinted = '.text-note:is(.note-bg-slate, .note-bg-sage, .note-bg-sand, .note-bg-rose)';
    const tones = [...css.matchAll(/^\.note-bg-\w+ \{ background: color-mix\(in srgb, (#\w{6}) (\d+)%, var\(--surface\)\); \}/gm)];
    expect(tones).toHaveLength(4);
    const dark = vars(':root');
    const light = { ...dark, ...vars("html[data-theme='light']") };
    const themes = [
      { plain: dark, colored: { ...dark, ...vars(`\n${tinted}`) } },
      { plain: light, colored: { ...light, ...vars(`html[data-theme='light'] ${tinted}`) } },
    ];
    const inks = ['text', 'muted', 'link', 'ink-blue', 'ink-sage', 'ink-warm', 'code-keyword', 'code-string', 'code-number', 'code-name'];
    for (const { plain, colored } of themes) {
      const surface = hex(plain.surface!);
      for (const ink of inks) {
        expect(contrast(hex(plain[ink] ?? plain.accent!), surface) >= 4.5).toBe(true);
        for (const tone of tones) {
          const share = Number(tone[2]) / 100;
          const paper = hex(tone[1]!).map((part, at) => part * share + surface[at]! * (1 - share));
          expect(contrast(hex(colored[ink]!), paper) >= 4.5).toBe(true);
        }
      }
    }
  });
});
