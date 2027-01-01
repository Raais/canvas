import { LIMITS, type EngineId } from './limits';
import {
  validateRunResult,
  type CompileResult,
  type Language,
  type RunRequest,
  type RunResult,
} from './protocol';
import { mapGeneratedPosition } from './source-map';

export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
}

export interface ControllerOptions {
  createRuntimeWorker: () => WorkerLike;
  createCompilerWorker: () => WorkerLike;
  createBlockingWorker?: () => WorkerLike;
  now?: () => number;
}

export interface HarnessState {
  status: 'idle' | 'queued' | 'compiling' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  generation: number;
  jobId: string | null;
  result: RunResult | null;
  diagnostics: CompileResult | null;
  queueLength: number;
  lastStopLatencyMs: number | null;
}

interface QueueItem {
  jobId: string;
  generation: number;
  engine: EngineId;
  language: Language;
  source: string;
  inputText: string;
  timeoutMs: number;
}

export class RuntimeController {
  private readonly options: ControllerOptions;
  private runtimeWorker: WorkerLike | null = null;
  private compilerWorker: WorkerLike | null = null;
  private generation = 0;
  private active: QueueItem | null = null;
  private queue: QueueItem[] = [];
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private stopStartedAt: number | null = null;
  private listeners = new Set<(state: HarnessState) => void>();
  state: HarnessState = {
    status: 'idle',
    generation: 0,
    jobId: null,
    result: null,
    diagnostics: null,
    queueLength: 0,
    lastStopLatencyMs: null,
  };

  constructor(options: ControllerOptions) {
    this.options = options;
  }

  subscribe(listener: (state: HarnessState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  run(input: {
    engine: EngineId;
    language: Language;
    source: string;
    inputText: string;
    timeoutMs?: number;
  }): { ok: true; jobId: string; generation: number } | { ok: false; message: string } {
    if (this.queue.length >= LIMITS.queueSize) return { ok: false, message: 'queue is full' };
    this.generation += 1;
    const job: QueueItem = {
      jobId: `job-${this.generation}-${Math.random().toString(16).slice(2, 8)}`,
      generation: this.generation,
      engine: input.engine,
      language: input.language,
      source: input.source,
      inputText: input.inputText,
      timeoutMs: input.timeoutMs ?? LIMITS.executionMs,
    };
    if (this.active) {
      this.invalidateActive('cancelled', 'superseded by a newer run');
      this.queue = [job];
    } else {
      this.queue.push(job);
    }
    this.pump();
    return { ok: true, jobId: job.jobId, generation: job.generation };
  }

  stop(): void {
    this.stopStartedAt = this.now();
    this.queue = [];
    if (this.active) this.invalidateActive('cancelled', 'stopped by user');
    this.publish({ status: 'cancelled', queueLength: 0 });
  }

  dispose(): void {
    this.stop();
    this.terminateWorkers();
  }

  /** Trusted watchdog fixture. Not used for guest execution. */
  runBlockingFixture(timeoutMs: number): Promise<{ terminated: boolean; latencyMs: number }> {
    if (!this.options.createBlockingWorker) {
      return Promise.resolve({ terminated: false, latencyMs: 0 });
    }
    const worker = this.options.createBlockingWorker();
    const started = this.now();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        worker.terminate();
        resolve({ terminated: true, latencyMs: this.now() - started });
      }, timeoutMs);
      worker.addEventListener('message', () => {
        clearTimeout(timer);
        worker.terminate();
        resolve({ terminated: false, latencyMs: this.now() - started });
      });
      worker.postMessage({ block: true });
    });
  }

  private pump(): void {
    if (this.active || this.queue.length === 0) {
      this.publish({ queueLength: this.queue.length });
      return;
    }
    const job = this.queue.shift()!;
    this.active = job;
    this.publish({
      status: job.language === 'typescript' ? 'compiling' : 'running',
      generation: job.generation,
      jobId: job.jobId,
      result: null,
      diagnostics: null,
      queueLength: this.queue.length,
    });
    if (job.language === 'typescript') this.compileThenRun(job);
    else this.execute(job, job.source, null);
  }

  private compileThenRun(job: QueueItem): void {
    this.terminateCompiler();
    const worker = this.options.createCompilerWorker();
    this.compilerWorker = worker;
    const started = this.now();
    this.armWatchdog(LIMITS.compileMs, () => {
      if (!this.isCurrent(job)) return;
      this.terminateCompiler();
      this.finishFailure(job, 'timeout', 'compilation exceeded the compile deadline');
    });
    worker.addEventListener('message', (event) => {
      if (!this.isCurrent(job)) return;
      const payload = event.data as CompileResult;
      this.clearWatchdog();
      this.terminateCompiler();
      this.publish({ diagnostics: payload });
      if (!payload || payload.type !== 'compiled' || payload.jobId !== job.jobId || payload.generation !== job.generation) {
        this.finishFailure(job, 'invalid-request', 'compiler returned a mismatched result');
        return;
      }
      if (!payload.ok) {
        this.finishFailure(job, payload.kind === 'syntax-error' ? 'syntax-error' : 'compile-error', payload.message);
        return;
      }
      this.publish({ status: 'running' });
      this.execute(job, payload.js, payload.sourceMap);
    });
    worker.addEventListener('error', (event) => {
      if (!this.isCurrent(job)) return;
      this.clearWatchdog();
      this.terminateCompiler();
      this.finishFailure(job, 'internal-trap', event.message || 'compiler worker failed');
    });
    worker.postMessage({ type: 'compile', jobId: job.jobId, generation: job.generation, source: job.source });
    void started;
  }

  private execute(job: QueueItem, source: string, sourceMap: string | null): void {
    this.terminateRuntime();
    const worker = this.options.createRuntimeWorker();
    this.runtimeWorker = worker;
    this.armWatchdog(job.timeoutMs + LIMITS.watchdogGraceMs, () => {
      if (!this.isCurrent(job)) return;
      this.terminateRuntime();
      this.finishFailure(job, 'timeout', 'execution exceeded the watchdog deadline');
    });
    worker.addEventListener('message', (event) => {
      if (!this.isCurrent(job)) return;
      this.clearWatchdog();
      this.terminateRuntime();
      if (!validateRunResult(event.data)) {
        this.finishFailure(job, 'invalid-request', 'runtime returned a malformed result');
        return;
      }
      const result = event.data;
      if (result.jobId !== job.jobId || result.generation !== job.generation) return;
      if (result.kind !== 'success' && result.line) {
        const mapped = mapGeneratedPosition(sourceMap, result.line, result.column ?? 0);
        if (mapped) {
          result.line = mapped.line;
          result.column = mapped.column;
          result.message = `${result.message} (original TS line ${mapped.line})`;
        } else if (sourceMap) {
          result.message = `${result.message} (generated JS line ${result.line})`;
        }
      }
      this.active = null;
      this.publish({
        status: result.kind === 'success' ? 'succeeded' : result.kind === 'cancelled' ? 'cancelled' : 'failed',
        result,
      });
      this.pump();
    });
    worker.addEventListener('error', (event) => {
      if (!this.isCurrent(job)) return;
      this.clearWatchdog();
      this.terminateRuntime();
      this.finishFailure(job, 'internal-trap', event.message || 'runtime worker failed');
    });
    const request: RunRequest = {
      type: 'run',
      jobId: job.jobId,
      generation: job.generation,
      engine: job.engine,
      language: 'javascript',
      source,
      inputText: job.inputText,
      timeoutMs: job.timeoutMs,
    };
    worker.postMessage(request);
  }

  private invalidateActive(kind: 'cancelled' | 'timeout', message: string): void {
    const job = this.active;
    this.clearWatchdog();
    this.terminateWorkers();
    this.active = null;
    if (!job) return;
    const latency = this.stopStartedAt === null ? null : this.now() - this.stopStartedAt;
    this.stopStartedAt = null;
    this.publish({
      status: kind === 'cancelled' ? 'cancelled' : 'failed',
      lastStopLatencyMs: latency,
      result: {
        type: 'result',
        jobId: job.jobId,
        generation: job.generation,
        kind,
        engine: job.engine,
        engineLabel: job.engine,
        message,
        line: null,
        column: null,
        console: [],
        consoleTruncated: false,
        durationMs: 0,
      },
    });
  }

  private finishFailure(job: QueueItem, kind: Exclude<RunResult['kind'], 'success'>, message: string): void {
    this.active = null;
    this.publish({
      status: 'failed',
      result: {
        type: 'result',
        jobId: job.jobId,
        generation: job.generation,
        kind,
        engine: job.engine,
        engineLabel: job.engine,
        message,
        line: null,
        column: null,
        console: [],
        consoleTruncated: false,
        durationMs: 0,
      },
    });
    this.pump();
  }

  private isCurrent(job: QueueItem): boolean {
    return this.active?.jobId === job.jobId && this.active.generation === job.generation;
  }

  private armWatchdog(ms: number, fire: () => void): void {
    this.clearWatchdog();
    this.watchdog = setTimeout(fire, ms);
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }

  private terminateRuntime(): void {
    this.runtimeWorker?.terminate();
    this.runtimeWorker = null;
  }

  private terminateCompiler(): void {
    this.compilerWorker?.terminate();
    this.compilerWorker = null;
  }

  private terminateWorkers(): void {
    this.terminateRuntime();
    this.terminateCompiler();
  }

  private now(): number {
    return this.options.now ? this.options.now() : performance.now();
  }

  private publish(patch: Partial<HarnessState>): void {
    this.state = { ...this.state, ...patch, queueLength: this.queue.length };
    for (const listener of this.listeners) listener(this.state);
  }
}
