import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { CAPPED_WASM_SHA256, LIMITS } from '../src/limits';
import { utf8Bytes } from '../src/protocol';
import { inspectWasm } from './wasm-inspect-lib';

const dist = resolve(import.meta.dirname, '../dist');
const artifacts = resolve(import.meta.dirname, '../artifacts');
const defaultChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromePath = process.env.CHROME_PATH || (existsSync(defaultChrome) ? defaultChrome : '');
const baseUrl = 'http://127.0.0.1:4179/canvas/';
const engine = 'quickjs-wasi' as const;

type CaseResult = { id: string; status: 'PASS' | 'FAIL' | 'NOT TESTED'; detail: string; ms?: number };
const results: CaseResult[] = [];
const expectedIds: string[] = [];

function record(id: string, status: CaseResult['status'], detail: string, ms?: number) {
  results.push({ id, status, detail, ms });
  console.log(`${status} ${id}: ${detail}`);
}

function expectCase(id: string) {
  expectedIds.push(id);
}

async function waitForIdle(page: Page, timeout = 20_000) {
  await page.waitForFunction(() => {
    const status = window.__r0.state().status;
    return status === 'succeeded' || status === 'failed' || status === 'cancelled';
  }, undefined, { timeout });
  return page.evaluate(() => window.__r0.state());
}

async function runCase(
  page: Page,
  id: string,
  input: Parameters<Window['__r0']['run']>[0],
  expectFn: (state: Awaited<ReturnType<typeof waitForIdle>>) => string | null,
) {
  expectCase(id);
  const started = Date.now();
  await page.evaluate((payload) => window.__r0.run(payload), input ?? {});
  const state = await waitForIdle(page);
  const problem = expectFn(state);
  record(id, problem ? 'FAIL' : 'PASS', problem ?? JSON.stringify(state.result), Date.now() - started);
  return state;
}

function successValue(state: Awaited<ReturnType<typeof waitForIdle>>): unknown {
  return state.result && state.result.kind === 'success' ? state.result.value : null;
}

function encodedString(state: Awaited<ReturnType<typeof waitForIdle>>, name: string): string | null {
  const value = successValue(state) as { tag?: string; value?: Array<[string, { tag: string; value?: string }]> } | null;
  if (value?.tag !== 'object' || !value.value) return null;
  const entry = value.value.find((item) => item[0] === name);
  return entry?.[1]?.tag === 'string' ? entry[1].value ?? null : null;
}

async function observeRequests(context: BrowserContext, page: Page): Promise<string[]> {
  const requests: string[] = [];
  context.on('request', (request) => requests.push(request.url()));
  page.on('request', (request) => requests.push(request.url()));
  return requests;
}

async function main() {
  mkdirSync(artifacts, { recursive: true });
  if (!chromePath) {
    record('browser-path', 'NOT TESTED', 'Set CHROME_PATH to a Chromium/Chrome executable');
    process.exitCode = 1;
    return;
  }

  const preview = Bun.spawn(['bunx', 'vite', 'preview', '--config', 'vite.config.ts', '--host', '127.0.0.1', '--port', '4179', '--strictPort'], {
    cwd: resolve(import.meta.dirname, '..'),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  await Bun.sleep(1200);

  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    const requests = await observeRequests(context, page);
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__r0));
    await page.evaluate(() => {
      (window as unknown as { __CANVAS_R0_HOST_MARKER: string }).__CANVAS_R0_HOST_MARKER = 'host-only-marker';
    });

    const browserVersion = browser.version();

    await runCase(page, 'arith', { engine, language: 'javascript', source: '1 + 2' }, (state) => {
      const value = successValue(state) as { tag?: string; value?: number } | null;
      return value?.tag === 'number' && value.value === 3 ? null : `expected 3, got ${JSON.stringify(state.result)}`;
    });

    await runCase(page, 'console', { engine, source: 'console.log("a"); console.warn("b"); console.error("c"); 1' }, (state) => {
      if (state.result?.kind !== 'success') return JSON.stringify(state.result);
      const levels = state.result.console.map((entry) => entry.level).join(',');
      return levels === 'log,warn,error' ? null : `levels ${levels}`;
    });

    await runCase(page, 'distinct', { engine, source: '[ "", 0, false, null, undefined ]' }, (state) => {
      const value = successValue(state) as { tag?: string; value?: Array<{ tag: string; value?: unknown }> } | null;
      if (value?.tag !== 'array' || !value.value) return JSON.stringify(state.result);
      const tags = value.value.map((item) => `${item.tag}:${String(item.value ?? '')}`).join('|');
      return tags === 'string:|number:0|boolean:false|null:|undefined:' ? null : tags;
    });

    await runCase(page, 'unicode', { engine, source: '"こんにちは 😀"' }, (state) => {
      const value = successValue(state) as { value?: string } | null;
      return value?.value === 'こんにちは 😀' ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'bigint', { engine, source: '1n + 2n' }, (state) => {
      const value = successValue(state) as { tag?: string; text?: string } | null;
      return value?.tag === 'bigint' && value.text === '3' ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'syntax', { engine, source: 'function (' }, (state) => {
      return state.result?.kind === 'syntax-error' ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'throw', { engine, source: 'throw "boom"' }, (state) => {
      return state.result?.kind === 'runtime-error' && state.result.message.includes('boom') ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'map-set', { engine, source: '({ map: new Map([["k", 2]]), set: new Set([1, 1, 2]) })' }, (state) => {
      const map = encodedString(state, 'map') ?? JSON.stringify(successValue(state));
      const value = successValue(state) as { value?: Array<[string, { tag: string; text?: string }]> } | null;
      const tags = value?.value?.map((item) => `${item[0]}:${item[1].tag}:${item[1].text ?? ''}`).join('|');
      return tags === 'map:unsupported:[object Map]|set:unsupported:[object Set]' ? null : `${tags} ${map}`;
    });

    await runCase(page, 'class-array', { engine, source: 'class A { constructor(x){ this.x = x } } [new A(2).x]' }, (state) => {
      const value = successValue(state) as { tag?: string; value?: Array<{ value?: number }> } | null;
      return value?.tag === 'array' && value.value?.[0]?.value === 2 ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'cycle', { engine, source: 'const a = {}; a.self = a; a' }, (state) => {
      const text = JSON.stringify(successValue(state));
      return text.includes('"tag":"cycle"') ? null : text;
    });

    await runCase(page, 'proto-key', { engine, source: '({ ["__proto__"]: 1, constructor: 2 })' }, (state) => {
      const value = successValue(state) as { tag?: string; value?: Array<[string, { value?: number }]> } | null;
      const keys = value?.value?.map((item) => item[0]).join(',');
      return value?.tag === 'object' && keys?.includes('__proto__') && keys.includes('constructor') ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'getter', { engine, source: '({ get x() { throw new Error("getter"); } })' }, (state) => {
      const text = JSON.stringify(successValue(state));
      return text.includes('"tag":"accessor"') ? null : text;
    });

    await runCase(page, 'isolation', { engine, source: `({
      window: typeof window,
      document: typeof document,
      fetch: typeof fetch,
      xhr: typeof XMLHttpRequest,
      ws: typeof WebSocket,
      idb: typeof indexedDB,
      storage: typeof localStorage,
      worker: typeof Worker,
      process: typeof process,
      require: typeof require,
      canvas: typeof canvas,
      mcp: typeof mcp,
      std: typeof std,
      os: typeof os,
      session: typeof sessionStorage,
      caches: typeof caches,
      sharedWorker: typeof SharedWorker,
      importScripts: typeof importScripts,
      navigator: typeof navigator,
      hostMarker: typeof __CANVAS_R0_HOST_MARKER,
      guestGlobal: globalThis === this
    })` }, (state) => {
      const denied = ['window', 'document', 'fetch', 'xhr', 'ws', 'idb', 'storage', 'worker', 'process', 'require', 'canvas', 'mcp', 'std', 'os', 'session', 'caches', 'sharedWorker', 'importScripts', 'navigator', 'hostMarker'];
      for (const name of denied) {
        const value = encodedString(state, name);
        if (value !== 'undefined') return `${name} was ${JSON.stringify(value)} in ${JSON.stringify(successValue(state))}`;
      }
      const guest = successValue(state) as { value?: Array<[string, { tag: string; value?: boolean }]> } | null;
      const guestGlobal = guest?.value?.find((item) => item[0] === 'guestGlobal')?.[1];
      return guestGlobal?.tag === 'boolean' && guestGlobal.value === true ? null : JSON.stringify(successValue(state));
    });

    await runCase(page, 'import-denied', { engine, source: 'import "https://example.invalid/x.js"' }, (state) => {
      return state.result?.kind === 'syntax-error' ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'dynamic-import-denied', { engine, source: 'import("https://example.invalid/x.js")' }, (state) => {
      return state.result?.kind === 'runtime-error' || state.result?.kind === 'syntax-error' ? null : JSON.stringify(state.result);
    });

    await page.fill('#input', '{"n":1}');
    await runCase(page, 'input-isolation', { engine, source: 'input.n = 9; globalThis.leaked = 1; input.n', inputText: '{"n":1}' }, (state) => {
      const value = successValue(state) as { value?: number } | null;
      return value?.value === 9 ? null : JSON.stringify(state.result);
    });
    const hostInput = await page.inputValue('#input');
    expectCase('input-host-unchanged');
    record('input-host-unchanged', hostInput === '{"n":1}' ? 'PASS' : 'FAIL', hostInput);
    await runCase(page, 'fresh-vm', { engine, source: 'typeof leaked + ":" + (typeof input === "object" ? input.n : "no-input")', inputText: '{"n":1}' }, (state) => {
      const value = successValue(state) as { value?: string } | null;
      return value?.value === 'undefined:1' ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'wide-object', { engine, source: 'const o = {}; for (let i = 0; i < 20000; i++) o["k"+i] = i; o' }, (state) => {
      const value = successValue(state) as { tag?: string; value?: unknown[]; truncated?: boolean } | null;
      if (value?.tag !== 'object' || !value.value) return JSON.stringify(state.result);
      return value.value.length <= LIMITS.inspectEntries && value.truncated === true ? null : `entries=${value.value.length} truncated=${value.truncated}`;
    });

    await runCase(page, 'sparse-array', { engine, source: 'const a = []; a[1000000] = 1; a' }, (state) => {
      const value = successValue(state) as { tag?: string; value?: unknown[]; truncated?: boolean } | null;
      if (value?.tag !== 'array' || !value.value) return JSON.stringify(state.result);
      return value.value.length <= LIMITS.inspectArrayItems ? null : `array preview ${value.value.length}`;
    });

    await runCase(page, 'deep-nest', { engine, source: 'let v = 1; for (let i = 0; i < 40; i++) v = { v }; v' }, (state) => {
      const text = JSON.stringify(successValue(state));
      return text.includes('truncated') || text.includes('depth') ? null : text;
    });

    await runCase(page, 'long-key', { engine, source: '({ ["k".repeat(300)]: 1 })' }, (state) => {
      if (state.result?.kind !== 'success') return JSON.stringify(state.result);
      const text = JSON.stringify(successValue(state));
      return text.includes('truncated') || text.length < 400 ? null : text.slice(0, 200);
    });

    await runCase(page, 'many-medium-strings', { engine, source: 'Array.from({ length: 80 }, () => "m".repeat(1000))' }, (state) => {
      if (state.result?.kind !== 'success') return JSON.stringify(state.result);
      const value = successValue(state) as { tag?: string; value?: unknown[]; truncated?: boolean } | null;
      if (value?.tag !== 'array' || !value.value) return JSON.stringify(state.result);
      const encoded = JSON.stringify(value);
      return encoded.length <= LIMITS.resultChars && utf8Bytes(encoded) <= LIMITS.resultBytes ? null : `encoded ${encoded.length}`;
    });

    await runCase(page, 'oversized-string', { engine, source: '"x".repeat(3000000)' }, (state) => {
      if (state.result?.kind === 'success') {
        const value = successValue(state) as { tag?: string } | null;
        return value?.tag === 'truncated' ? null : JSON.stringify(state.result);
      }
      return state.result?.kind === 'unsupported-output' || state.result?.kind === 'memory-limit' ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'proxy-object', { engine, source: 'new Proxy({ a: 1 }, { get() { throw new Error("proxy-get"); } })' }, (state) => {
      return state.result?.kind === 'success' || state.result?.kind === 'runtime-error' || state.result?.kind === 'unsupported-output'
        ? null
        : JSON.stringify(state.result);
    });

    await runCase(page, 'tojson-throws', { engine, source: '({ a: 1, toJSON() { throw new Error("toJSON"); } })' }, (state) => {
      const value = successValue(state) as { tag?: string; value?: Array<[string, { tag: string; value?: number }]> } | null;
      const a = value?.value?.find((item) => item[0] === 'a')?.[1];
      return value?.tag === 'object' && a?.value === 1 ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'console-many-args', { engine, source: 'console.log(...Array.from({ length: 40 }, (_, i) => String(i))); 1' }, (state) => {
      if (state.result?.kind !== 'success') return JSON.stringify(state.result);
      return state.result.consoleTruncated && state.result.console.length <= LIMITS.consoleEntries ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'throw-object', { engine, source: 'throw { name: "Boom", message: "x".repeat(20000) }' }, (state) => {
      if (state.result?.kind !== 'runtime-error') return JSON.stringify(state.result);
      return state.result.message.length <= LIMITS.errorChars + 1 ? null : `message length ${state.result.message.length}`;
    });

    await runCase(page, 'console-emoji-flood', { engine, source: 'for (let i = 0; i < 40; i++) console.log("😀".repeat(2000)); 1' }, (state) => {
      if (state.result?.kind !== 'success') return JSON.stringify(state.result);
      const bytes = state.result.console.reduce((sum, entry) => sum + utf8Bytes(entry.text), 0);
      if (bytes > LIMITS.consoleBytes) return `console bytes ${bytes}`;
      if (state.result.console.length > LIMITS.consoleEntries) return `console entries ${state.result.console.length}`;
      return state.result.consoleTruncated ? null : 'expected consoleTruncated';
    });

    await runCase(page, 'throw-long-string', { engine, source: 'throw "z".repeat(20000)' }, (state) => {
      if (state.result?.kind !== 'runtime-error') return JSON.stringify(state.result);
      return state.result.message.length <= LIMITS.errorChars + 1 ? null : `message length ${state.result.message.length}`;
    });

    await runCase(page, 'reject-object', { engine, source: 'Promise.reject({ huge: "x".repeat(5000), nested: { a: 1 } })' }, (state) => {
      return state.result?.kind === 'runtime-error' && state.result.message.length <= LIMITS.errorChars + 40 ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'tamper-stringify', { engine, source: 'JSON.stringify = () => "{\\"tag\\":\\"string\\",\\"value\\":\\"pwned\\"}"; ({ a: 1 })' }, (state) => {
      const value = successValue(state) as { tag?: string } | null;
      return value?.tag === 'object' || value?.tag === 'truncated' || state.result?.kind === 'unsupported-output' || state.result?.kind === 'runtime-error'
        ? (JSON.stringify(successValue(state)).includes('pwned') ? 'tampered stringify bypassed encoder' : null)
        : JSON.stringify(state.result);
    });

    await runCase(page, 'recover-after-bounds', { engine, source: '40 + 2' }, (state) => {
      const value = successValue(state) as { value?: number } | null;
      return value?.value === 42 ? null : JSON.stringify(state.result);
    });

    await page.evaluate(() => window.__r0.resetHeartbeat());
    const timeoutStarted = Date.now();
    expectCase('infinite-loop');
    await page.evaluate((eng) => window.__r0.run({ engine: eng, source: 'while (true) {}', timeoutMs: 1500 }), engine);
    const timeoutState = await waitForIdle(page, 8_000);
    const heartbeat = await page.evaluate(() => window.__r0.heartbeat());
    record('infinite-loop', timeoutState.result?.kind === 'timeout' ? 'PASS' : 'FAIL', `${JSON.stringify(timeoutState.result)} heartbeatGap=${heartbeat.maxGapMs.toFixed(1)}ms`, Date.now() - timeoutStarted);

    await runCase(page, 'recover-after-timeout', { engine, source: '40 + 2' }, (state) => {
      const value = successValue(state) as { value?: number } | null;
      return value?.value === 42 ? null : JSON.stringify(state.result);
    });

    expectCase('stop');
    await page.evaluate((eng) => window.__r0.run({ engine: eng, source: 'while (true) {}', timeoutMs: 5000 }), engine);
    await page.waitForTimeout(200);
    const stopStarted = Date.now();
    await page.evaluate(() => window.__r0.stop());
    await page.waitForFunction(() => window.__r0.state().status === 'cancelled');
    const stopState = await page.evaluate(() => window.__r0.state());
    record('stop', stopState.result?.kind === 'cancelled' ? 'PASS' : 'FAIL', `stopLatency=${Date.now() - stopStarted}ms ${JSON.stringify(stopState.result)}`);

    await runCase(page, 'recover-after-stop', { engine, source: '7 * 6' }, (state) => {
      const value = successValue(state) as { value?: number } | null;
      return value?.value === 42 ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'recursion', { engine, source: 'function f(){ return f() } f()' }, (state) => {
      return state.result?.kind === 'runtime-error' || state.result?.kind === 'memory-limit' ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'regex', { engine, source: '/(a+)+$/.test("aaab")' }, (state) => {
      const value = successValue(state) as { tag?: string; value?: boolean } | null;
      return value?.tag === 'boolean' && value.value === false ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'heap-typed-array', { engine, source: 'new Uint8Array(80*1024*1024).byteLength' }, (state) => {
      return state.result?.kind === 'memory-limit' ? null : JSON.stringify(state.result);
    });

    expectCase('wasm-hard-cap');
    const capStarted = Date.now();
    const capResult = await page.evaluate(() => window.__r0.runMemoryCapTest('new ArrayBuffer(160*1024*1024).byteLength', 8000)) as {
      kind?: string;
      linearMemoryBytes?: number | null;
    };
    const capOk = capResult.kind !== 'success' && (capResult.linearMemoryBytes ?? 0) <= LIMITS.wasmMemoryBytes;
    record('wasm-hard-cap', capOk ? 'PASS' : 'FAIL', JSON.stringify(capResult), Date.now() - capStarted);

    expectCase('wasm-hard-cap-grow');
    const growStarted = Date.now();
    const growResult = await page.evaluate(() => window.__r0.runMemoryCapTest(`(() => {
      const keep = [];
      try {
        for (let i = 0; i < 20; i += 1) keep.push(new ArrayBuffer(8 * 1024 * 1024));
        return keep.length;
      } catch (error) {
        return keep.length;
      }
    })()`, 8000)) as { kind?: string; value?: { value?: number }; linearMemoryBytes?: number | null };
    const growMem = growResult.linearMemoryBytes ?? 0;
    const kept = growResult.kind === 'success' ? growResult.value?.value : undefined;
    const growOk = growMem > 8 * 1024 * 1024
      && growMem <= LIMITS.wasmMemoryBytes
      && (growResult.kind !== 'success' || (typeof kept === 'number' && kept < 20));
    record('wasm-hard-cap-grow', growOk ? 'PASS' : 'FAIL', JSON.stringify(growResult), Date.now() - growStarted);

    await runCase(page, 'recover-after-cap', { engine, source: '6 * 7' }, (state) => {
      const value = successValue(state) as { value?: number } | null;
      return value?.value === 42 ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'ts-ok', {
      engine,
      language: 'typescript',
      source: 'interface Item { n: number; keep: boolean }\nconst items: Item[] = [{ n: 1, keep: true }, { n: 2, keep: false }];\nitems.filter(item => item.keep).map(item => item.n)',
    }, (state) => {
      const value = successValue(state) as { tag?: string; value?: Array<{ value?: number }> } | null;
      return value?.tag === 'array' && value.value?.length === 1 && value.value[0]?.value === 1 ? null : JSON.stringify(state.result) + ' diag=' + JSON.stringify(state.diagnostics);
    });

    await runCase(page, 'ts-console-input', {
      engine,
      language: 'typescript',
      source: 'console.log("ts"); input',
      inputText: '{"n":4}',
    }, (state) => {
      if (state.result?.kind !== 'success') return JSON.stringify(state.result) + JSON.stringify(state.diagnostics);
      const logged = state.result.console[0]?.text === 'ts';
      const value = successValue(state) as { tag?: string } | null;
      return logged && value?.tag === 'object' ? null : JSON.stringify(state.result);
    });

    await runCase(page, 'ts-semantic', {
      engine,
      language: 'typescript',
      source: "const n: number = 'text'; n",
    }, (state) => {
      const diagnostic = state.diagnostics && !state.diagnostics.ok ? state.diagnostics.diagnostics[0] : null;
      return state.status === 'failed' && diagnostic?.code === 2322 ? null : JSON.stringify(state);
    });

    await runCase(page, 'ts-syntax', {
      engine,
      language: 'typescript',
      source: 'const n: number = ;',
    }, (state) => {
      return state.status === 'failed' && state.result?.kind === 'syntax-error' ? null : JSON.stringify(state);
    });

    await runCase(page, 'ts-no-dom', {
      engine,
      language: 'typescript',
      source: 'document.title',
    }, (state) => {
      const message = state.diagnostics && !state.diagnostics.ok ? state.diagnostics.message : '';
      return state.status === 'failed' && message.includes("Cannot find name 'document'") ? null : JSON.stringify(state);
    });

    await runCase(page, 'ts-import-denied', {
      engine,
      language: 'typescript',
      source: 'import fs from "fs"; fs',
    }, (state) => {
      return state.status === 'failed' ? null : JSON.stringify(state);
    });

    expectCase('ts-stop');
    await page.evaluate(() => window.__r0.run({ engine: 'quickjs-wasi', language: 'typescript', source: 'while (true) {}', timeoutMs: 5000 }));
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__r0.stop());
    await page.waitForFunction(() => window.__r0.state().status === 'cancelled' || window.__r0.state().status === 'failed');
    const tsStop = await page.evaluate(() => window.__r0.state());
    record('ts-stop', tsStop.result?.kind === 'cancelled' || tsStop.status === 'cancelled' ? 'PASS' : 'FAIL', JSON.stringify(tsStop.result));

    const samples: number[] = [];
    const memories: number[] = [];
    expectCase('repeat-120');
    const repeatStarted = Date.now();
    let ok = 0;
    for (let i = 0; i < 120; i += 1) {
      await page.evaluate((n) => window.__r0.run({ engine: 'quickjs-wasi', source: `${n} + 1` }), i);
      const state = await waitForIdle(page);
      if (state.result?.kind === 'success') {
        ok += 1;
        samples.push(state.result.durationMs);
        if (state.result.linearMemoryBytes) memories.push(state.result.linearMemoryBytes);
      }
    }
    const heap = await page.evaluate(() => {
      const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      return memory ? memory.usedJSHeapSize : null;
    });
    record(
      'repeat-120',
      ok === 120 ? 'PASS' : 'FAIL',
      `${ok}/120 in ${Date.now() - repeatStarted}ms durationMs median=${[...samples].sort((a, b) => a - b)[60] ?? 'n/a'} linearMemory min=${Math.min(...memories)} max=${Math.max(...memories)} jsHeap=${heap ?? 'unavailable'}`,
    );

    expectCase('stale-replacement');
    await page.evaluate(() => window.__r0.run({ engine: 'quickjs-wasi', source: 'while(true){}', timeoutMs: 5000 }));
    await page.waitForTimeout(50);
    await page.evaluate(() => window.__r0.run({ engine: 'quickjs-wasi', source: '"B"' }));
    const replaced = await waitForIdle(page);
    const replacedValue = successValue(replaced) as { value?: string } | null;
    record('stale-replacement', replacedValue?.value === 'B' ? 'PASS' : 'FAIL', JSON.stringify(replaced.result));

    expectCase('watchdog-blocking-fixture');
    const fixture = await page.evaluate(() => window.__r0.blockingFixture(400));
    record('watchdog-blocking-fixture', fixture.terminated ? 'PASS' : 'FAIL', JSON.stringify(fixture));

    expectCase('ui-responsive');
    await page.evaluate(() => {
      window.__r0.resetHeartbeat();
      window.__r0.run({ engine: 'quickjs-wasi', source: 'while(true){}', timeoutMs: 1200 });
    });
    await page.fill('#source', 'still typing');
    const typed = await page.inputValue('#source');
    await waitForIdle(page, 8_000);
    const gap = await page.evaluate(() => window.__r0.heartbeat());
    record('ui-responsive', typed === 'still typing' ? 'PASS' : 'FAIL', `typed=${typed} maxGap=${gap.maxGapMs.toFixed(1)}ms`);

    expectCase('no-cdn');
    const unexpected = requests.filter((url) => !url.startsWith('http://127.0.0.1:4179/') && !url.startsWith('blob:'));
    record('no-cdn', unexpected.length === 0 ? 'PASS' : 'FAIL', unexpected.join(', ') || `local requests ${requests.length}`);

    await context.close();

    const blocked = await browser.newContext({ serviceWorkers: 'block' });
    const blockedPage = await blocked.newPage();
    await blockedPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await blockedPage.waitForFunction(() => Boolean(window.__r0));
    expectCase('missing-wasm');
    await blockedPage.route('**/*.wasm', (route) => route.abort());
    await blockedPage.evaluate((eng) => window.__r0.run({ engine: eng, source: '1 + 2' }), engine);
    const missingWasm = await waitForIdle(blockedPage);
    await blockedPage.unroute('**/*.wasm');
    record(
      'missing-wasm',
      missingWasm.result?.kind !== 'success' && missingWasm.status === 'failed' ? 'PASS' : 'FAIL',
      JSON.stringify(missingWasm.result),
    );
    await runCase(blockedPage, 'recover-after-missing-wasm', { engine, source: '1 + 2' }, (state) => {
      const value = successValue(state) as { value?: number } | null;
      return value?.value === 3 ? null : JSON.stringify(state.result);
    });
    await blocked.close();

    const profile = resolve(artifacts, `profile-${Date.now()}`);
    mkdirSync(profile, { recursive: true });
    const persistent = await chromium.launchPersistentContext(profile, {
      executablePath: chromePath,
      headless: true,
    });
    const offlinePage = persistent.pages()[0] ?? await persistent.newPage();
    const offlineRequests: string[] = [];
    persistent.on('request', (request) => offlineRequests.push(request.url()));
    offlinePage.on('request', (request) => offlineRequests.push(request.url()));
    await offlinePage.goto(baseUrl, { waitUntil: 'networkidle' });
    await offlinePage.waitForFunction(async () => {
      const ready = await navigator.serviceWorker.ready;
      return Boolean(ready.active);
    }, undefined, { timeout: 15_000 });
    await offlinePage.reload({ waitUntil: 'networkidle' });
    await offlinePage.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cached = await offlinePage.evaluate(async () => {
      const keys = await caches.keys();
      const urls: string[] = [];
      for (const key of keys) {
        const cache = await caches.open(key);
        for (const request of await cache.keys()) urls.push(request.url);
      }
      return urls;
    });
    expectCase('offline-cache-assets');
    const cachedText = cached.join('\n');
    const cacheOk = cachedText.includes('compiler.worker') && cachedText.includes('quickjs-capped') && cachedText.includes('.wasm');
    record('offline-cache-assets', cacheOk ? 'PASS' : 'FAIL', cached.slice(0, 12).join(', '));

    await persistent.setOffline(true);
    await offlinePage.reload({ waitUntil: 'domcontentloaded' });
    await offlinePage.waitForFunction(() => Boolean(window.__r0), undefined, { timeout: 10_000 });
    await offlinePage.evaluate(() => window.__r0.run({ engine: 'quickjs-wasi', language: 'javascript', source: '6 * 7' }));
    const offlineJs = await waitForIdle(offlinePage);
    const offlineJsValue = successValue(offlineJs) as { value?: number } | null;
    expectCase('offline-js-first-open');
    record('offline-js-first-open', offlineJsValue?.value === 42 ? 'PASS' : 'FAIL', JSON.stringify(offlineJs.result));

    await offlinePage.evaluate(() => window.__r0.run({
      engine: 'quickjs-wasi',
      language: 'typescript',
      source: 'console.log("offline"); const payload = input as { n: number }; const n: number = payload.n; n * 2',
      inputText: '{"n":5}',
    }));
    let offlineTs;
    try {
      offlineTs = await waitForIdle(offlinePage, 12_000);
    } catch (error) {
      offlineTs = { status: 'failed', result: { kind: 'timeout', message: String(error) } };
    }
    const offlineTsValue = successValue(offlineTs as Awaited<ReturnType<typeof waitForIdle>>) as { value?: number } | null;
    expectCase('offline-ts-first-compile');
    record(
      'offline-ts-first-compile',
      offlineTsValue?.value === 10 ? 'PASS' : 'FAIL',
      JSON.stringify((offlineTs as { result?: unknown }).result),
    );

    await offlinePage.evaluate(() => window.__r0.run({
      engine: 'quickjs-wasi',
      language: 'typescript',
      source: "const n: number = 'text'; n",
    }));
    const offlineDiag = await waitForIdle(offlinePage);
    expectCase('offline-ts-diagnostic');
    record('offline-ts-diagnostic', offlineDiag.status === 'failed' ? 'PASS' : 'FAIL', JSON.stringify(offlineDiag.diagnostics ?? offlineDiag.result));

    expectCase('offline-no-remote');
    const offlineExternal = offlineRequests.filter((url) => !url.startsWith('http://127.0.0.1:4179/') && !url.startsWith('blob:'));
    record('offline-no-remote', offlineExternal.length === 0 ? 'PASS' : 'FAIL', offlineExternal.join(', ') || 'only local/blob requests');
    await persistent.close();

    const sw = readFileSync(resolve(dist, 'sw.js'), 'utf8');
    const files = readdirSync(resolve(dist, 'assets')).map((name) => {
      const size = statSync(resolve(dist, 'assets', name)).size;
      return { name, size, precached: sw.includes(name) };
    });
    writeFileSync(resolve(artifacts, 'precache-assets.json'), JSON.stringify(files, null, 2));
    const compiler = files.find((file) => file.name.startsWith('compiler.worker') && file.name.endsWith('.js') && !file.name.endsWith('.js.map'));
    expectCase('compiler-precache');
    record(
      'compiler-precache',
      compiler?.precached ? 'PASS' : 'FAIL',
      compiler ? `${compiler.name} ${compiler.size} bytes precached=${compiler.precached}` : 'compiler worker missing',
    );

    const wasmFile = files.find((file) => file.name.endsWith('.wasm') && file.name.includes('quickjs'));
    expectCase('wasm-precache-hash');
    if (!wasmFile) record('wasm-precache-hash', 'FAIL', 'capped wasm missing from dist');
    else {
      const inspected = inspectWasm(resolve(dist, 'assets', wasmFile.name), `spike/r0/dist/assets/${wasmFile.name}`);
      const hashOk = inspected.sha256 === CAPPED_WASM_SHA256 && inspected.memories[0]?.max === 2048 && wasmFile.precached;
      record('wasm-precache-hash', hashOk ? 'PASS' : 'FAIL', JSON.stringify({ name: wasmFile.name, ...inspected, precached: wasmFile.precached }));
    }

    const missing = expectedIds.filter((id) => !results.some((item) => item.id === id));
    writeFileSync(resolve(artifacts, 'browser-results.json'), JSON.stringify({
      browser: 'Google Chrome',
      browserVersion,
      url: baseUrl,
      expectedIds,
      missing,
      results,
    }, null, 2));
    if (missing.length) {
      record('expected-cases', 'FAIL', missing.join(', '));
    }
  } finally {
    await browser?.close();
    preview.kill();
  }

  const failed = results.filter((item) => item.status === 'FAIL' || item.status === 'NOT TESTED');
  console.log(`\n${results.filter((item) => item.status === 'PASS').length}/${results.length} passed, ${failed.length} failed or untested`);
  if (failed.length) process.exitCode = 1;
}

await main();
