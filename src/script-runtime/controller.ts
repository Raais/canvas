import { ENGINE_LABEL } from './engine-label';
import { LIMITS } from './limits';
import {
  parseInputText,
  validateCompileResult,
  validatePublicSource,
  validateRunResult,
  type CompileResult,
  type Language,
  type RunRequest,
  type RunResult,
} from './protocol';
import { mapGeneratedPosition } from './source-map';
import { clipToLimits, utf8Bytes } from './utf8';

export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: (event: MessageEvent<unknown> | ErrorEvent) => void): void;
}

export interface ControllerOptions {
  createRuntimeWorker: () => WorkerLike;
  createCompilerWorker: () => WorkerLike;
  now?: () => number;
}

export type ControllerStatus = 'idle' | 'compiling' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface ControllerState {
  status: ControllerStatus;
  generation: number;
  jobId: string | null;
  result: RunResult | null;
  compiled: CompileResult | null;
  diagnostics: CompileResult | null;
  lastStopLatencyMs: number | null;
}

interface ActiveJob {
  jobId: string;
  generation: number;
  language: Language;
  source: string;
  inputText: string;
  timeoutMs: number;
}

export class RuntimeController {
  private readonly options: ControllerOptions;
  private runtimeWorker: WorkerLike | null = null;
  private compilerWorker: WorkerLike | null = null;
  private diagnoseWorker: WorkerLike | null = null;
  private generation = 0;
  private diagnoseGeneration = 0;
  private editorRevision = 0;
  private resultRevision = 0;
  private diagnoseSource: string | null = null;
  private diagnoseLanguage: Language | null = null;
  private completions = new Map<string, RunResult>();
  private active: ActiveJob | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private stopStartedAt: number | null = null;
  private listeners = new Set<(state: ControllerState) => void>();
  private publishing = false;
  private pending: (() => void) | null = null;
  state: ControllerState = {
    status: 'idle',
    generation: 0,
    jobId: null,
    result: null,
    compiled: null,
    diagnostics: null,
    lastStopLatencyMs: null,
  };

  constructor(options: ControllerOptions) {
    this.options = options;
  }

  subscribe(listener: (state: ControllerState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  run(input: {
    language: Language;
    source: string;
    inputText: string;
  }): { ok: true; jobId: string; generation: number } | { ok: false; message: string } {
    const sourceCheck = validatePublicSource(input.source);
    if (!sourceCheck.ok) return sourceCheck;
    if (input.inputText.length > LIMITS.inputChars || utf8Bytes(input.inputText) > LIMITS.inputBytes) {
      return { ok: false, message: 'input exceeds limit' };
    }
    const parsed = parseInputText(input.inputText);
    if (!parsed.ok) return parsed;
    this.cancelDiagnose();
    if (this.active) this.invalidateActive('cancelled', 'superseded by a newer run');
    this.generation += 1;
    const job: ActiveJob = {
      jobId: `job-${this.generation}-${Math.random().toString(16).slice(2, 8)}`,
      generation: this.generation,
      language: input.language,
      source: input.source,
      inputText: input.inputText,
      timeoutMs: LIMITS.executionMs,
    };
    this.active = job;
    this.resultRevision = this.editorRevision;
    this.publish({
      status: 'compiling',
      generation: job.generation,
      jobId: job.jobId,
      result: null,
      compiled: null,
      diagnostics: null,
    });
    if (this.isCurrent(job)) this.compileThenRun(job);
    return { ok: true, jobId: job.jobId, generation: job.generation };
  }

  diagnose(source: string, language: Language): void {
    if (this.active) return;
    const sourceCheck = validatePublicSource(source);
    if (!sourceCheck.ok) {
      this.publish({
        diagnostics: {
          type: 'compiled',
          jobId: 'invalid',
          generation: 0,
          ok: false,
          kind: 'invalid-request',
          message: sourceCheck.message,
          diagnostics: [],
          compilerVersion: '',
          durationMs: 0,
        },
        result: this.liveResult(),
      });
      return;
    }
    this.cancelDiagnose();
    this.diagnoseGeneration += 1;
    const generation = this.diagnoseGeneration;
    const revision = this.editorRevision;
    const jobId = `diag-${generation}`;
    this.diagnoseSource = source;
    this.diagnoseLanguage = language;
    let worker: WorkerLike;
    try {
      worker = this.options.createCompilerWorker();
    } catch {
      return;
    }
    this.diagnoseWorker = worker;
    const timer = setTimeout(() => {
      if (this.diagnoseWorker !== worker) return;
      this.cancelDiagnose();
    }, LIMITS.compileMs);
    worker.addEventListener('message', (event) => {
      if (this.diagnoseWorker !== worker) return;
      clearTimeout(timer);
      const data = 'data' in event ? event.data : undefined;
      this.cancelDiagnose();
      if (this.active) return;
      if (revision !== this.editorRevision) return;
      if (this.diagnoseSource !== source || this.diagnoseLanguage !== language) return;
      if (!validateCompileResult(data) || data.jobId !== jobId || data.generation !== generation) return;
      this.publish({ diagnostics: data, result: this.liveResult() });
    });
    worker.addEventListener('error', () => {
      if (this.diagnoseWorker !== worker) return;
      clearTimeout(timer);
      this.cancelDiagnose();
    });
    worker.addEventListener('messageerror', () => {
      if (this.diagnoseWorker !== worker) return;
      clearTimeout(timer);
      this.cancelDiagnose();
    });
    try {
      worker.postMessage({ type: 'diagnose', jobId, generation, language, source });
    } catch {
      clearTimeout(timer);
      this.cancelDiagnose();
    }
  }

  stop(): void {
    this.stopStartedAt = this.now();
    this.cancelDiagnose();
    if (this.active) this.invalidateActive('cancelled', 'stopped by user');
  }

  invalidateEditor(): void {
    this.editorRevision += 1;
    this.cancelDiagnose();
    this.diagnoseGeneration += 1;
    this.diagnoseSource = null;
    this.diagnoseLanguage = null;
    if (this.active) this.invalidateActive('cancelled', 'source changed');
    if (this.active) return;
    this.resultRevision = this.editorRevision;
    this.publish({
      status: 'idle',
      result: null,
      compiled: null,
    });
  }

  resultFor(jobId: string, generation: number): RunResult | null {
    return this.completions.get(this.completionKey(jobId, generation)) ?? null;
  }

  claimResult(jobId: string, generation: number): RunResult | null {
    const key = this.completionKey(jobId, generation);
    const result = this.completions.get(key) ?? null;
    if (result) this.completions.delete(key);
    return result;
  }

  releaseResult(jobId: string, generation: number): void {
    this.completions.delete(this.completionKey(jobId, generation));
  }

  completionStats(): { count: number; bytes: number } {
    let bytes = 0;
    for (const result of this.completions.values()) bytes += completionBytes(result);
    return { count: this.completions.size, bytes };
  }

  dispose(): void {
    this.stop();
    this.terminateWorkers();
    this.listeners.clear();
    this.completions.clear();
  }

  private compileThenRun(job: ActiveJob): void {
    if (!this.isCurrent(job)) return;
    this.terminateCompiler();
    let worker: WorkerLike;
    try {
      worker = this.options.createCompilerWorker();
    } catch (error) {
      this.finishFailure(job, 'unavailable-engine', error instanceof Error ? error.message : 'compiler worker creation failed');
      return;
    }
    if (!this.isCurrent(job)) {
      worker.terminate();
      return;
    }
    this.compilerWorker = worker;
    this.armWatchdog(LIMITS.compileMs, () => {
      if (!this.isCurrent(job) || this.compilerWorker !== worker) return;
      this.terminateCompiler();
      this.finishFailure(job, 'timeout', 'compilation exceeded the compile deadline');
    });
    worker.addEventListener('message', (event) => {
      if (!this.isCurrent(job) || this.compilerWorker !== worker) return;
      const data = 'data' in event ? event.data : undefined;
      if (!validateCompileResult(data)) {
        this.clearWatchdog();
        this.terminateCompiler();
        this.finishFailure(job, 'invalid-request', 'compiler returned a malformed result');
        return;
      }
      if (data.jobId !== job.jobId || data.generation !== job.generation) {
        this.clearWatchdog();
        this.terminateCompiler();
        this.finishFailure(job, 'invalid-request', 'compiler returned a mismatched result');
        return;
      }
      this.clearWatchdog();
      this.terminateCompiler();
      this.publish({ compiled: data, diagnostics: data });
      if (!this.isCurrent(job)) return;
      if (!data.ok) {
        this.finishFailure(job, data.kind === 'syntax-error' ? 'syntax-error' : data.kind === 'timeout' ? 'timeout' : 'compile-error', data.message);
        return;
      }
      this.publish({ status: 'running' });
      if (!this.isCurrent(job)) return;
      this.execute(job, data.js, data.sourceMap);
    });
    worker.addEventListener('error', (event) => {
      if (!this.isCurrent(job) || this.compilerWorker !== worker) return;
      this.clearWatchdog();
      this.terminateCompiler();
      const message = 'message' in event ? event.message : 'compiler worker failed';
      this.finishFailure(job, 'unavailable-engine', message || 'compiler worker failed');
    });
    worker.addEventListener('messageerror', () => {
      if (!this.isCurrent(job) || this.compilerWorker !== worker) return;
      this.clearWatchdog();
      this.terminateCompiler();
      this.finishFailure(job, 'invalid-request', 'compiler worker messageerror');
    });
    if (!this.isCurrent(job) || this.compilerWorker !== worker) {
      worker.terminate();
      if (this.compilerWorker === worker) this.compilerWorker = null;
      return;
    }
    try {
      worker.postMessage({
        type: 'compile',
        jobId: job.jobId,
        generation: job.generation,
        language: job.language,
        source: job.source,
      });
    } catch (error) {
      this.clearWatchdog();
      this.terminateCompiler();
      this.finishFailure(job, 'internal-trap', error instanceof Error ? error.message : 'compiler postMessage failed');
    }
  }

  private execute(job: ActiveJob, source: string, sourceMap: string | null): void {
    if (!this.isCurrent(job)) return;
    this.terminateRuntime();
    let worker: WorkerLike;
    try {
      worker = this.options.createRuntimeWorker();
    } catch (error) {
      this.finishFailure(job, 'unavailable-engine', error instanceof Error ? error.message : 'runtime worker creation failed');
      return;
    }
    if (!this.isCurrent(job)) {
      worker.terminate();
      return;
    }
    this.runtimeWorker = worker;
    this.armWatchdog(job.timeoutMs + LIMITS.watchdogGraceMs, () => {
      if (!this.isCurrent(job) || this.runtimeWorker !== worker) return;
      this.terminateRuntime();
      this.finishFailure(job, 'timeout', 'execution exceeded the watchdog deadline');
    });
    worker.addEventListener('message', (event) => {
      if (!this.isCurrent(job) || this.runtimeWorker !== worker) return;
      const data = 'data' in event ? event.data : undefined;
      if (!validateRunResult(data)) {
        this.clearWatchdog();
        this.terminateRuntime();
        this.finishFailure(job, 'invalid-request', 'runtime returned a malformed result');
        return;
      }
      if (data.jobId !== job.jobId || data.generation !== job.generation) {
        this.clearWatchdog();
        this.terminateRuntime();
        this.finishFailure(job, 'invalid-request', 'runtime returned a mismatched result');
        return;
      }
      this.clearWatchdog();
      this.terminateRuntime();
      const result = mapFailureLocation(data, sourceMap, job.language);
      this.active = null;
      this.recordCompletion(result);
      this.resultRevision = this.editorRevision;
      this.publish({
        status: result.kind === 'success' ? 'succeeded' : result.kind === 'cancelled' ? 'cancelled' : 'failed',
        result,
      });
    });
    worker.addEventListener('error', (event) => {
      if (!this.isCurrent(job) || this.runtimeWorker !== worker) return;
      this.clearWatchdog();
      this.terminateRuntime();
      const message = 'message' in event ? event.message : 'runtime worker failed';
      this.finishFailure(job, 'internal-trap', message || 'runtime worker failed');
    });
    worker.addEventListener('messageerror', () => {
      if (!this.isCurrent(job) || this.runtimeWorker !== worker) return;
      this.clearWatchdog();
      this.terminateRuntime();
      this.finishFailure(job, 'invalid-request', 'runtime worker messageerror');
    });
    const request: RunRequest = {
      type: 'run',
      jobId: job.jobId,
      generation: job.generation,
      language: 'javascript',
      source,
      inputText: job.inputText,
      timeoutMs: LIMITS.executionMs,
    };
    if (!this.isCurrent(job) || this.runtimeWorker !== worker) {
      worker.terminate();
      if (this.runtimeWorker === worker) this.runtimeWorker = null;
      return;
    }
    try {
      worker.postMessage(request);
    } catch (error) {
      this.clearWatchdog();
      this.terminateRuntime();
      this.finishFailure(job, 'internal-trap', error instanceof Error ? error.message : 'runtime postMessage failed');
    }
  }

  private invalidateActive(kind: 'cancelled' | 'timeout', message: string): void {
    const job = this.active;
    this.clearWatchdog();
    this.terminateWorkers();
    this.active = null;
    if (!job) return;
    const latency = this.stopStartedAt === null ? null : this.now() - this.stopStartedAt;
    this.stopStartedAt = null;
    const result: RunResult = {
      type: 'result',
      jobId: job.jobId,
      generation: job.generation,
      kind,
      engineLabel: ENGINE_LABEL,
      message: clipToLimits(message, LIMITS.errorChars, LIMITS.errorBytes),
      line: null,
      column: null,
      locationKind: 'unavailable',
      console: [],
      consoleTruncated: false,
      durationMs: 0,
    };
    this.recordCompletion(result);
    this.resultRevision = this.editorRevision;
    this.publish({
      status: kind === 'cancelled' ? 'cancelled' : 'failed',
      lastStopLatencyMs: latency,
      result,
    });
  }

  private finishFailure(job: ActiveJob, kind: Exclude<RunResult['kind'], 'success'>, message: string): void {
    if (!this.isCurrent(job)) return;
    this.active = null;
    const result: RunResult = {
      type: 'result',
      jobId: job.jobId,
      generation: job.generation,
      kind,
      engineLabel: ENGINE_LABEL,
      message: clipToLimits(message, LIMITS.errorChars, LIMITS.errorBytes),
      line: null,
      column: null,
      locationKind: 'unavailable',
      console: [],
      consoleTruncated: false,
      durationMs: 0,
    };
    this.recordCompletion(result);
    this.resultRevision = this.editorRevision;
    this.publish({
      status: 'failed',
      result,
    });
  }

  private isCurrent(job: ActiveJob): boolean {
    return this.active?.jobId === job.jobId && this.active.generation === job.generation;
  }

  private completionKey(jobId: string, generation: number): string {
    return `${generation}:${jobId}`;
  }

  private recordCompletion(result: RunResult): void {
    this.completions.set(this.completionKey(result.jobId, result.generation), result);
    if (this.completions.size > 8) {
      const oldest = this.completions.keys().next().value;
      if (oldest) this.completions.delete(oldest);
    }
  }

  private liveResult(): RunResult | null {
    return this.resultRevision === this.editorRevision ? this.state.result : null;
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

  private cancelDiagnose(): void {
    this.diagnoseWorker?.terminate();
    this.diagnoseWorker = null;
  }

  private terminateWorkers(): void {
    this.terminateRuntime();
    this.terminateCompiler();
    this.cancelDiagnose();
  }

  private now(): number {
    return this.options.now ? this.options.now() : performance.now();
  }

  private publish(patch: Partial<ControllerState>): void {
    this.state = { ...this.state, ...patch };
    if (this.publishing) {
      this.pending = () => this.publish({});
      return;
    }
    this.publishing = true;
    try {
      for (const listener of this.listeners) listener(this.state);
    } finally {
      this.publishing = false;
      const next = this.pending;
      this.pending = null;
      next?.();
    }
  }
}

function completionBytes(result: RunResult): number {
  try {
    return utf8Bytes(JSON.stringify(result));
  } catch {
    return LIMITS.resultBytes;
  }
}

function mapFailureLocation(result: RunResult, sourceMap: string | null, language: Language): RunResult {
  if (result.kind === 'success' || result.line === null) return result;
  if (language === 'typescript') {
    const mapped = mapGeneratedPosition(sourceMap, result.line, result.column ?? 1);
    if (mapped) {
      return {
        ...result,
        line: mapped.line,
        column: mapped.column,
        locationKind: 'original',
        message: clipToLimits(`${result.message} (original TS ${mapped.line}:${mapped.column})`, LIMITS.errorChars, LIMITS.errorBytes),
      };
    }
    return {
      ...result,
      locationKind: 'generated',
      message: clipToLimits(`${result.message} (generated JS line ${result.line})`, LIMITS.errorChars, LIMITS.errorBytes),
    };
  }
  return { ...result, locationKind: 'original' };
}
