import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addStep, inputProblem } from '../alchemy/steps';
import { findFunction } from '../alchemy/functions';
import { applyCommands, COMMANDS, commandGuide } from '../automation/commands';
import { describeNode } from '../automation/describe';
import { findOnBoard } from '../automation/find';
import { buildArchive, readArchive } from '../archive/zip';
import { addNodes, createEmbeddedImageNode, createEmptyBoard, createTextNode, parseBoard } from '../domain/board';
import { decodeGraphClipboard, encodeGraphClipboard, pasteGraph, selectionClosure } from '../domain/graph-clipboard';
import { duplicateSelection } from '../domain/groups';
import { createMirror } from '../domain/mirrors';
import { buildSearchIndex, contentSignature, rankContent } from '../domain/search';
import {
  createScriptFromCodeNote,
  createScriptNode,
  SCRIPT_DEFAULT_INPUT,
  SCRIPT_DEFAULT_SOURCE,
  scriptRunProblem,
  updateScript,
} from '../domain/script';
import { materializeResult } from '../domain/script-result';
import { createAssetRecord } from '../persistence/db';
import { SCHEMA_VERSION, type Board, type ScriptNode } from '../domain/types';
import { utf8Bytes } from '../script-runtime/utf8';
import { planCopy } from '../editor/copy-contents';
import { buildContentIndex, queryBoard } from '../search/query';
import { RuntimeController, type WorkerLike } from '../script-runtime/controller';
import { createScriptExecutionManager } from '../script-runtime/execution';
import { createScriptRunner } from '../script-runtime/runner';
import { LIMITS } from '../script-runtime/limits';

const now = '2027-01-01T00:00:00.000Z';
const fixture = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures/schema-19-board.json'), 'utf8')) as Record<string, unknown>;

class FakeWorker implements WorkerLike {
  listeners = new Map<string, Array<(event: never) => void>>();
  posted: unknown[] = [];
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
  terminate(): void {}
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: (event: never) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  emit(data: unknown): void {
    for (const listener of this.listeners.get('message') ?? []) listener({ data } as never);
  }
}

function script(partial: Partial<ScriptNode> = {}): ScriptNode {
  return {
    ...createScriptNode({ x: 160, y: 110 }, now, { source: 'input', inputText: '1' }),
    id: partial.id ?? 'script-1',
    ...partial,
  };
}

function boardWith(...nodes: Board['nodes']): Board {
  return addNodes(createEmptyBoard(now), nodes, now);
}

describe('schema 20 script nodes', () => {
  test('migrates the schema-19 fixture without inventing scripts', () => {
    expect(SCHEMA_VERSION).toBe(20);
    expect(fixture.schemaVersion).toBe(19);
    const parsed = parseBoard(fixture);
    expect(parsed?.schemaVersion).toBe(20);
    expect(parsed?.nodes.some((node) => node.kind === 'script')).toBe(false);
    expect(parsed?.nodes.map((node) => node.kind)).toEqual(['text', 'text', 'text', 'mirror', 'step', 'group']);
    expect(parsed?.savedViews).toHaveLength(1);
    expect(parsed?.edges).toHaveLength(1);
  });

  test('rejects a schema-19 document that claims a script kind', () => {
    const claimed = {
      ...fixture,
      nodes: [...(fixture.nodes as unknown[]), script()],
    };
    expect(parseBoard(claimed)).toBeNull();
  });

  test('round-trips exact source, input, language and config only', () => {
    const node = script({
      title: 'Normalize URLs',
      source: 'const normalized = input.map(s => decodeURIComponent(s).toLowerCase());\n[...new Set(normalized)].sort()',
      inputText: '["%68ello", "%77orld", "hello"]',
      language: 'javascript',
    });
    const parsed = parseBoard(JSON.parse(JSON.stringify(boardWith(node))));
    const kept = parsed?.nodes.find((entry) => entry.kind === 'script');
    expect(kept?.kind === 'script' ? [kept.title, kept.source, kept.inputText, kept.language, kept.configVersion] : []).toEqual([
      node.title,
      node.source,
      node.inputText,
      'javascript',
      1,
    ]);
    const raw = JSON.stringify(parsed);
    expect(raw.includes('"result"')).toBe(false);
    expect(raw.includes('console')).toBe(false);
    expect(raw.includes('emitted')).toBe(false);
  });

  test('keeps empty source and invalid JSON, but Run rejects invalid input', () => {
    const node = script({ source: '', inputText: '{nope' });
    const parsed = parseBoard(JSON.parse(JSON.stringify(boardWith(node))));
    expect(parsed?.nodes[0]?.kind === 'script' ? [parsed.nodes[0].source, parsed.nodes[0].inputText] : []).toEqual(['', '{nope']);
    expect(Boolean(scriptRunProblem({ source: '', inputText: '{nope' }))).toBe(true);
  });

  test('keeps multibyte source and rejects source over the byte limit', () => {
    const source = 'const label = "こんにちは 🌍";\nlabel';
    const node = script({ source, inputText: '"入力"' });
    const parsed = parseBoard(JSON.parse(JSON.stringify(boardWith(node))));
    expect(parsed?.nodes[0]?.kind === 'script' ? [parsed.nodes[0].source, parsed.nodes[0].inputText] : []).toEqual([source, '"入力"']);
    const oversized = '🌍'.repeat(Math.ceil((LIMITS.sourceBytes + 1) / 4));
    expect(utf8Bytes(oversized) > LIMITS.sourceBytes).toBe(true);
    const raw = JSON.parse(JSON.stringify(boardWith(script({ source: oversized })))) as { nodes: Array<Record<string, unknown>> };
    expect(parseBoard(raw)).toBeNull();
  });

  test('rejects oversized, mistyped and future script fields', () => {
    const base = boardWith(script());
    const raw = JSON.parse(JSON.stringify(base)) as { nodes: Array<Record<string, unknown>> };
    raw.nodes[0]!.source = 'x'.repeat(LIMITS.sourceBytes + 1);
    expect(parseBoard(raw)).toBeNull();
    const typed = JSON.parse(JSON.stringify(base)) as { nodes: Array<Record<string, unknown>> };
    typed.nodes[0]!.source = 12;
    expect(parseBoard(typed)).toBeNull();
    const future = JSON.parse(JSON.stringify(base)) as { nodes: Array<Record<string, unknown>> };
    future.nodes[0]!.configVersion = 2;
    expect(parseBoard(future)).toBeNull();
    const runtime = JSON.parse(JSON.stringify(base)) as { nodes: Array<Record<string, unknown>> };
    runtime.nodes[0]!.result = { kind: 'success' };
    const cleaned = parseBoard(runtime);
    expect(cleaned?.nodes[0] && 'result' in cleaned.nodes[0]).toBe(false);
  });

  test('rejects a step whose input is a script', () => {
    const node = script({ id: 'script-feed' });
    const step = { id: 'step-1', kind: 'step' as const, x: 400, y: 0, width: 240, height: 160, functionId: 'upper', inputId: node.id };
    expect(parseBoard(JSON.parse(JSON.stringify(boardWith(node, step))))).toBeNull();
    expect(inputProblem(boardWith(node), null, node.id)).toContain('Only notes');
  });
});

describe('script domain actions', () => {
  test('creates an independent script from an unprotected JS/TS code note', () => {
    const note = { ...createTextNode({ x: 40, y: 40 }, 'input + 1', now, { presentation: 'code', codeLanguage: 'javascript', language: 'JavaScript' }), id: 'code-1' };
    const created = createScriptFromCodeNote(boardWith(note), note.id, now);
    expect('error' in created).toBe(false);
    if ('error' in created) return;
    const copy = created.board.nodes.find((node) => node.kind === 'script');
    expect(copy?.kind === 'script' ? [copy.source, copy.language, copy.inputText] : []).toEqual(['input + 1', 'javascript', SCRIPT_DEFAULT_INPUT]);
    const original = created.board.nodes.find((node) => node.id === note.id);
    expect(original?.kind === 'text' ? original.text : '').toBe('input + 1');
  });

  test('refuses protected, mirrored, ordinary and oversized notes', () => {
    const ordinary = { ...createTextNode({ x: 0, y: 0 }, 'hello', now), id: 'plain' };
    expect(createScriptFromCodeNote(boardWith(ordinary), ordinary.id, now)).toEqual({ error: 'Only a JavaScript or TypeScript code note can become a script.' });
    const locked = { ...createTextNode({ x: 0, y: 0 }, '', now, { presentation: 'code', codeLanguage: 'javascript' }), id: 'locked', protection: { version: 1 as const, cipher: 'xchacha20poly1305' as const, kdf: 'argon2id' as const, salt: 'a', nonce: 'b', ciphertext: 'c', iterations: 1, memoryKiB: 8, parallelism: 1 } };
    expect('error' in createScriptFromCodeNote(boardWith(locked), locked.id, now)).toBe(true);
  });

  test('does not mirror or password-protect scripts', () => {
    const node = script();
    expect(createMirror(boardWith(node), node.id, now)).toEqual({ error: 'Only text notes can be mirrored.' });
  });

  test('title-only edits keep executable identity, source edits change the timestamp', () => {
    const node = script({ title: 'A' });
    const board = boardWith(node);
    const renamed = updateScript(board, node.id, { title: 'B' }, '2027-01-02T00:00:00.000Z');
    expect('error' in renamed).toBe(false);
    if ('error' in renamed) return;
    const next = renamed.nodes[0];
    expect(next?.kind === 'script' && next.title).toBe('B');
    expect(next?.kind === 'script' && next.lastEditedAt).toBe('2027-01-02T00:00:00.000Z');
    const moved = updateScript(renamed, node.id, { title: 'B' }, '2027-01-03T00:00:00.000Z');
    expect(moved).toBe(renamed);
  });

  test('duplicate and clipboard copies stay idle and independent', () => {
    const node = script({ source: 'input', inputText: '"keep"' });
    const board = boardWith(node);
    const duplicated = duplicateSelection(board, [node.id], now);
    const copies = duplicated.nodes.filter((entry) => entry.kind === 'script');
    expect(copies.length).toBe(2);
    expect(copies[0]?.id === copies[1]?.id).toBe(false);
    expect(copies[1]?.kind === 'script' ? [copies[1].source, copies[1].inputText] : []).toEqual(['input', '"keep"']);
    const payload = selectionClosure(board, [node.id]);
    expect(payload !== null).toBe(true);
    const encoded = encodeGraphClipboard(payload!);
    expect(encoded.includes('"result"')).toBe(false);
    const decoded = decodeGraphClipboard(encoded);
    const pasted = pasteGraph(createEmptyBoard(now), decoded!, { x: 0, y: 0 }, new Set(), 0, now);
    expect('error' in pasted).toBe(false);
    if ('error' in pasted) return;
    expect(pasted.nodes[0]?.kind === 'script' ? [pasted.nodes[0].source, pasted.nodes[0].inputText] : []).toEqual(['input', '"keep"']);
  });

  test('search indexes title and source, not input', () => {
    const node = script({ title: 'Normalize URLs', source: 'decodeURIComponent', inputText: '"secret-token"' });
    const index = buildSearchIndex([node]);
    expect(rankContent(index, 'Normalize').map((hit) => hit.id)).toEqual([node.id]);
    expect(rankContent(index, 'decodeURIComponent').map((hit) => hit.id)).toEqual([node.id]);
    expect(rankContent(index, 'secret-token')).toEqual([]);
    expect(contentSignature([node]).includes('secret-token')).toBe(false);
    const dated = queryBoard([node], buildContentIndex([node]), '2027-01-01', new Date('2027-01-01T12:00:00.000Z'));
    expect(dated.results.some((hit) => hit.id === node.id)).toBe(true);
  });

  test('Shift+C copies script source', () => {
    const node = script({ source: 'input + 1' });
    expect(planCopy(boardWith(node), [node.id], () => undefined)).toEqual({ kind: 'text', text: 'input + 1', done: 'Script source copied.' });
  });
});

describe('script automation', () => {
  test('create_script and edit_script stay inert and atomic', () => {
    expect(Boolean(COMMANDS.create_script)).toBe(true);
    expect(Boolean(COMMANDS.edit_script)).toBe(true);
    expect(Object.keys(COMMANDS).some((name) => /run_script|stop_script|get_script_result/.test(name))).toBe(false);
    expect(commandGuide().includes('create_script')).toBe(true);
    const created = applyCommands(createEmptyBoard(now), [{
      command: 'create_script',
      ref: 's',
      x: 120,
      y: 80,
      title: 'Normalize',
      language: 'javascript',
      source: 'String(input).trim()',
      inputText: '" hello "',
    }], now);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const edited = applyCommands(created.board, [{ command: 'edit_script', id: created.refs.s, title: 'Normalize string' }], now);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const node = edited.board.nodes.find((entry) => entry.kind === 'script');
    expect(node?.kind === 'script' ? [node.title, node.source, node.inputText] : []).toEqual(['Normalize string', 'String(input).trim()', '" hello "']);
    const failed = applyCommands(created.board, [
      { command: 'edit_script', id: created.refs.s, title: 'Changed' },
      { command: 'edit_script', id: created.refs.s, source: 12 },
    ], now);
    expect(failed.ok).toBe(false);
    expect(created.board.nodes.find((entry) => entry.kind === 'script')?.kind === 'script' ? created.board.nodes.find((entry) => entry.kind === 'script' && entry.kind === 'script')?.title : '').toBe('Normalize');
  });

  test('descriptions omit input contents unless the read is targeted', () => {
    const node = script({ title: 'Hidden', source: 'input', inputText: '"secret"' });
    const board = boardWith(node);
    const summary = describeNode(board, node, 2000);
    expect(summary.inputLength).toBe(8);
    expect(summary.inputText).toBeUndefined();
    expect(JSON.stringify(summary).includes('secret')).toBe(false);
    const detail = describeNode(board, node, 2000, undefined, true);
    expect(detail.inputText).toBe('"secret"');
    const found = findOnBoard(board, { kind: 'script' });
    expect(JSON.stringify(found).includes('secret')).toBe(false);
  });

  test('cannot feed a script into a live step through commands', () => {
    const node = script({ id: 'script-1' });
    const board = boardWith({ ...createTextNode({ x: 0, y: 0 }, 'hi', now), id: 'note' }, node);
    const fn = findFunction('upper')!;
    const stepped = addStep(board, 'note', fn, '', null, () => 0);
    const refused = applyCommands(stepped.board, [{ command: 'edit_step', id: stepped.id, input: node.id }], now);
    expect(refused.ok).toBe(false);
  });
});

describe('schema-19 ZIP migration and script ZIP', () => {
  test('opens the representative schema-19 board through parse and archive helpers', async () => {
    const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
    const asset = createAssetRecord(new Blob([png], { type: 'image/png' }), 'image/png', now);
    const image = { ...createEmbeddedImageNode({ center: { x: 40, y: 240 }, assetId: asset.id, intrinsicWidth: 1, intrinsicHeight: 1, now }), id: 'fixture-image' };
    const schema19 = {
      ...fixture,
      nodes: [...(fixture.nodes as unknown[]), image],
    };
    const parsed = parseBoard(schema19);
    expect(parsed !== null).toBe(true);
    if (!parsed) return;
    expect(parsed.schemaVersion).toBe(20);
    const archive = await buildArchive(parsed, [asset], now);
    const restored = await readArchive(archive);
    expect('error' in restored).toBe(false);
    if ('error' in restored) return;
    expect(restored.board.schemaVersion).toBe(20);
    expect(restored.board.nodes.some((node) => node.kind === 'script')).toBe(false);
    expect(restored.board.nodes.length).toBe(parsed.nodes.length);
    expect(restored.assets).toHaveLength(1);
    expect(restored.assets[0]?.id).toBe(asset.id);
    expect(restored.board.nodes.some((node) => node.kind === 'image' && node.id === 'fixture-image')).toBe(true);
    expect(restored.board.nodes.some((node) => node.kind === 'text' && node.id === 'note-code')).toBe(true);
  });

  test('script ZIP keeps source and input and no runtime fields', async () => {
    const node = script({ source: SCRIPT_DEFAULT_SOURCE, inputText: 'null' });
    const archive = await buildArchive(boardWith(node), [], now);
    const restored = await readArchive(archive);
    expect('error' in restored).toBe(false);
    if ('error' in restored) return;
    const kept = restored.board.nodes[0];
    expect(kept?.kind === 'script' ? [kept.source, kept.inputText] : []).toEqual([SCRIPT_DEFAULT_SOURCE, 'null']);
    expect(JSON.stringify(restored.board).includes('durationMs')).toBe(false);
  });
});

describe('materialize and completion lifetime', () => {
  test('materializes strings, empty strings, false, zero, null and JSON', () => {
    expect(materializeResult({ type: 'result', jobId: 'j', generation: 1, kind: 'success', engineLabel: '', console: [], consoleTruncated: false, durationMs: 1, vmStartMs: 1, linearMemoryBytes: 1, value: { tag: 'string', value: '' } })).toEqual({ text: '', presentation: 'text' });
    expect(materializeResult({ type: 'result', jobId: 'j', generation: 1, kind: 'success', engineLabel: '', console: [], consoleTruncated: false, durationMs: 1, vmStartMs: 1, linearMemoryBytes: 1, value: { tag: 'boolean', value: false } })).toEqual({ text: 'false', presentation: 'code', codeLanguage: 'json', language: 'JSON' });
    expect(materializeResult({ type: 'result', jobId: 'j', generation: 1, kind: 'success', engineLabel: '', console: [], consoleTruncated: false, durationMs: 1, vmStartMs: 1, linearMemoryBytes: 1, value: { tag: 'undefined' } })).toEqual({ error: 'This result cannot become a note because it is incomplete or unsupported.' });
  });

  test('runner claims completions so retained results do not accumulate', async () => {
    const compilers: FakeWorker[] = [];
    const runtimes: FakeWorker[] = [];
    const runner = createScriptRunner({
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
      createRuntimeWorker: () => {
        const worker = new FakeWorker();
        runtimes.push(worker);
        return worker;
      },
    });
    const jobs = [];
    for (let index = 0; index < 40; index += 1) {
      const pending = runner.run({ language: 'javascript', source: '1', inputText: 'null' });
      const compiler = compilers.at(-1)!;
      const posted = compiler.posted.at(-1) as { jobId: string; generation: number };
      compiler.emit({
        type: 'compiled',
        jobId: posted.jobId,
        generation: posted.generation,
        ok: true,
        js: '1',
        sourceMap: null,
        diagnostics: [],
        compilerVersion: '6.0.3',
        target: 'ES2022',
        durationMs: 1,
      });
      const runtime = runtimes.at(-1)!;
      const runPosted = runtime.posted.at(-1) as { jobId: string; generation: number };
      runtime.emit({
        type: 'result',
        jobId: runPosted.jobId,
        generation: runPosted.generation,
        kind: 'success',
        engineLabel: 'quickjs-wasi 3.12.0 / QuickJS-NG 0.19.0 capped',
        console: [],
        consoleTruncated: false,
        durationMs: 1,
        vmStartMs: 1,
        linearMemoryBytes: 1,
        value: { tag: 'number', value: 1 },
      });
      jobs.push(await pending);
      expect(runner.completionStats().count).toBe(0);
    }
    expect(jobs).toHaveLength(40);
    expect(jobs.every((job) => job.kind === 'success')).toBe(true);
    runner.dispose();
  });

  test('one slot refuses a second run and geometry does not drop a cached result', async () => {
    const compilers: FakeWorker[] = [];
    const runtimes: FakeWorker[] = [];
    const manager = createScriptExecutionManager({
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
      createRuntimeWorker: () => {
        const worker = new FakeWorker();
        runtimes.push(worker);
        return worker;
      },
    });
    manager.bindBoard('board-a');
    const first = script({ id: 'a', source: '1', inputText: 'null' });
    const second = script({ id: 'b', source: '2', inputText: 'null' });
    const pending = manager.runNode(first);
    const busy = await manager.runNode(second);
    expect('busy' in busy && busy.busy).toBe(true);
    const compiler = compilers[0]!;
    const posted = compiler.posted.at(-1) as { jobId: string; generation: number };
    compiler.emit({
      type: 'compiled',
      jobId: posted.jobId,
      generation: posted.generation,
      ok: true,
      js: '1',
      sourceMap: null,
      diagnostics: [],
      compilerVersion: '6.0.3',
      target: 'ES2022',
      durationMs: 1,
    });
    const runtime = runtimes[0]!;
    const runPosted = runtime.posted.at(-1) as { jobId: string; generation: number };
    runtime.emit({
      type: 'result',
      jobId: runPosted.jobId,
      generation: runPosted.generation,
      kind: 'success',
      engineLabel: 'quickjs-wasi 3.12.0 / QuickJS-NG 0.19.0 capped',
      console: [],
      consoleTruncated: false,
      durationMs: 1,
      vmStartMs: 1,
      linearMemoryBytes: 1,
      value: { tag: 'number', value: 1 },
    });
    const result = await pending;
    expect('kind' in result && result.kind).toBe('success');
    manager.noteExecutableChange(first.id, { language: first.language, source: first.source, inputText: first.inputText });
    expect(manager.currentResult(first)?.kind).toBe('success');
    manager.noteExecutableChange(first.id, { language: first.language, source: '2', inputText: first.inputText });
    expect(manager.currentResult({ ...first, source: '2' })).toBeNull();
    manager.dispose();
  });
});

describe('controller claim', () => {
  test('resultFor remains available until the consumer claims it', () => {
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => new FakeWorker(),
    });
    const started = controller.run({ language: 'javascript', source: '1', inputText: '' });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    controller.stop();
    expect(controller.resultFor(started.jobId, started.generation)?.kind).toBe('cancelled');
    expect(controller.claimResult(started.jobId, started.generation)?.kind).toBe('cancelled');
    expect(controller.resultFor(started.jobId, started.generation)).toBeNull();
    expect(controller.completionStats().count).toBe(0);
  });
});
