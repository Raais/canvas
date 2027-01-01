import { describe, expect, test } from 'bun:test';
import { RuntimeController, type WorkerLike } from '../src/controller';

class FakeWorker implements WorkerLike {
  listeners = new Map<string, Array<(event: never) => void>>();
  terminated = false;
  posted: unknown[] = [];
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  addEventListener(type: 'message' | 'error', listener: (event: never) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  emit(data: unknown): void {
    for (const listener of this.listeners.get('message') ?? []) {
      listener({ data } as never);
    }
  }
}

describe('R0 controller races', () => {
  test('ignores a late result from a stopped job', async () => {
    const workers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
      createCompilerWorker: () => new FakeWorker(),
    });
    const first = controller.run({
      engine: 'quickjs-wasi',
      language: 'javascript',
      source: '1',
      inputText: '',
    });
    expect(first.ok).toBe(true);
    const stale = workers[0]!;
    controller.stop();
    expect(stale.terminated).toBe(true);
    stale.emit({
      type: 'result',
      jobId: first.ok ? first.jobId : 'x',
      generation: first.ok ? first.generation : 1,
      kind: 'success',
      engine: 'quickjs-wasi',
      engineLabel: 'quickjs-wasi',
      value: { tag: 'number', value: 1 },
      console: [],
      consoleTruncated: false,
      durationMs: 1,
      vmStartMs: 1,
      linearMemoryBytes: 1,
    });
    expect(controller.state.status).toBe('cancelled');
    expect(controller.state.result?.kind).toBe('cancelled');
  });

  test('keeps only the newest generation after rapid replacement', () => {
    const workers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
      createCompilerWorker: () => new FakeWorker(),
    });
    controller.run({ engine: 'quickjs-wasi', language: 'javascript', source: '1', inputText: '' });
    const second = controller.run({ engine: 'quickjs-wasi', language: 'javascript', source: '2', inputText: '' });
    expect(second.ok).toBe(true);
    const current = workers.at(-1)!;
    current.emit({
      type: 'result',
      jobId: second.ok ? second.jobId : 'x',
      generation: second.ok ? second.generation : 2,
      kind: 'success',
      engine: 'quickjs-wasi',
      engineLabel: 'quickjs-wasi',
      value: { tag: 'number', value: 2 },
      console: [],
      consoleTruncated: false,
      durationMs: 1,
      vmStartMs: 1,
      linearMemoryBytes: 1,
    });
    expect(controller.state.status).toBe('succeeded');
    expect(controller.state.result?.kind).toBe('success');
    if (controller.state.result?.kind === 'success') {
      expect(controller.state.result.value.value).toBe(2);
    }
  });
});
