import type { WorkerLike } from './controller';

export function createRuntimeWorker(): WorkerLike {
  return new Worker(new URL('./runtime.worker.ts', import.meta.url), { type: 'module' });
}

export function createCompilerWorker(): WorkerLike {
  return new Worker(new URL('./compiler.worker.ts', import.meta.url), { type: 'module' });
}
