import { RuntimeController, type HarnessState } from './controller';
import { ENGINE_INFO, LIMITS, type EngineId } from './limits';
import type { EncodedValue, RunResult } from './protocol';

const engineSelect = document.querySelector<HTMLSelectElement>('#engine')!;
const languageSelect = document.querySelector<HTMLSelectElement>('#language')!;
const sourceInput = document.querySelector<HTMLTextAreaElement>('#source')!;
const dataInput = document.querySelector<HTMLTextAreaElement>('#input')!;
const runButton = document.querySelector<HTMLButtonElement>('#run')!;
const stopButton = document.querySelector<HTMLButtonElement>('#stop')!;
const statusEl = document.querySelector<HTMLElement>('#status')!;
const identityEl = document.querySelector<HTMLElement>('#identity')!;
const durationEl = document.querySelector<HTMLElement>('#duration')!;
const resultEl = document.querySelector<HTMLElement>('#result')!;
const consoleEl = document.querySelector<HTMLElement>('#console')!;
const diagnosticEl = document.querySelector<HTMLElement>('#diagnostic')!;
const heartbeatEl = document.querySelector<HTMLElement>('#heartbeat')!;
const heartbeatGapEl = document.querySelector<HTMLElement>('#heartbeat-gap')!;

let heartbeat = 0;
let lastBeat = performance.now();
let maxGap = 0;
setInterval(() => {
  const now = performance.now();
  const gap = now - lastBeat;
  lastBeat = now;
  if (gap > maxGap) maxGap = gap;
  heartbeat += 1;
  heartbeatEl.textContent = String(heartbeat);
  heartbeatGapEl.textContent = maxGap.toFixed(1);
}, 50);

const controller = new RuntimeController({
  createRuntimeWorker: () => new Worker(new URL('./runtime.worker.ts', import.meta.url), { type: 'module' }),
  createCompilerWorker: () => new Worker(new URL('./compiler.worker.ts', import.meta.url), { type: 'module' }),
  createBlockingWorker: () => new Worker(new URL('./block.worker.ts', import.meta.url), { type: 'module' }),
});

function renderValue(value: EncodedValue): string {
  return JSON.stringify(value, null, 2);
}

function renderResult(result: RunResult | null): void {
  if (!result) {
    resultEl.textContent = '';
    consoleEl.textContent = '';
    diagnosticEl.textContent = '';
    durationEl.textContent = '';
    return;
  }
  durationEl.textContent = `${result.durationMs.toFixed(1)} ms`;
  identityEl.textContent = result.engineLabel;
  if (result.kind === 'success') {
    resultEl.textContent = renderValue(result.value);
    diagnosticEl.textContent = '';
  } else {
    resultEl.textContent = '';
    diagnosticEl.textContent = `${result.kind}: ${result.message}`;
  }
  const lines = result.console.map((entry) => `[${entry.level}] ${entry.text}`);
  if (result.consoleTruncated) lines.push('[truncated]');
  consoleEl.textContent = lines.join('\n');
}

function render(state: HarnessState): void {
  statusEl.textContent = state.status;
  if (state.result) renderResult(state.result);
  if (state.diagnostics && !state.diagnostics.ok) {
    diagnosticEl.textContent = state.diagnostics.diagnostics
      .map((item) => `${item.severity} TS${item.code} ${item.line ?? '?'}:${item.column ?? '?'}: ${item.message}`)
      .join('\n') || state.diagnostics.message;
  }
  if (state.lastStopLatencyMs !== null) {
    durationEl.textContent = `stop ${state.lastStopLatencyMs.toFixed(1)} ms`;
  }
}

controller.subscribe(render);

runButton.addEventListener('click', () => {
  maxGap = 0;
  const engine = engineSelect.value as EngineId;
  identityEl.textContent = ENGINE_INFO[engine].label;
  controller.run({
    engine,
    language: languageSelect.value === 'typescript' ? 'typescript' : 'javascript',
    source: sourceInput.value,
    inputText: dataInput.value,
    timeoutMs: LIMITS.executionMs,
  });
});

stopButton.addEventListener('click', () => controller.stop());

sourceInput.value = '1 + 2';
identityEl.textContent = ENGINE_INFO['quickjs-wasi'].label;

declare global {
  interface Window {
    __r0: {
      run: (input?: { source?: string; language?: 'javascript' | 'typescript'; engine?: EngineId; inputText?: string; timeoutMs?: number }) => ReturnType<RuntimeController['run']>;
      stop: () => void;
      state: () => HarnessState;
      heartbeat: () => { count: number; maxGapMs: number };
      resetHeartbeat: () => void;
      blockingFixture: (timeoutMs: number) => Promise<{ terminated: boolean; latencyMs: number }>;
      runMemoryCapTest: (source: string, timeoutMs?: number) => Promise<unknown>;
    };
  }
}

window.__r0 = {
  run(input = {}) {
    maxGap = 0;
    if (input.source !== undefined) sourceInput.value = input.source;
    if (input.language) languageSelect.value = input.language;
    if (input.engine) engineSelect.value = input.engine;
    if (input.inputText !== undefined) dataInput.value = input.inputText;
    return controller.run({
      engine: (input.engine ?? engineSelect.value) as EngineId,
      language: input.language ?? (languageSelect.value === 'typescript' ? 'typescript' : 'javascript'),
      source: input.source ?? sourceInput.value,
      inputText: input.inputText ?? dataInput.value,
      timeoutMs: input.timeoutMs ?? LIMITS.executionMs,
    });
  },
  stop: () => controller.stop(),
  state: () => controller.state,
  heartbeat: () => ({ count: heartbeat, maxGapMs: maxGap }),
  resetHeartbeat: () => {
    maxGap = 0;
    lastBeat = performance.now();
  },
  blockingFixture: (timeoutMs) => controller.runBlockingFixture(timeoutMs),
  runMemoryCapTest(source, timeoutMs = 8_000) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./runtime.worker.ts', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => {
        worker.terminate();
        reject(new Error('memory-cap test timed out'));
      }, timeoutMs + 500);
      worker.addEventListener('message', (event) => {
        clearTimeout(timer);
        worker.terminate();
        resolve(event.data);
      });
      worker.addEventListener('error', (event) => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error(event.message || 'memory-cap worker failed'));
      });
      worker.postMessage({
        type: 'run-memory-cap-test',
        jobId: 'memcap-1',
        generation: 1,
        engine: 'quickjs-wasi',
        source,
        timeoutMs,
      });
    });
  },
};

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  });
}
