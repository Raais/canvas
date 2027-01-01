import wasiWasmUrl from './engine/quickjs-capped.wasm?url';
import { runWasi } from './adapters/wasi-adapter';
import { ENGINE_LABEL } from './engine-label';
import { LIMITS } from './limits';
import {
  parseInputText,
  validateRunRequest,
  type RunFailure,
  type RunResult,
} from './protocol';
import { clipToLimits } from './utf8';
import { assertCappedWasm } from './wasm';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
};

let wasmBytes: ArrayBuffer | null = null;

async function loadWasm(): Promise<ArrayBuffer> {
  if (wasmBytes) return wasmBytes.slice(0);
  const response = await fetch(wasiWasmUrl);
  if (!response.ok) throw new Error(`failed to load runtime WASM (${response.status})`);
  const bytes = await response.arrayBuffer();
  await assertCappedWasm(bytes);
  wasmBytes = bytes;
  return bytes.slice(0);
}

function fail(partial: Omit<RunFailure, 'type' | 'engineLabel' | 'console' | 'consoleTruncated' | 'locationKind'> & Partial<Pick<RunFailure, 'locationKind' | 'console' | 'consoleTruncated'>>): RunResult {
  return {
    type: 'result',
    engineLabel: ENGINE_LABEL,
    console: partial.console ?? [],
    consoleTruncated: partial.consoleTruncated ?? false,
    locationKind: partial.locationKind ?? (partial.line ? 'generated' : 'unavailable'),
    ...partial,
    message: clipToLimits(partial.message, LIMITS.errorChars, LIMITS.errorBytes),
  };
}

scope.onmessage = async (event: MessageEvent<unknown>) => {
  const started = performance.now();
  const checked = validateRunRequest(event.data);
  if (!checked.ok) {
    scope.postMessage(fail({
      jobId: 'invalid',
      generation: 0,
      kind: 'invalid-request',
      message: checked.message,
      line: null,
      column: null,
      durationMs: performance.now() - started,
    }));
    return;
  }
  const request = checked.request;
  const input = parseInputText(request.inputText);
  if (!input.ok) {
    scope.postMessage(fail({
      jobId: request.jobId,
      generation: request.generation,
      kind: 'invalid-request',
      message: input.message,
      line: null,
      column: null,
      durationMs: performance.now() - started,
    }));
    return;
  }

  try {
    const adapterResult = await runWasi({
      source: request.source,
      inputJson: input.json,
      timeoutMs: LIMITS.executionMs,
      wasmBytes: await loadWasm(),
    });
    if (adapterResult.ok) {
      const result: RunResult = {
        type: 'result',
        jobId: request.jobId,
        generation: request.generation,
        kind: 'success',
        engineLabel: adapterResult.engineLabel,
        value: adapterResult.value,
        console: adapterResult.console,
        consoleTruncated: adapterResult.consoleTruncated,
        durationMs: performance.now() - started,
        vmStartMs: adapterResult.vmStartMs,
        linearMemoryBytes: adapterResult.linearMemoryBytes,
      };
      scope.postMessage(result);
      return;
    }
    scope.postMessage(fail({
      jobId: request.jobId,
      generation: request.generation,
      kind: adapterResult.kind,
      message: adapterResult.message,
      line: adapterResult.line,
      column: adapterResult.column,
      locationKind: adapterResult.line ? 'generated' : 'unavailable',
      console: adapterResult.console,
      consoleTruncated: adapterResult.consoleTruncated,
      durationMs: performance.now() - started,
      linearMemoryBytes: adapterResult.linearMemoryBytes,
    }));
  } catch (error) {
    scope.postMessage(fail({
      jobId: request.jobId,
      generation: request.generation,
      kind: 'unavailable-engine',
      message: error instanceof Error ? error.message : 'engine unavailable',
      line: null,
      column: null,
      durationMs: performance.now() - started,
    }));
  }
};
