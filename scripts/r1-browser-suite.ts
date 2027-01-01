import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

const dist = resolve(import.meta.dirname, '../dist');
const evidence = resolve(import.meta.dirname, '../r1/evidence');
const defaultChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromePath = process.env.CHROME_PATH || (existsSync(defaultChrome) ? defaultChrome : '');
const baseUrl = 'http://127.0.0.1:4180/canvas/';

type CaseResult = { id: string; status: 'PASS' | 'FAIL' | 'NOT TESTED'; detail: string; ms?: number };
const results: CaseResult[] = [];
const expectedIds = [
  'open-playground',
  'ts-example',
  'js-arith',
  'ts-diagnostic',
  'js-import-denied',
  'stop-loop',
  'invalid-input',
  'offline-js',
  'offline-ts',
  'offline-cache-inventory',
  'offline-network',
  'repeat-runs',
  'no-remote-network',
  'wasm-request',
  'board-note-smoke',
  'reload-draft',
  'large-string-copy',
  'ts-runtime-location',
  'language-emitted-tab',
  'focus-trap',
  'readonly-tab',
  'canvas-undo-search',
  'stale-result-edit',
  'pwa-update-open',
  'pwa-update-running',
  'writer-lock-loss',
];

function record(id: string, status: CaseResult['status'], detail: string, ms?: number) {
  results.push({ id, status, detail, ms });
  console.log(`${status} ${id}: ${detail}`);
}

async function waitForPreview(): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 20_000) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {
      // Preview is still starting.
    }
    await Bun.sleep(200);
  }
  throw new Error('preview did not start');
}

async function openPlayground(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Project' }).click();
  await page.getByRole('button', { name: 'Script Playground' }).click();
  await page.getByRole('dialog', { name: 'Script Playground', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Run' }).waitFor();
}

async function setEditor(page: Page, source: string): Promise<void> {
  const editor = page.locator('.script-editor .cm-content');
  await editor.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.insertText(source);
}

async function runAndWait(page: Page, timeout = 20_000): Promise<string> {
  const before = (await page.locator('.script-status').getAttribute('data-generation')) ?? '0';
  await page.getByRole('button', { name: 'Run' }).click();
  await page.waitForFunction((previous) => {
    const status = document.querySelector('.script-status');
    const generation = status?.getAttribute('data-generation') ?? '0';
    const text = status?.textContent ?? '';
    if (generation === previous) return false;
    return text.startsWith('Completed') || text === 'Stopped' || (!text.startsWith('Compil') && !text.startsWith('Runn') && text !== 'Idle');
  }, before, { timeout });
  return (await page.locator('.script-status').textContent()) ?? '';
}

async function outputText(page: Page): Promise<string> {
  return ((await page.locator('.script-output').innerText()) ?? '').replace(/\s+/g, ' ').trim();
}

function localOnly(urls: string[]): string[] {
  return urls.filter((url) => !url.startsWith('http://127.0.0.1:4180/') && !url.startsWith('blob:') && !url.startsWith('data:'));
}

async function cacheInventory(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const urls: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) urls.push(request.url);
    }
    return urls;
  });
}

async function main() {
  mkdirSync(evidence, { recursive: true });
  if (!chromePath) {
    record('browser-path', 'NOT TESTED', 'Set CHROME_PATH to a Chromium/Chrome executable');
    process.exitCode = 1;
    return;
  }
  if (!existsSync(resolve(dist, 'index.html'))) {
    throw new Error('dist is missing; run CI=1 bun run build first');
  }

  const preview = Bun.spawn(['bunx', 'vite', 'preview', '--host', '127.0.0.1', '--port', '4180', '--strictPort'], {
    cwd: resolve(import.meta.dirname, '..'),
    stdout: 'pipe',
    stderr: 'pipe',
  });

  let browser: Browser | null = null;
  try {
    await waitForPreview();
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'dark',
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();
    const requests: string[] = [];
    context.on('request', (request) => requests.push(request.url()));
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller) || document.title === 'canvas');

    const startedOpen = Date.now();
    await openPlayground(page);
    await page.screenshot({ path: resolve(evidence, 'playground-dark.png'), fullPage: true });
    record('open-playground', 'PASS', 'opened from Project menu', Date.now() - startedOpen);

    const startedTs = Date.now();
    const tsStatus = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const tsOut = await outputText(page);
    const tsConsole = await page.getByRole('tab', { name: 'Console' }).click().then(() => outputText(page));
    if (tsStatus.startsWith('Completed') && tsOut.includes('Array(1)') && tsOut.includes('"Alex"') && tsConsole.includes('log Total: 2')) {
      record('ts-example', 'PASS', `${tsStatus} | ${tsOut} | ${tsConsole}`, Date.now() - startedTs);
    } else {
      record('ts-example', 'FAIL', `${tsStatus} | ${tsOut} | ${tsConsole}`, Date.now() - startedTs);
    }

    await page.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(page, '1 + 2');
    const startedJs = Date.now();
    const jsStatus = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const jsOut = await outputText(page);
    record('js-arith', jsStatus.startsWith('Completed') && jsOut === '3' ? 'PASS' : 'FAIL', `${jsStatus} | ${jsOut}`, Date.now() - startedJs);

    await page.getByRole('button', { name: 'TypeScript' }).click();
    await setEditor(page, "const n: number = 'text';");
    const startedDiag = Date.now();
    const diagStatus = await runAndWait(page);
    const problems = await page.getByRole('tab', { name: 'Problems' }).click().then(() => outputText(page));
    record(
      'ts-diagnostic',
      problems.includes("Type 'string' is not assignable to type 'number'.") && /line 1:/.test(problems) ? 'PASS' : 'FAIL',
      `${diagStatus} | ${problems.slice(0, 220)}`,
      Date.now() - startedDiag,
    );

    await page.getByRole('tab', { name: 'Emitted JS' }).click();
    await page.getByRole('button', { name: 'JavaScript' }).click();
    const emittedTab = await page.getByRole('tab', { name: 'Emitted JS' }).count();
    const selected = await page.locator('.script-tabs button[aria-selected="true"]').textContent();
    record('language-emitted-tab', emittedTab === 0 && selected === 'Result' ? 'PASS' : 'FAIL', `emitted tabs ${emittedTab}, selected ${selected}`);

    await setEditor(page, 'import fs from "fs"; 1');
    const startedImport = Date.now();
    const importStatus = await runAndWait(page);
    record('js-import-denied', importStatus === 'imports and exports are not available in the guest' ? 'PASS' : 'FAIL', importStatus, Date.now() - startedImport);

    await setEditor(page, 'while (true) {}');
    await page.getByRole('button', { name: 'Run' }).click();
    await page.getByRole('button', { name: 'Stop' }).waitFor();
    const startedStop = Date.now();
    await Bun.sleep(300);
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.waitForFunction(() => (document.querySelector('.script-status')?.textContent ?? '') === 'Stopped');
    await setEditor(page, '42');
    const recoveredStatus = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const recovered = await outputText(page);
    record('stop-loop', recoveredStatus.startsWith('Completed') && recovered === '42' ? 'PASS' : 'FAIL', `${recoveredStatus} | ${recovered}`, Date.now() - startedStop);

    await page.locator('#script-input').fill('{');
    await page.getByRole('button', { name: 'Run' }).click();
    const notice = (await page.locator('.script-notice').textContent()) ?? '';
    record('invalid-input', notice === 'input must be empty or valid JSON' ? 'PASS' : 'FAIL', notice);

    await page.locator('#script-input').fill('null');
    await setEditor(page, '"draft-persist"');
    await page.getByRole('button', { name: 'Close Script Playground' }).click();
    await page.reload({ waitUntil: 'networkidle' });
    await openPlayground(page);
    const restored = (await page.locator('.script-editor .cm-content').innerText()).trim();
    record('reload-draft', restored === '"draft-persist"' ? 'PASS' : 'FAIL', restored.slice(0, 120));

    await setEditor(page, '"x".repeat(20000)');
    const largeStatus = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const preview = await outputText(page);
    await page.getByRole('button', { name: 'Copy result' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    record(
      'large-string-copy',
      largeStatus.startsWith('Completed') && copied === 'x'.repeat(20000) && preview.includes('…') && (await page.getByRole('button', { name: 'Copy result' }).count()) === 1
        ? 'PASS'
        : 'FAIL',
      `copied ${copied.length} chars, preview ${preview.slice(0, 80)}`,
    );

    await page.getByRole('button', { name: 'TypeScript' }).click();
    await setEditor(page, '1');
    const staleRun = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const staleBefore = await outputText(page);
    await setEditor(page, '2');
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Copy emitted JS'));
      return Boolean(button && !(button as HTMLButtonElement).disabled);
    }, undefined, { timeout: 15_000 });
    await page.getByRole('tab', { name: 'Result' }).click();
    const staleAfter = await outputText(page);
    const staleStatus = (await page.locator('.script-status').textContent()) ?? '';
    const copyDisabled = await page.getByRole('button', { name: 'Copy result' }).isDisabled();
    let staleCopied = '';
    if (!copyDisabled) {
      await page.getByRole('button', { name: 'Copy result' }).click();
      staleCopied = await page.evaluate(() => navigator.clipboard.readText());
    }
    record(
      'stale-result-edit',
      staleRun.startsWith('Completed') && staleBefore === '1' && staleAfter.includes('Run the script to see a result.') && staleStatus === 'Idle' && copyDisabled && staleCopied !== '1'
        ? 'PASS'
        : 'FAIL',
      `${staleRun} | before ${staleBefore} | after ${staleAfter} | ${staleStatus} | copy disabled ${copyDisabled} | copied ${staleCopied.slice(0, 20)}`,
    );

    await setEditor(page, 'const n: number = 1;\nthrow new Error("ts-boom");');
    const tsRuntime = await runAndWait(page);
    await page.getByRole('tab', { name: 'Problems' }).click();
    const tsProblem = await outputText(page);
    record(
      'ts-runtime-location',
      tsRuntime.includes('ts-boom') && /line 2:/.test(tsProblem + tsRuntime) ? 'PASS' : 'FAIL',
      `${tsRuntime} | ${tsProblem.slice(0, 180)}`,
    );

    await page.locator('.script-playground').focus();
    await page.keyboard.press('Tab');
    const trapped = await page.evaluate(() => {
      const dialog = document.querySelector('.script-playground');
      return Boolean(dialog && dialog.contains(document.activeElement));
    });
    for (let i = 0; i < 25; i += 1) await page.keyboard.press('Tab');
    const stillTrapped = await page.evaluate(() => {
      const dialog = document.querySelector('.script-playground');
      return Boolean(dialog && dialog.contains(document.activeElement));
    });
    record('focus-trap', trapped && stillTrapped ? 'PASS' : 'FAIL', `initial ${trapped}, after cycle ${stillTrapped}`);

    await page.getByRole('button', { name: 'Close Script Playground' }).click();

    await page.getByRole('button', { name: 'New note' }).click();
    const noteVisible = await page.locator('.text-note').count();
    record('board-note-smoke', noteVisible > 0 ? 'PASS' : 'FAIL', `text notes ${noteVisible}`);

    const note = page.locator('.text-note').first();
    await note.dblclick();
    await page.keyboard.type('regression-note');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+Z');
    const afterUndo = await page.locator('.text-note').innerText();
    await page.keyboard.press('Meta+K');
    const searchOpen = await page.getByRole('dialog').count();
    await page.keyboard.press('Escape');
    record('canvas-undo-search', !afterUndo.includes('regression-note') && searchOpen > 0 ? 'PASS' : 'FAIL', `undo text ${afterUndo.slice(0, 40)}, search dialogs ${searchOpen}`);

    const remote = localOnly(requests);
    record('no-remote-network', remote.length === 0 ? 'PASS' : 'FAIL', remote.slice(0, 8).join(' ') || 'only local app requests');
    const wasm = requests.find((url) => url.includes('quickjs-capped') && url.endsWith('.wasm'));
    record('wasm-request', wasm ? 'PASS' : 'FAIL', wasm ?? 'hashed runtime wasm was not requested');

    await context.close();

    const reader = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const writerPage = await reader.newPage();
    await writerPage.goto(baseUrl, { waitUntil: 'networkidle' });
    const readerPage = await reader.newPage();
    await readerPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await readerPage.waitForFunction(() => /another tab|Reload before editing|read-only/i.test(document.body.innerText), undefined, { timeout: 8_000 }).catch(() => undefined);
    const readOnlyBanner = await readerPage.locator('body').innerText();
    await openPlayground(readerPage);
    const playgroundNotice = (await readerPage.locator('.script-notice').textContent().catch(() => '')) ?? '';
    const runDisabled = await readerPage.getByRole('button', { name: 'Run' }).isDisabled();
    const editorReadonly = await readerPage.locator('.script-editor .cm-content').getAttribute('contenteditable');
    record(
      'readonly-tab',
      (/another tab|read-only|Reload before editing/i.test(readOnlyBanner) || /read-only/i.test(playgroundNotice)) && runDisabled && editorReadonly === 'false' ? 'PASS' : 'FAIL',
      `notice ${playgroundNotice.slice(0, 80)}, run disabled ${runDisabled}, editable ${editorReadonly}`,
    );
    await reader.close();

    const offline = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const offlinePage = await offline.newPage();
    const offlineRequests: string[] = [];
    offline.on('request', (request) => offlineRequests.push(request.url()));
    await offlinePage.goto(baseUrl, { waitUntil: 'networkidle' });
    await offlinePage.waitForFunction(async () => {
      const ready = await navigator.serviceWorker?.ready;
      return Boolean(ready?.active);
    });
    await offlinePage.waitForTimeout(1500);
    const cached = await cacheInventory(offlinePage);
    const needed = ['compiler.worker', 'runtime.worker', 'quickjs-capped', 'ScriptPlayground'];
    const missing = needed.filter((item) => !cached.some((url) => url.includes(item)));
    record('offline-cache-inventory', missing.length === 0 ? 'PASS' : 'FAIL', missing.length ? `missing ${missing.join(',')}` : `${cached.length} cached urls`);
    await offline.setOffline(true);
    const offlineBefore = offlineRequests.length;
    await offlinePage.reload({ waitUntil: 'domcontentloaded' });
    await openPlayground(offlinePage);
    await offlinePage.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(offlinePage, '1 + 2');
    const offlineJsStatus = await runAndWait(offlinePage);
    await offlinePage.getByRole('tab', { name: 'Result' }).click();
    const offlineJs = await outputText(offlinePage);
    record('offline-js', offlineJsStatus.startsWith('Completed') && offlineJs === '3' ? 'PASS' : 'FAIL', `${offlineJsStatus} | ${offlineJs}`);
    await offlinePage.getByRole('button', { name: 'TypeScript' }).click();
    await setEditor(offlinePage, 'const n: number = 7; n');
    const offlineTsStatus = await runAndWait(offlinePage);
    await offlinePage.getByRole('tab', { name: 'Result' }).click();
    const offlineTs = await outputText(offlinePage);
    record('offline-ts', offlineTsStatus.startsWith('Completed') && offlineTs === '7' ? 'PASS' : 'FAIL', `${offlineTsStatus} | ${offlineTs}`);
    const offlineRemote = localOnly(offlineRequests.slice(offlineBefore));
    record('offline-network', offlineRemote.length === 0 ? 'PASS' : 'FAIL', offlineRemote.slice(0, 8).join(' ') || `offline requests ${offlineRequests.length - offlineBefore}, all local or cache`);
    await offlinePage.screenshot({ path: resolve(evidence, 'playground-offline.png'), fullPage: true });
    await offline.close();

    const repeats = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const repeatPage = await repeats.newPage();
    await repeatPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await openPlayground(repeatPage);
    await repeatPage.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(repeatPage, '1 + 2');
    let repeatOk = 0;
    const seen = new Set<string>();
    const repeatStarted = Date.now();
    for (let i = 0; i < 100; i += 1) {
      const status = await runAndWait(repeatPage);
      await repeatPage.getByRole('tab', { name: 'Result' }).click();
      const value = await outputText(repeatPage);
      const generation = await repeatPage.locator('.script-status').getAttribute('data-generation');
      if (status.startsWith('Completed') && value === '3' && generation && !seen.has(generation)) {
        repeatOk += 1;
        seen.add(generation);
      }
    }
    record('repeat-runs', repeatOk === 100 && seen.size === 100 ? 'PASS' : 'FAIL', `${repeatOk}/100 fresh completions returned 3`, Date.now() - repeatStarted);
    await repeats.close();

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
    const mobilePage = await mobile.newPage();
    await mobilePage.goto(baseUrl, { waitUntil: 'networkidle' });
    await mobilePage.getByRole('button', { name: 'Project' }).waitFor();
    await openPlayground(mobilePage);
    await mobilePage.screenshot({ path: resolve(evidence, 'playground-mobile.png'), fullPage: true });
    await mobile.close();

    const light = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    const lightPage = await light.newPage();
    await lightPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await lightPage.getByRole('button', { name: 'Project' }).waitFor();
    const themeToggle = lightPage.getByRole('button', { name: /Switch to (light|dark) mode/ });
    if ((await lightPage.locator('html').getAttribute('data-theme')) !== 'light') {
      await themeToggle.click();
    }
    await openPlayground(lightPage);
    await lightPage.screenshot({ path: resolve(evidence, 'playground-light.png'), fullPage: true });
    await light.close();

    const pwa = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const pwaPage = await pwa.newPage();
    await pwaPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await pwaPage.waitForFunction(async () => {
      const ready = await navigator.serviceWorker?.ready;
      return Boolean(ready?.active);
    });
    const swPath = resolve(dist, 'sw.js');
    const originalSw = readFileSync(swPath, 'utf8');
    try {
      writeFileSync(swPath, `${originalSw}\n/* r1.2-update ${Date.now()} */\n`);
      await pwaPage.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        await registration?.update();
      });
      await pwaPage.getByRole('status', { name: 'Update available' }).waitFor({ timeout: 20_000 });
      await openPlayground(pwaPage);
      await pwaPage.getByRole('button', { name: 'JavaScript' }).click();
      await setEditor(pwaPage, '"pwa-draft-open"');
      await pwaPage.getByRole('button', { name: 'Update now' }).click();
      await pwaPage.waitForFunction(() => /Close Script Playground before updating/.test(document.body.innerText), undefined, { timeout: 5_000 });
      const openDraft = (await pwaPage.locator('.script-editor .cm-content').innerText()).trim();
      const openBlocked = await pwaPage.locator('body').innerText();
      record(
        'pwa-update-open',
        openDraft.includes('pwa-draft-open') && /Close Script Playground before updating/.test(openBlocked) ? 'PASS' : 'FAIL',
        `draft ${openDraft.slice(0, 80)} | ${/Close Script Playground before updating/.test(openBlocked) ? 'blocked' : 'not blocked'}`,
      );

      await setEditor(pwaPage, 'while (true) {}');
      await pwaPage.getByRole('button', { name: 'Run' }).click();
      await pwaPage.getByRole('button', { name: 'Stop' }).waitFor();
      await Bun.sleep(200);
      await pwaPage.getByRole('button', { name: 'Update now' }).click();
      await pwaPage.waitForFunction(() => /Stop the Script Playground run before updating/.test(document.body.innerText), undefined, { timeout: 5_000 });
      const runningStatus = (await pwaPage.locator('.script-status').textContent()) ?? '';
      await pwaPage.getByRole('button', { name: 'Stop' }).click();
      await pwaPage.waitForFunction(() => (document.querySelector('.script-status')?.textContent ?? '') === 'Stopped');
      const runningDraft = (await pwaPage.locator('.script-editor .cm-content').innerText()).trim();
      record(
        'pwa-update-running',
        /Stop the Script Playground run before updating/.test(await pwaPage.locator('body').innerText()) && runningDraft.includes('while (true)') && (runningStatus.startsWith('Runn') || runningStatus.startsWith('Compil'))
          ? 'PASS'
          : 'FAIL',
        `status ${runningStatus} | draft ${runningDraft.slice(0, 80)}`,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (!results.some((item) => item.id === 'pwa-update-open')) record('pwa-update-open', 'FAIL', detail);
      if (!results.some((item) => item.id === 'pwa-update-running')) record('pwa-update-running', 'FAIL', detail);
    } finally {
      writeFileSync(swPath, originalSw);
      await pwa.close();
    }

    const lock = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const lockPage = await lock.newPage();
    await lockPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await lockPage.getByRole('button', { name: 'Project' }).waitFor();
    await openPlayground(lockPage);
    await lockPage.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(lockPage, '"lock-loss-draft"');
    await lockPage.evaluate(() => {
      const channel = new BroadcastChannel('canvas-board');
      channel.postMessage({ type: 'saved', tabId: 'foreign-lock-loss', boardId: 'foreign-board', revision: 424242 });
      channel.close();
    });
    await lockPage.waitForFunction(() => /read-only|Another tab saved/i.test(document.body.innerText), undefined, { timeout: 8_000 });
    const lockSource = (await lockPage.locator('.script-editor .cm-content').innerText()).trim();
    const stored = await lockPage.evaluate(() => localStorage.getItem('raais-canvas-script-playground-v1') ?? '');
    await lockPage.reload({ waitUntil: 'networkidle' });
    await openPlayground(lockPage);
    const restoredLock = (await lockPage.locator('.script-editor .cm-content').innerText()).trim();
    record(
      'writer-lock-loss',
      lockSource.includes('lock-loss-draft') && stored.includes('lock-loss-draft') && restoredLock.includes('lock-loss-draft') ? 'PASS' : 'FAIL',
      `live ${lockSource.slice(0, 60)} | stored ${stored.includes('lock-loss-draft')} | restored ${restoredLock.slice(0, 60)}`,
    );
    await lock.close();

    const missingIds = expectedIds.filter((id) => !results.some((item) => item.id === id));
    if (missingIds.length) {
      record('expected-ids', 'FAIL', `missing ${missingIds.join(',')}`);
    }
    const failed = results.filter((item) => item.status === 'FAIL');
    writeFileSync(resolve(evidence, 'browser-results.json'), JSON.stringify({
      browser: browser.version(),
      url: baseUrl,
      chromePath,
      results,
    }, null, 2));
    if (failed.length) process.exitCode = 1;
  } finally {
    await browser?.close();
    preview.kill();
  }
}

await main();
