import { describe, expect, test } from 'bun:test';
import type { WorkerLike } from './controller';
import { createScriptRunner } from './runner';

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
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: (event: never) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  emit(data: unknown): void {
    for (const listener of this.listeners.get('message') ?? []) listener({ data } as never);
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

describe('script runner settlement', () => {
  test('resolves when compiler worker creation throws synchronously', async () => {
    const runner = createScriptRunner({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        throw new Error('create failed');
      },
    });
    const result = await Promise.race([
      runner.run({ language: 'javascript', source: '1', inputText: '' }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('run promise did not settle')), 250)),
    ]);
    expect(result.kind).toBe('unavailable-engine');
    expect(runner.state.status).toBe('failed');
  });

  test('resolves cancelled when a subscriber stops during compiling', async () => {
    const compilers: FakeWorker[] = [];
    const runner = createScriptRunner({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
    });
    runner.subscribe((state) => {
      if (state.status === 'compiling') runner.stop();
    });
    const result = await runner.run({ language: 'javascript', source: '1', inputText: '' });
    expect(result.kind).toBe('cancelled');
    expect(compilers).toHaveLength(0);
  });

  test('resolves a normal successful run exactly once', async () => {
    const compilers: FakeWorker[] = [];
    const runtimes: FakeWorker[] = [];
    const runner = createScriptRunner({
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
    const pending = runner.run({ language: 'javascript', source: '1', inputText: '' });
    const started = compilers[0]!.posted[0] as { jobId: string; generation: number };
    compilers[0]!.emit(compiled(started.jobId, started.generation));
    runtimes[0]!.emit(success(started.jobId, started.generation, 3));
    const result = await pending;
    expect(result.kind).toBe('success');
    if (result.kind === 'success') expect(result.value.value).toBe(3);
  });

  test('resolves invalid requests without hanging', async () => {
    const runner = createScriptRunner({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => new FakeWorker(),
    });
    const result = await runner.run({ language: 'javascript', source: '1', inputText: '{' });
    expect(result.kind).toBe('invalid-request');
    expect(result.jobId).toBe('invalid');
  });

  test('resolves cancelled when Stop runs during a successful compile publish', async () => {
    const compilers: FakeWorker[] = [];
    const runtimes: FakeWorker[] = [];
    const runner = createScriptRunner({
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
    runner.subscribe((state) => {
      if (state.compiled?.ok) runner.stop();
    });
    const pending = runner.run({ language: 'javascript', source: '1', inputText: '' });
    const started = compilers[0]!.posted[0] as { jobId: string; generation: number };
    compilers[0]!.emit(compiled(started.jobId, started.generation));
    const result = await Promise.race([
      pending,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('run promise did not settle')), 250)),
    ]);
    expect(result.kind).toBe('cancelled');
    expect(runner.state.status).toBe('cancelled');
    expect(runtimes).toHaveLength(0);
  });

  test('settles the first run when a subscriber starts another run during compiling', async () => {
    const compilers: FakeWorker[] = [];
    const runner = createScriptRunner({
      createRuntimeWorker: () => new FakeWorker(),
      createCompilerWorker: () => {
        const worker = new FakeWorker();
        compilers.push(worker);
        return worker;
      },
    });
    let nested = false;
    runner.subscribe((state) => {
      if (state.status === 'compiling' && !nested) {
        nested = true;
        void runner.run({ language: 'javascript', source: '2', inputText: '' });
      }
    });
    const first = runner.run({ language: 'javascript', source: '1', inputText: '' });
    const result = await Promise.race([
      first,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('first run promise did not settle')), 250)),
    ]);
    expect(result.kind).toBe('cancelled');
    expect(runner.state.generation).toBe(2);
    expect(compilers.length).toBeGreaterThan(0);
  });
});
