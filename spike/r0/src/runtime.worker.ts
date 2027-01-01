/// <reference lib="webworker" />
import wasiWasmUrl from 'quickjs-wasi/quickjs.wasm?url';
import emscriptenWasmUrl from '@jitl/quickjs-ng-wasmfile-release-sync/wasm?url';
import { runEmscripten } from './adapters/emscripten-adapter';
import { runWasi } from './adapters/wasi-adapter';
import { ENGINE_INFO } from './limits';
import { parseInputText, validateRunRequest, type RunResult } from './protocol';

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

self.onmessage = async (event: MessageEvent<unknown>) => {
  const started = performance.now();
  const checked = validateRunRequest(event.data);
  if (!checked.ok) {
    const result: RunResult = {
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
    };
    self.postMessage(result);
    return;
  }
  const request = checked.request;
  const input = parseInputText(request.inputText);
  if (!input.ok) {
    self.postMessage({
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
    } satisfies RunResult);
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
    };
    self.postMessage(result);
  } catch (error) {
    const result: RunResult = {
      type: 'result',
      jobId: request.jobId,
      generation: request.generation,
      kind: 'unavailable-engine',
      engine: request.engine,
      engineLabel: ENGINE_INFO[request.engine].label,
      message: error instanceof Error ? error.message : String(error),
      line: null,
      column: null,
      console: [],
      consoleTruncated: false,
      durationMs: performance.now() - started,
    };
    self.postMessage(result);
  }
};
