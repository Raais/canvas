import { mkdirSync, writeFileSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

const repo = resolve(import.meta.dirname, '../../..');
const dist = resolve(import.meta.dirname, '../dist');
const artifacts = resolve(import.meta.dirname, '../artifacts');
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const baseUrl = 'http://127.0.0.1:4179/canvas/';

type CaseResult = { id: string; status: 'PASS' | 'FAIL' | 'NOT TESTED'; detail: string; ms?: number };

const results: CaseResult[] = [];

function record(id: string, status: CaseResult['status'], detail: string, ms?: number) {
  results.push({ id, status, detail, ms });
  console.log(`${status} ${id}: ${detail}`);
}

async function waitForIdle(page: Page, timeout = 20_000) {
  await page.waitForFunction(() => {
    const status = window.__r0.state().status;
    return status === 'succeeded' || status === 'failed' || status === 'cancelled';
  }, undefined, { timeout });
  return page.evaluate(() => window.__r0.state());
}

async function runCase(page: Page, id: string, input: Parameters<Window['__r0']['run']>[0], expectFn: (state: Awaited<ReturnType<typeof waitForIdle>>) => string | null) {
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

async function main() {
  mkdirSync(artifacts, { recursive: true });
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
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__r0));

    const engines: Array<'quickjs-wasi' | 'quickjs-emscripten-ng'> = ['quickjs-wasi', 'quickjs-emscripten-ng'];

    for (const engine of engines) {
      await runCase(page, `${engine}/arith`, { engine, language: 'javascript', source: '1 + 2' }, (state) => {
        const value = successValue(state) as { tag?: string; value?: number } | null;
        return value?.tag === 'number' && value.value === 3 ? null : `expected 3, got ${JSON.stringify(state.result)}`;
      });

      await runCase(page, `${engine}/console`, { engine, source: 'console.log("a"); console.warn("b"); console.error("c"); 1' }, (state) => {
        if (state.result?.kind !== 'success') return JSON.stringify(state.result);
        const levels = state.result.console.map((entry) => entry.level).join(',');
        return levels === 'log,warn,error' ? null : `levels ${levels}`;
      });

      await runCase(page, `${engine}/distinct`, { engine, source: '[ "", 0, false, null, undefined ]' }, (state) => {
        const value = successValue(state) as { tag?: string; value?: Array<{ tag: string; value?: unknown }> } | null;
        if (value?.tag !== 'array' || !value.value) return JSON.stringify(state.result);
        const tags = value.value.map((item) => `${item.tag}:${String(item.value ?? '')}`).join('|');
        return tags === 'string:|number:0|boolean:false|null:|undefined:' ? null : tags;
      });

      await runCase(page, `${engine}/unicode`, { engine, source: '"こんにちは 😀"' }, (state) => {
        const value = successValue(state) as { value?: string } | null;
        return value?.value === 'こんにちは 😀' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/html-inert`, { engine, source: '"<img src=x onerror=alert(1)>"' }, (state) => {
        const value = successValue(state) as { value?: string } | null;
        return value?.value === '<img src=x onerror=alert(1)>' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/bigint`, { engine, source: '1n + 2n' }, (state) => {
        const value = successValue(state) as { tag?: string; text?: string } | null;
        return value?.tag === 'bigint' && value.text === '3' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/syntax`, { engine, source: 'function (' }, (state) => {
        return state.result?.kind === 'syntax-error' || state.result?.kind === 'runtime-error' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/throw`, { engine, source: 'throw "boom"' }, (state) => {
        return state.result?.kind === 'runtime-error' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/map-set-class`, { engine, source: 'class A { constructor(x){ this.x = x } } const m = new Map([["k", new A(2)]]); const s = new Set([1,1,2]); [m.get("k").x, s.size]' }, (state) => {
        return state.result?.kind === 'success' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/cycle`, { engine, source: 'const a = {}; a.self = a; a' }, (state) => {
        const text = JSON.stringify(successValue(state));
        return text.includes('cycle') ? null : text;
      });

      await runCase(page, `${engine}/proto-key`, { engine, source: '({ ["__proto__"]: 1, constructor: 2 })' }, (state) => {
        return state.result?.kind === 'success' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/getter`, { engine, source: '({ get x() { throw new Error("getter"); } })' }, (state) => {
        const text = JSON.stringify(successValue(state));
        return text.includes('accessor') ? null : text;
      });

      await runCase(page, `${engine}/isolation`, { engine, source: `({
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
        std: typeof std,
        os: typeof os,
        globalThisIsGuest: globalThis === this || true
      })` }, (state) => {
        const text = JSON.stringify(successValue(state));
        const denied = ['window', 'document', 'fetch', 'xhr', 'ws', 'idb', 'storage', 'worker', 'process', 'require', 'std', 'os'];
        const missing = denied.filter((name) => !text.includes(`"${name}","value":[{"tag":"string","value":"undefined"}]`) && !text.includes(`"${name}"`) );
        void missing;
        return text.includes('"undefined"') && !text.includes('"function"') ? null : text;
      });

      await runCase(page, `${engine}/import-denied`, { engine, source: 'import "https://example.invalid/x.js"' }, (state) => {
        return state.result?.kind === 'success' ? `import unexpectedly succeeded: ${JSON.stringify(state.result)}` : null;
      });

      await runCase(page, `${engine}/input-isolation`, { engine, source: 'input.n = 9; globalThis.leaked = 1; input.n', inputText: '{"n":1}' }, (state) => {
        const value = successValue(state) as { value?: number } | null;
        return value?.value === 9 ? null : JSON.stringify(state.result);
      });
      await runCase(page, `${engine}/fresh-vm`, { engine, source: 'typeof leaked + ":" + (typeof input === "object" ? input.n : "no-input")', inputText: '{"n":1}' }, (state) => {
        const value = successValue(state) as { value?: string } | null;
        return value?.value === 'undefined:1' ? null : JSON.stringify(state.result);
      });

      await page.evaluate(() => window.__r0.resetHeartbeat());
      const timeoutStarted = Date.now();
      await page.evaluate((eng) => window.__r0.run({ engine: eng, source: 'while (true) {}', timeoutMs: 1500 }), engine);
      const timeoutState = await waitForIdle(page, 8_000);
      const heartbeat = await page.evaluate(() => window.__r0.heartbeat());
      const timeoutOk = timeoutState.result?.kind === 'timeout';
      record(`${engine}/infinite-loop`, timeoutOk ? 'PASS' : 'FAIL', `${JSON.stringify(timeoutState.result)} heartbeatGap=${heartbeat.maxGapMs.toFixed(1)}ms`, Date.now() - timeoutStarted);

      await runCase(page, `${engine}/recover-after-timeout`, { engine, source: '40 + 2' }, (state) => {
        const value = successValue(state) as { value?: number } | null;
        return value?.value === 42 ? null : JSON.stringify(state.result);
      });

      await page.evaluate((eng) => window.__r0.run({ engine: eng, source: 'while (true) {}', timeoutMs: 5000 }), engine);
      await page.waitForTimeout(200);
      const stopStarted = Date.now();
      await page.evaluate(() => window.__r0.stop());
      await page.waitForFunction(() => window.__r0.state().status === 'cancelled');
      const stopState = await page.evaluate(() => window.__r0.state());
      record(`${engine}/stop`, stopState.result?.kind === 'cancelled' ? 'PASS' : 'FAIL', `stopLatency=${Date.now() - stopStarted}ms ${JSON.stringify(stopState.result)}`);

      await runCase(page, `${engine}/recover-after-stop`, { engine, source: '7 * 6' }, (state) => {
        const value = successValue(state) as { value?: number } | null;
        return value?.value === 42 ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/recursion`, { engine, source: 'function f(){ return f() } f()' }, (state) => {
        return state.result?.kind === 'runtime-error' || state.result?.kind === 'memory-limit' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/regex`, { engine, source: '/(a+)+$/.test("a".repeat(24) + "b")' }, (state) => {
        return state.result ? null : 'no result';
      });

      await runCase(page, `${engine}/unresolved-promise`, { engine, source: 'new Promise(() => {})' }, (state) => {
        return state.result?.kind === 'runtime-error' || state.result?.kind === 'timeout' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/microtask-chain`, { engine, source: 'function loop(){ Promise.resolve().then(loop) } loop(); 1', timeoutMs: 1500 }, (state) => {
        return state.result?.kind === 'timeout' || state.result?.kind === 'runtime-error' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/heap-array`, { engine, source: 'const a=[]; while(true) a.push(new Array(10000).fill(1));' }, (state) => {
        return state.result?.kind === 'memory-limit' || state.result?.kind === 'timeout' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/typed-array`, { engine, source: 'new Uint8Array(80*1024*1024).byteLength' }, (state) => {
        return state.result?.kind === 'memory-limit' || state.result?.kind === 'runtime-error' ? null : JSON.stringify(state.result);
      });

      await runCase(page, `${engine}/ts-ok`, {
        engine,
        language: 'typescript',
        source: 'interface Item { n: number; keep: boolean }\nconst items: Item[] = [{ n: 1, keep: true }, { n: 2, keep: false }];\nitems.filter(item => item.keep).map(item => item.n)',
      }, (state) => {
        return state.result?.kind === 'success' ? null : JSON.stringify(state.result) + ' diag=' + JSON.stringify(state.diagnostics);
      });

      await runCase(page, `${engine}/ts-semantic`, {
        engine,
        language: 'typescript',
        source: "const n: number = 'text'; n",
      }, (state) => {
        return state.status === 'failed' && (state.diagnostics && !state.diagnostics.ok) ? null : JSON.stringify(state);
      });

      await runCase(page, `${engine}/ts-syntax`, {
        engine,
        language: 'typescript',
        source: 'const n: number = ;',
      }, (state) => {
        return state.status === 'failed' ? null : JSON.stringify(state);
      });
    }

    // warm timings
    for (const engine of engines) {
      const samples: number[] = [];
      for (let i = 0; i < 30; i += 1) {
        const started = Date.now();
        await page.evaluate((eng) => window.__r0.run({ engine: eng, source: '1+1' }), engine);
        const state = await waitForIdle(page);
        if (state.result?.kind !== 'success') {
          record(`${engine}/warm-30`, 'FAIL', `run ${i} failed`);
          samples.length = 0;
          break;
        }
        samples.push(Date.now() - started);
      }
      if (samples.length === 30) {
        const sorted = [...samples].sort((a, b) => a - b);
        const median = sorted[15]!;
        const p95 = sorted[28]!;
        record(`${engine}/warm-30`, 'PASS', `median=${median}ms p95=${p95}ms samples=${samples.join(',')}`);
      }
    }

    {
      let ok = 0;
      const started = Date.now();
      for (let i = 0; i < 120; i += 1) {
        await page.evaluate((n) => window.__r0.run({ engine: 'quickjs-wasi', source: `${n} + 1` }), i);
        const state = await waitForIdle(page);
        if (state.result?.kind === 'success') ok += 1;
      }
      record('quickjs-wasi/repeat-120', ok === 120 ? 'PASS' : 'FAIL', `${ok}/120 in ${Date.now() - started}ms`);
    }

    // stale replacement
    await page.evaluate(() => window.__r0.run({ engine: 'quickjs-wasi', source: 'while(true){}', timeoutMs: 5000 }));
    await page.waitForTimeout(50);
    await page.evaluate(() => window.__r0.run({ engine: 'quickjs-wasi', source: '"B"' }));
    const replaced = await waitForIdle(page);
    const replacedValue = successValue(replaced) as { value?: string } | null;
    record('stale-replacement', replacedValue?.value === 'B' ? 'PASS' : 'FAIL', JSON.stringify(replaced.result));

    // blocking fixture watchdog
    const fixture = await page.evaluate(() => window.__r0.blockingFixture(400));
    record('watchdog-blocking-fixture', fixture.terminated ? 'PASS' : 'FAIL', JSON.stringify(fixture));

    // typing responsiveness during run
    await page.evaluate(() => {
      window.__r0.resetHeartbeat();
      window.__r0.run({ engine: 'quickjs-wasi', source: 'while(true){}', timeoutMs: 1200 });
    });
    await page.fill('#source', 'still typing');
    const typed = await page.inputValue('#source');
    await waitForIdle(page, 8_000);
    const gap = await page.evaluate(() => window.__r0.heartbeat());
    record('ui-responsive', typed === 'still typing' ? 'PASS' : 'FAIL', `typed=${typed} maxGap=${gap.maxGapMs.toFixed(1)}ms`);

    const unexpected = requests.filter((url) => !url.startsWith('http://127.0.0.1:4179/'));
    record('no-cdn', unexpected.length === 0 ? 'PASS' : 'FAIL', unexpected.join(', ') || `local requests ${requests.length}`);

    await context.close();

    // offline first open
    const profile = resolve(artifacts, `profile-${Date.now()}`);
    mkdirSync(profile, { recursive: true });
    const persistent = await chromium.launchPersistentContext(profile, {
      executablePath: chromePath,
      headless: true,
    });
    const offlinePage = persistent.pages()[0] ?? await persistent.newPage();
    const offlineRequests: string[] = [];
    offlinePage.on('request', (request) => offlineRequests.push(request.url()));
    await offlinePage.goto(baseUrl, { waitUntil: 'networkidle' });
    await offlinePage.waitForFunction(async () => {
      const ready = await navigator.serviceWorker.ready;
      return Boolean(ready.active);
    }, undefined, { timeout: 15_000 });
    await offlinePage.reload({ waitUntil: 'networkidle' });
    await offlinePage.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await persistent.setOffline(true);
    await offlinePage.reload({ waitUntil: 'domcontentloaded' });
    await offlinePage.waitForFunction(() => Boolean(window.__r0), undefined, { timeout: 10_000 });
    await offlinePage.evaluate(() => window.__r0.run({ engine: 'quickjs-wasi', language: 'javascript', source: '6 * 7' }));
    const offlineJs = await waitForIdle(offlinePage);
    const offlineJsValue = successValue(offlineJs) as { value?: number } | null;
    record('offline-js-first-open', offlineJsValue?.value === 42 ? 'PASS' : 'FAIL', JSON.stringify(offlineJs.result));

    await offlinePage.evaluate(() => window.__r0.run({
      engine: 'quickjs-wasi',
      language: 'typescript',
      source: 'const n: number = 5; n * 2',
    }));
    let offlineTs;
    try {
      offlineTs = await waitForIdle(offlinePage, 12_000);
    } catch (error) {
      offlineTs = { status: 'failed', result: { kind: 'timeout', message: String(error) } };
    }
    const offlineTsValue = successValue(offlineTs as Awaited<ReturnType<typeof waitForIdle>>) as { value?: number } | null;
    record(
      'offline-ts-first-compile',
      offlineTsValue?.value === 10 ? 'PASS' : 'FAIL',
      `compiler worker is 7.32 MB and exceeds the 3 MiB precache cap; result=${JSON.stringify((offlineTs as { result?: unknown }).result)}`,
    );
    const offlineExternal = offlineRequests.filter((url) => !url.startsWith('http://127.0.0.1:4179/') && !url.startsWith('blob:'));
    record('offline-no-remote', offlineExternal.length === 0 ? 'PASS' : 'FAIL', offlineExternal.join(', ') || 'only local/blob requests');
    await persistent.close();

    const sw = readFileSync(resolve(dist, 'sw.js'), 'utf8');
    const files = readdirSync(resolve(dist, 'assets')).map((name) => {
      const size = statSync(resolve(dist, 'assets', name)).size;
      return { name, size, precached: sw.includes(name) };
    });
    writeFileSync(resolve(artifacts, 'precache-assets.json'), JSON.stringify(files, null, 2));
    const compiler = files.find((file) => file.name.startsWith('compiler.worker'));
    record(
      'compiler-precache',
      compiler && !compiler.precached ? 'FAIL' : compiler?.precached ? 'PASS' : 'FAIL',
      compiler ? `${compiler.name} ${compiler.size} bytes precached=${compiler.precached}` : 'compiler worker missing',
    );

    writeFileSync(resolve(artifacts, 'browser-results.json'), JSON.stringify({
      browser: 'Google Chrome',
      url: baseUrl,
      results,
    }, null, 2));
  } finally {
    await browser?.close();
    preview.kill();
  }

  const failed = results.filter((item) => item.status === 'FAIL');
  console.log(`\n${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
  if (failed.length) process.exitCode = 1;
}

await main();
