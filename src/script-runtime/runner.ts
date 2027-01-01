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
        const started = controller.run(job);
        if (!started.ok) {
          resolve({
            type: 'result',
            jobId: 'invalid',
            generation: 0,
            kind: 'invalid-request',
            engineLabel: 'playground',
            message: started.message,
            line: null,
            column: null,
            locationKind: 'unavailable',
            console: [],
            consoleTruncated: false,
            durationMs: 0,
          });
          return;
        }
        const unsubscribe = controller.subscribe((state) => {
          if (state.jobId !== started.jobId || state.generation !== started.generation) return;
          if (state.status === 'succeeded' || state.status === 'failed' || state.status === 'cancelled') {
            unsubscribe();
            if (state.result) resolve(state.result);
          }
        });
      });
    },
  };
}
