import { ENGINE_LABEL } from './engine-label';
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
  invalidate(): void;
  dispose(): void;
  diagnose(source: string, language: ScriptLanguage): void;
  subscribe(listener: (state: ControllerState) => void): () => void;
  completionStats(): { count: number; bytes: number };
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
    completionStats() {
      return controller.completionStats();
    },
    diagnose(source, language) {
      controller.diagnose(source, language);
    },
    stop() {
      controller.stop();
    },
    invalidate() {
      controller.invalidateEditor();
    },
    dispose() {
      controller.dispose();
    },
    run(job) {
      return new Promise((resolve) => {
        let settled = false;
        let identity: { jobId: string; generation: number } | null = null;
        const settle = (result: RunResult) => {
          if (settled) return;
          settled = true;
          unsubscribe();
          resolve(result);
        };
        const consider = (state: ControllerState) => {
          if (!identity) return;
          const owned = controller.claimResult(identity.jobId, identity.generation);
          if (owned) {
            settle(owned);
            return;
          }
          if (state.jobId !== identity.jobId || state.generation !== identity.generation) return;
          if (isTerminal(state.status) && state.result) settle(state.result);
        };
        const unsubscribe = controller.subscribe(consider);
        const started = controller.run(job);
        if (!started.ok) {
          settle(invalidResult(started.message));
          return;
        }
        identity = started;
        consider(controller.state);
      });
    },
  };
}
