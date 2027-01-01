import { ENGINE_LABEL } from './limits';
import { RuntimeController, type ControllerState, type WorkerLike } from './controller';
import type { Language, RunResult } from './protocol';
import { createCompilerWorker, createRuntimeWorker } from './worker-factory';

export type ScriptLanguage = Language;

export type ScriptJob = {
  language: ScriptLanguage;
  source: string;
  inputText: string;
};

export type ScriptRunResult = RunResult;

export interface ScriptRunner {
  run(job: ScriptJob): Promise<ScriptRunResult>;
  stop(): void;
  dispose(): void;
  diagnose(source: string, language: ScriptLanguage): void;
  subscribe(listener: (state: ControllerState) => void): () => void;
  readonly state: ControllerState;
}

export interface ScriptRunnerOptions {
  createRuntimeWorker?: () => WorkerLike;
  createCompilerWorker?: () => WorkerLike;
}

function invalidResult(message: string): RunResult {
  return {
    type: 'result',
    jobId: 'invalid',
    generation: 0,
    kind: 'invalid-request',
    engineLabel: ENGINE_LABEL,
    message,
    line: null,
    column: null,
    locationKind: 'unavailable',
    console: [],
    consoleTruncated: false,
    durationMs: 0,
  };
}

function isTerminal(status: ControllerState['status']): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

export function createScriptRunner(options: ScriptRunnerOptions = {}): ScriptRunner {
  const controller = new RuntimeController({
    createRuntimeWorker: options.createRuntimeWorker ?? createRuntimeWorker,
    createCompilerWorker: options.createCompilerWorker ?? createCompilerWorker,
  });

  return {
    get state() {
      return controller.state;
    },
    subscribe(listener) {
      return controller.subscribe(listener);
    },
    diagnose(source, language) {
      controller.diagnose(source, language);
    },
    stop() {
      controller.stop();
    },
    dispose() {
      controller.dispose();
    },
    run(job) {
      return new Promise((resolve) => {
        let settled = false;
        let started: { ok: true; jobId: string; generation: number } | { ok: false; message: string } | null = null;
        const settle = (result: RunResult) => {
          if (settled) return;
          settled = true;
          unsubscribe();
          resolve(result);
        };
        const unsubscribe = controller.subscribe((state) => {
          if (!started || !started.ok) return;
          if (state.jobId !== started.jobId || state.generation !== started.generation) return;
          if (isTerminal(state.status) && state.result) settle(state.result);
        });
        started = controller.run(job);
        if (!started.ok) {
          settle(invalidResult(started.message));
          return;
        }
        const state = controller.state;
        if (
          state.jobId === started.jobId
          && state.generation === started.generation
          && isTerminal(state.status)
          && state.result
        ) {
          settle(state.result);
        }
      });
    },
  };
}
