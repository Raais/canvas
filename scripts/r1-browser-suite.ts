import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
  'repeat-runs',
  'no-remote-network',
  'wasm-request',
  'board-note-smoke',
  'reload-draft',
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
  await page.getByRole('button', { name: 'Run' }).click();
  await page.waitForFunction(() => {
    const status = document.querySelector('.script-status')?.textContent ?? '';
    return status.startsWith('Completed') || status === 'Stopped' || (!status.startsWith('Compil') && !status.startsWith('Runn') && status !== 'Idle');
  }, undefined, { timeout });
  return (await page.locator('.script-status').textContent()) ?? '';
}

async function outputText(page: Page): Promise<string> {
  return (await page.locator('.script-output').innerText()) ?? '';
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
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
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
    await runAndWait(page);
    const tsOut = await outputText(page);
    const tsConsole = await page.getByRole('tab', { name: 'Console' }).click().then(() => outputText(page));
    if (tsOut.includes('Alex') && tsConsole.includes('Total:') && tsConsole.includes('2')) {
      record('ts-example', 'PASS', tsOut.replace(/\s+/g, ' ').slice(0, 180), Date.now() - startedTs);
    } else {
      record('ts-example', 'FAIL', `${tsOut} | ${tsConsole}`, Date.now() - startedTs);
    }

    await page.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(page, '1 + 2');
    const startedJs = Date.now();
    await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const jsOut = await outputText(page);
    record('js-arith', jsOut.includes('3') ? 'PASS' : 'FAIL', jsOut.replace(/\s+/g, ' ').slice(0, 180), Date.now() - startedJs);

    await page.getByRole('button', { name: 'TypeScript' }).click();
    await setEditor(page, "const n: number = 'text';");
    const startedDiag = Date.now();
    await runAndWait(page);
    const problems = await page.getByRole('tab', { name: 'Problems' }).click().then(() => outputText(page));
    record('ts-diagnostic', /not assignable|string/i.test(problems) ? 'PASS' : 'FAIL', problems.replace(/\s+/g, ' ').slice(0, 220), Date.now() - startedDiag);

    await page.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(page, 'import fs from "fs"; 1');
    const startedImport = Date.now();
    await runAndWait(page);
    const importStatus = (await page.locator('.script-status').textContent()) ?? '';
    record('js-import-denied', /import|export|not available/i.test(importStatus) ? 'PASS' : 'FAIL', importStatus, Date.now() - startedImport);

    await setEditor(page, 'while (true) {}');
    await page.getByRole('button', { name: 'Run' }).click();
    await page.getByRole('button', { name: 'Stop' }).waitFor();
    const startedStop = Date.now();
    await Bun.sleep(300);
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.waitForFunction(() => (document.querySelector('.script-status')?.textContent ?? '') === 'Stopped');
    await setEditor(page, '42');
    await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const recovered = await outputText(page);
    record('stop-loop', recovered.includes('42') ? 'PASS' : 'FAIL', recovered.replace(/\s+/g, ' ').slice(0, 180), Date.now() - startedStop);

    await page.locator('#script-input').fill('{');
    await page.getByRole('button', { name: 'Run' }).click();
    const notice = (await page.locator('.script-notice').textContent()) ?? '';
    record('invalid-input', /JSON/i.test(notice) ? 'PASS' : 'FAIL', notice);

    await page.locator('#script-input').fill('null');
    await setEditor(page, '"draft-persist"');
    await page.getByRole('button', { name: 'Close Script Playground' }).click();
    await page.reload({ waitUntil: 'networkidle' });
    await openPlayground(page);
    const restored = await page.locator('.script-editor .cm-content').innerText();
    record('reload-draft', restored.includes('draft-persist') ? 'PASS' : 'FAIL', restored.slice(0, 120));
    await page.getByRole('button', { name: 'Close Script Playground' }).click();

    await page.getByRole('button', { name: 'New note' }).click();
    const noteVisible = await page.locator('.text-note').count();
    record('board-note-smoke', noteVisible > 0 ? 'PASS' : 'FAIL', `text notes ${noteVisible}`);

    const remote = requests.filter((url) => !url.startsWith('http://127.0.0.1:4180/') && !url.startsWith('blob:') && !url.startsWith('data:'));
    record('no-remote-network', remote.length === 0 ? 'PASS' : 'FAIL', remote.slice(0, 8).join(' ') || 'only local app requests');
    const wasm = requests.find((url) => url.includes('quickjs-capped') && url.endsWith('.wasm'));
    record('wasm-request', wasm ? 'PASS' : 'FAIL', wasm ?? 'hashed runtime wasm was not requested');

    await context.close();

    const offline = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const offlinePage = await offline.newPage();
    await offlinePage.goto(baseUrl, { waitUntil: 'networkidle' });
    await offlinePage.waitForFunction(async () => {
      const ready = await navigator.serviceWorker?.ready;
      return Boolean(ready?.active);
    });
    await offlinePage.waitForTimeout(1500);
    await offline.setOffline(true);
    await offlinePage.reload({ waitUntil: 'domcontentloaded' });
    await openPlayground(offlinePage);
    await offlinePage.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(offlinePage, '1 + 2');
    await runAndWait(offlinePage);
    await offlinePage.getByRole('tab', { name: 'Result' }).click();
    const offlineJs = await outputText(offlinePage);
    record('offline-js', offlineJs.includes('3') ? 'PASS' : 'FAIL', offlineJs.replace(/\s+/g, ' ').slice(0, 180));
    await offlinePage.getByRole('button', { name: 'TypeScript' }).click();
    await setEditor(offlinePage, 'const n: number = 7; n');
    await runAndWait(offlinePage);
    const offlineTs = await outputText(offlinePage);
    record('offline-ts', offlineTs.includes('7') ? 'PASS' : 'FAIL', offlineTs.replace(/\s+/g, ' ').slice(0, 180));
    await offlinePage.screenshot({ path: resolve(evidence, 'playground-offline.png'), fullPage: true });
    await offline.close();

    const repeats = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const repeatPage = await repeats.newPage();
    await repeatPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await openPlayground(repeatPage);
    await repeatPage.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(repeatPage, '1 + 2');
    let repeatOk = 0;
    const repeatStarted = Date.now();
    for (let i = 0; i < 100; i += 1) {
      await runAndWait(repeatPage);
      await repeatPage.getByRole('tab', { name: 'Result' }).click();
      if ((await outputText(repeatPage)).includes('3')) repeatOk += 1;
    }
    record('repeat-runs', repeatOk === 100 ? 'PASS' : 'FAIL', `${repeatOk}/100 runs returned 3`, Date.now() - repeatStarted);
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

    const missing = expectedIds.filter((id) => !results.some((item) => item.id === id));
    if (missing.length) {
      record('expected-ids', 'FAIL', `missing ${missing.join(',')}`);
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
