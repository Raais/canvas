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

  test('does not return to running if Stop happens while a successful compile is published', () => {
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
    controller.subscribe((state) => {
      if (state.compiled?.ok) controller.stop();
    });
    const started = controller.run({ language: 'javascript', source: '1', inputText: '' });
    expect(started.ok).toBe(true);
    compilers[0]!.emit(compiled(started.ok ? started.jobId : 'x', started.ok ? started.generation : 1));
    expect(controller.state.status).toBe('cancelled');
    expect(runtimes).toHaveLength(0);
    expect(controller.resultFor(started.ok ? started.jobId : 'x', started.ok ? started.generation : 1)?.kind).toBe('cancelled');
  });

  test('records the first job completion when a subscriber starts another run during compiling', () => {
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => new FakeWorker(),
    });
    let nested = false;
    controller.subscribe((state) => {
      if (state.status === 'compiling' && !nested) {
        nested = true;
        controller.run({ language: 'javascript', source: '2', inputText: '' });
      }
    });
    const first = controller.run({ language: 'javascript', source: '1', inputText: '' });
    expect(first.ok).toBe(true);
    expect(controller.resultFor(first.ok ? first.jobId : 'x', first.ok ? first.generation : 1)?.kind).toBe('cancelled');
    expect(controller.state.generation).toBe(2);
  });

  test('does not republish an obsolete result after the editor is invalidated', () => {
    const compilers: FakeWorker[] = [];
    const runtimes: FakeWorker[] = [];
    const diagnosers: FakeWorker[] = [];
    let compiles = 0;
    const controller = new RuntimeController({
      createRuntimeWorker: () => {
        const worker = new FakeWorker();
        runtimes.push(worker);
        return worker;
      },
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compiles += 1;
        if (compiles === 1) compilers.push(worker);
        else diagnosers.push(worker);
        return worker;
      },
    });
    const started = controller.run({ language: 'typescript', source: '1', inputText: '' });
    expect(started.ok).toBe(true);
    compilers[0]!.emit(compiled(started.ok ? started.jobId : 'x', started.ok ? started.generation : 1));
    runtimes[0]!.emit(success(started.ok ? started.jobId : 'x', started.ok ? started.generation : 1, 1));
    expect(controller.state.status).toBe('succeeded');
    expect(controller.state.result?.kind).toBe('success');
    controller.invalidateEditor();
    expect(controller.state.result).toBeNull();
    expect(controller.state.status).toBe('idle');
    controller.diagnose('2', 'typescript');
    const posted = diagnosers[0]!.posted[0] as { jobId: string; generation: number };
    diagnosers[0]!.emit(compiled(posted.jobId, posted.generation, '2'));
    expect(controller.state.diagnostics?.ok).toBe(true);
    expect(controller.state.result).toBeNull();
    expect(controller.state.status).toBe('idle');
  });

  test('ignores a late diagnostic from a previous source revision', () => {
    const diagnosers: FakeWorker[] = [];
    const controller = new RuntimeController({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        diagnosers.push(worker);
        return worker;
      },
    });
    controller.diagnose('1', 'typescript');
    const stale = diagnosers[0]!;
    const posted = stale.posted[0] as { jobId: string; generation: number };
    controller.invalidateEditor();
    stale.emit(compiled(posted.jobId, posted.generation, '1'));
    expect(controller.state.diagnostics).toBeNull();
    expect(controller.state.result).toBeNull();
  });
});

