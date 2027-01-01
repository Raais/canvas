import { describe, expect, test } from 'bun:test';
import { RuntimeController, type WorkerLike } from '../src/controller';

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
    for (const listener of this.listeners.get('message') ?? []) {
      listener({ data } as never);
    }
  }
  emitError(message: string): void {
    for (const listener of this.listeners.get('error') ?? []) {
      listener({ message } as never);
    }
  }
}

function success(jobId: string, generation: number, value = 1) {
  return {
    type: 'result',
    jobId,
    generation,
    kind: 'success',
    engine: 'quickjs-wasi',
    engineLabel: 'quickjs-wasi',
    value: { tag: 'number', value },
    console: [],
    consoleTruncated: false,
    durationMs: 1,
    vmStartMs: 1,
    linearMemoryBytes: 1,
  };
}

describe('R0.1 controller races', () => {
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
    stale.emit(success(first.ok ? first.jobId : 'x', first.ok ? first.generation : 1));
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
    current.emit(success(second.ok ? second.jobId : 'x', second.ok ? second.generation : 2, 2));
    expect(controller.state.status).toBe('succeeded');
    if (controller.state.result?.kind === 'success') {
      expect(controller.state.result.value.value).toBe(2);
    }
  });

  test('mismatched current-worker reply fails the job instead of hanging', () => {
    const workers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
      createCompilerWorker: () => new FakeWorker(),
    });
    const started = controller.run({ engine: 'quickjs-wasi', language: 'javascript', source: '1', inputText: '' });
    expect(started.ok).toBe(true);
    workers[0]!.emit(success('other-job', 99, 1));
    expect(controller.state.status).toBe('failed');
    expect(controller.state.result?.kind).toBe('invalid-request');
    expect(workers[0]!.terminated).toBe(true);
  });

  test('malformed current-worker reply is a terminal failure', () => {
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
    workers[0]!.emit({ type: 'result', kind: 'success' });
    expect(controller.state.status).toBe('failed');
    expect(controller.state.result?.kind).toBe('invalid-request');
  });

  test('stale error after replacement does not touch the newer job', () => {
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
    const first = workers[0]!;
    const second = controller.run({ engine: 'quickjs-wasi', language: 'javascript', source: '2', inputText: '' });
    first.emitError('late');
    expect(controller.state.status).toBe('running');
    workers.at(-1)!.emit(success(second.ok ? second.jobId : 'x', second.ok ? second.generation : 2, 2));
    expect(controller.state.status).toBe('succeeded');
  });

  test('malformed TypeScript success does not publish diagnostics or hang', () => {
    const compilers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
    });
    controller.run({ engine: 'quickjs-wasi', language: 'typescript', source: 'const n: number = 1; n', inputText: '' });
    compilers[0]!.emit({ type: 'compiled', ok: true, js: 12 });
    expect(controller.state.status).toBe('failed');
    expect(controller.state.diagnostics).toBeNull();
  });

  test('worker creation and post failures are terminal', () => {
    const createFail = new RuntimeController({
      createRuntimeWorker: () => {
        throw new Error('no worker');
      },
      createCompilerWorker: () => new FakeWorker(),
    });
    createFail.run({ engine: 'quickjs-wasi', language: 'javascript', source: '1', inputText: '' });
    expect(createFail.state.status).toBe('failed');

    const workers: FakeWorker[] = [];
    const postFail = new RuntimeController({
      createRuntimeWorker: () => {
        const worker = new FakeWorker();
        worker.postThrows = true;
        workers.push(worker);
        return worker;
      },
      createCompilerWorker: () => new FakeWorker(),
    });
    postFail.run({ engine: 'quickjs-wasi', language: 'javascript', source: '1', inputText: '' });
    expect(postFail.state.status).toBe('failed');
    expect(workers[0]!.terminated).toBe(true);
  });

  test('messageerror from the current worker is a terminal failure', () => {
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
    for (const listener of workers[0]!.listeners.get('messageerror') ?? []) {
      listener({} as never);
    }
    expect(controller.state.status).toBe('failed');
    expect(controller.state.result?.kind).toBe('invalid-request');
    expect(workers[0]!.terminated).toBe(true);
  });

  test('compiler worker creation failure is terminal', () => {
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        throw new Error('no compiler');
      },
    });
    controller.run({ engine: 'quickjs-wasi', language: 'typescript', source: 'const n: number = 1; n', inputText: '' });
    expect(controller.state.status).toBe('failed');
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
    controller.run({ engine: 'quickjs-wasi', language: 'typescript', source: 'const n: number = 1; n', inputText: '' });
    expect(controller.state.status).toBe('compiling');
    controller.stop();
    expect(controller.state.status).toBe('cancelled');
    expect(compilers[0]!.terminated).toBe(true);
  });
});
