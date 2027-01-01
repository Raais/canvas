/// <reference lib="webworker" />
import wasiWasmUrl from '../engine/quickjs-capped.wasm?url';
import emscriptenWasmUrl from '@jitl/quickjs-ng-wasmfile-release-sync/wasm?url';
import { runEmscripten } from './adapters/emscripten-adapter';
import { runWasi } from './adapters/wasi-adapter';
import { ENGINE_INFO, LIMITS } from './limits';
import {
  parseInputText,
  validateMemoryCapTestRequest,
  validateRunRequest,
  type RunResult,
} from './protocol';

const wasmCache = new Map<string, ArrayBuffer>();

async function loadWasm(url: string): Promise<ArrayBuffer> {
  const cached = wasmCache.get(url);
  if (cached) return cached.slice(0);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`failed to load wasm ${url}: ${response.status}`);
  const bytes = await response.arrayBuffer();
  wasmCache.set(url, bytes);
  return bytes.slice(0);
}

function fail(result: Extract<RunResult, { kind: Exclude<RunResult['kind'], 'success'> }>): RunResult {
  return result;
}

self.onmessage = async (event: MessageEvent<unknown>) => {
  const started = performance.now();
  const raw = event.data as { type?: string } | null;
  const memoryCap = raw?.type === 'run-memory-cap-test' ? validateMemoryCapTestRequest(event.data) : null;
  const checked = memoryCap ? null : validateRunRequest(event.data);
  if (memoryCap && !memoryCap.ok) {
    self.postMessage(fail({
      type: 'result',
      jobId: 'invalid',
      generation: 0,
      kind: 'invalid-request',
      engine: 'quickjs-wasi',
      engineLabel: ENGINE_INFO['quickjs-wasi'].label,
      message: memoryCap.message,
      line: null,
      column: null,
      console: [],
      consoleTruncated: false,
      durationMs: performance.now() - started,
    }));
    return;
  }
  if (checked && !checked.ok) {
    self.postMessage(fail({
      type: 'result',
      jobId: 'invalid',
      generation: 0,
      kind: 'invalid-request',
      engine: 'quickjs-wasi',
      engineLabel: ENGINE_INFO['quickjs-wasi'].label,
      message: checked.message,
      line: null,
      column: null,
      console: [],
      consoleTruncated: false,
      durationMs: performance.now() - started,
    }));
    return;
  }

  const request = memoryCap?.ok
    ? {
        jobId: memoryCap.request.jobId,
        generation: memoryCap.request.generation,
        engine: memoryCap.request.engine,
        source: memoryCap.request.source,
        inputText: '',
        timeoutMs: memoryCap.request.timeoutMs,
        guestHeapBytes: LIMITS.testOnlyGuestHeapBytes,
      }
    : {
        jobId: checked!.request.jobId,
        generation: checked!.request.generation,
        engine: checked!.request.engine,
        source: checked!.request.source,
        inputText: checked!.request.inputText,
        timeoutMs: checked!.request.timeoutMs,
        guestHeapBytes: LIMITS.guestHeapBytes,
      };

  const input = parseInputText(request.inputText);
  if (!input.ok) {
    self.postMessage(fail({
      type: 'result',
      jobId: request.jobId,
      generation: request.generation,
      kind: 'invalid-request',
      engine: request.engine,
      engineLabel: ENGINE_INFO[request.engine].label,
      message: input.message,
      line: null,
      column: null,
      console: [],
      consoleTruncated: false,
      durationMs: performance.now() - started,
    }));
    return;
  }

  try {
    const adapterResult =
      request.engine === 'quickjs-wasi'
        ? await runWasi({
            engine: request.engine,
            source: request.source,
            inputJson: input.json,
            timeoutMs: request.timeoutMs,
            wasmBytes: await loadWasm(wasiWasmUrl),
            guestHeapBytes: request.guestHeapBytes,
          })
        : await runEmscripten({
            engine: request.engine,
            source: request.source,
            inputJson: input.json,
            timeoutMs: request.timeoutMs,
            wasmBytes: await loadWasm(emscriptenWasmUrl),
            emscriptenWasmBytes: await loadWasm(emscriptenWasmUrl),
          });

    if (adapterResult.ok) {
      const result: RunResult = {
        type: 'result',
        jobId: request.jobId,
        generation: request.generation,
        kind: 'success',
        engine: request.engine,
        engineLabel: adapterResult.engineLabel,
        value: adapterResult.value,
        console: adapterResult.console,
        consoleTruncated: adapterResult.consoleTruncated,
        durationMs: performance.now() - started,
        vmStartMs: adapterResult.vmStartMs,
        linearMemoryBytes: adapterResult.linearMemoryBytes,
      };
      self.postMessage(result);
      return;
    }

    const result: RunResult = {
      type: 'result',
      jobId: request.jobId,
      generation: request.generation,
      kind: adapterResult.kind,
      engine: request.engine,
      engineLabel: adapterResult.engineLabel,
      message: adapterResult.message,
      line: adapterResult.line,
      column: adapterResult.column,
      console: adapterResult.console,
      consoleTruncated: adapterResult.consoleTruncated,
      durationMs: performance.now() - started,
      linearMemoryBytes: adapterResult.linearMemoryBytes,
    };
    self.postMessage(result);
  } catch (error) {
    self.postMessage(fail({
      type: 'result',
      jobId: request.jobId,
      generation: request.generation,
      kind: 'unavailable-engine',
      engine: request.engine,
      engineLabel: ENGINE_INFO[request.engine].label,
      message: error instanceof Error ? error.message.slice(0, LIMITS.errorChars) : 'engine unavailable',
      line: null,
      column: null,
      console: [],
      consoleTruncated: false,
      durationMs: performance.now() - started,
    }));
  }
};
