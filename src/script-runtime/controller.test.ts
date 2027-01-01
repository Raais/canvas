import { describe, expect, test } from 'bun:test';
import { RuntimeController, type WorkerLike } from './controller';

class FakeWorker implements WorkerLike {
  listeners = new Map<string, Array<(event: never) => void>>();
  terminated = false;
  posted: unknown[] = [];
  postThrows = false;
  postMessage(message: unknown): void {
    if (this.postThrows) throw new Error('post failed');
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: (event: never) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  emit(data: unknown): void {
    for (const listener of this.listeners.get('message') ?? []) listener({ data } as never);
  }
  emitError(message: string): void {
    for (const listener of this.listeners.get('error') ?? []) listener({ message } as never);
  }
}

function compiled(jobId: string, generation: number, js = '1') {
  return {
    type: 'compiled',
    jobId,
    generation,
    ok: true,
    js,
    sourceMap: null,
    diagnostics: [],
    compilerVersion: '6.0.3',
    target: 'ES2022',
    durationMs: 1,
  };
}

function success(jobId: string, generation: number, value = 1) {
  return {
    type: 'result',
    jobId,
    generation,
    kind: 'success',
    engineLabel: 'quickjs-wasi',
    value: { tag: 'number', value },
    console: [],
    consoleTruncated: false,
    durationMs: 1,
    vmStartMs: 1,
    linearMemoryBytes: 1,
  };
}

describe('R1 controller races', () => {
  test('ignores a late result from a stopped job', () => {
    const compilers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
    });
    const first = controller.run({ language: 'javascript', source: '1', inputText: '' });
    expect(first.ok).toBe(true);
    const stale = compilers[0]!;
    controller.stop();
    expect(stale.terminated).toBe(true);
    stale.emit(compiled(first.ok ? first.jobId : 'x', first.ok ? first.generation : 1));
    expect(controller.state.status).toBe('cancelled');
  });

  test('keeps only the newest generation after rapid replacement', () => {
    const compilers: FakeWorker[] = [];
    const runtimes: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => {
        const worker = new FakeWorker();
        runtimes.push(worker);
        return worker;
      },
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
    });
    controller.run({ language: 'javascript', source: '1', inputText: '' });
    const second = controller.run({ language: 'javascript', source: '2', inputText: '' });
    expect(second.ok).toBe(true);
    compilers.at(-1)!.emit(compiled(second.ok ? second.jobId : 'x', second.ok ? second.generation : 2, '2'));
    runtimes.at(-1)!.emit(success(second.ok ? second.jobId : 'x', second.ok ? second.generation : 2, 2));
    expect(controller.state.status).toBe('succeeded');
    if (controller.state.result?.kind === 'success') expect(controller.state.result.value.value).toBe(2);
  });

  test('mismatched current-worker reply fails the job instead of hanging', () => {
    const compilers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
    });
    controller.run({ language: 'javascript', source: '1', inputText: '' });
    compilers[0]!.emit(compiled('other-job', 99));
    expect(controller.state.status).toBe('failed');
    expect(controller.state.result?.kind).toBe('invalid-request');
  });

  test('stop while compiling cancels the job', () => {
    const compilers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
    });
    controller.run({ language: 'typescript', source: 'const n: number = 1; n', inputText: '' });
    expect(controller.state.status).toBe('compiling');
    controller.stop();
    expect(controller.state.status).toBe('cancelled');
    expect(compilers[0]!.terminated).toBe(true);
  });

  test('does not start a compiler worker if Stop runs during the compiling publish', () => {
    const compilers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
    });
    controller.subscribe((state) => {
      if (state.status === 'compiling') controller.stop();
    });
    controller.run({ language: 'javascript', source: '1', inputText: '' });
    expect(controller.state.status).toBe('cancelled');
    expect(compilers).toHaveLength(0);
  });
});

