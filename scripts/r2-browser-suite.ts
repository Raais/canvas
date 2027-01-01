import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

const dist = resolve(import.meta.dirname, '../dist');
const evidence = resolve(import.meta.dirname, '../r2/evidence');
const defaultChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromePath = process.env.CHROME_PATH || (existsSync(defaultChrome) ? defaultChrome : '');
const baseUrl = 'http://127.0.0.1:4180/canvas/';

type CaseResult = { id: string; status: 'PASS' | 'FAIL' | 'NOT TESTED'; detail: string; ms?: number };
const results: CaseResult[] = [];
const expectedIds = [
  'create-script',
  'idle-no-workers',
  'js-normalize',
  'ts-filter',
  'ts-type-error',
  'invalid-input-saved',
  'language-switch',
  'dirty-run',
  'false-result',
  'stop-loop',
  'one-slot',
  'search-source',
  'search-skips-input',
  'reload-idle',
  'materialize-empty',
  'code-note-convert',
  'playground-still-works',
  'compact-run',
  'edit-clears-result',
  'no-remote-network',
  'offline-js',
  'offline-ts',
  'offline-cache-inventory',
  'readonly-tab',
  'pwa-update-dirty',
  'pwa-update-running',
  'many-scripts',
  'mobile-layout',
  'light-theme',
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

async function setEditor(page: Page, source: string): Promise<void> {
  const editor = page.locator('.script-editor .cm-content');
  await editor.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.insertText(source);
}

async function runAndWait(page: Page, timeout = 20_000): Promise<string> {
  const before = (await page.locator('.script-status').getAttribute('data-generation')) ?? '0';
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.waitForFunction((previous) => {
    const status = document.querySelector('.script-status');
    const generation = status?.getAttribute('data-generation') ?? '0';
    const text = status?.textContent ?? '';
    if (generation === previous) return false;
    return text.startsWith('Completed') || text.includes('Stopped') || (!text.startsWith('Compil') && !text.startsWith('Runn') && !text.includes('Idle'));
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

async function closeEditor(page: Page): Promise<void> {
  if (await page.getByRole('dialog', { name: 'Script Node' }).count() === 0) return;
  await page.getByRole('button', { name: 'Close script editor' }).click();
  if (await page.getByText('This script has unsaved changes.').count()) {
    await page.locator('.script-notice', { hasText: 'unsaved changes' }).getByRole('button', { name: 'Apply', exact: true }).click();
  }
  await page.getByRole('dialog', { name: 'Script Node' }).waitFor({ state: 'hidden' });
}

async function openScriptCard(page: Page, index = 0): Promise<void> {
  await page.locator('.script-note').nth(index).getByRole('button', { name: 'Edit script' }).click({ force: true });
  await page.getByRole('dialog', { name: 'Script Node' }).waitFor();
}

async function openFirstScript(page: Page): Promise<void> {
  await openScriptCard(page, 0);
}

async function placeScripts(page: Page, scripts: Array<Record<string, unknown>>): Promise<void> {
  const created = await page.evaluate(async (commands) => {
    const canvas = (window as unknown as { canvas?: { apply: (batch: unknown[]) => Promise<{ ok: boolean; error?: string }> } }).canvas;
    if (!canvas) return { ok: false, error: 'canvas api missing' };
    return canvas.apply(commands);
  }, scripts);
  if (!(created as { ok?: boolean }).ok) throw new Error(`could not place scripts: ${(created as { error?: string }).error ?? 'unknown'}`);
}

async function dedicatedWorkers(page: Page): Promise<number> {
  return page.workers().length;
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
    page.on('request', (request) => requests.push(request.url()));
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'New script' }).click();
    await page.locator('.script-note').waitFor();
    await page.screenshot({ path: resolve(evidence, 'script-card-dark.png'), fullPage: true });
    const idle = (await page.locator('.script-card-status').textContent()) ?? '';
    const badge = (await page.locator('.script-badge').textContent()) ?? '';
    record('create-script', idle.includes('Idle') && badge === 'JavaScript' ? 'PASS' : 'FAIL', `${badge} | ${idle}`);
    record('idle-no-workers', (await dedicatedWorkers(page)) === 0 ? 'PASS' : 'FAIL', `workers ${await dedicatedWorkers(page)}`);

    await openFirstScript(page);
    await page.locator('.script-name').fill('Normalize URLs');
    await setEditor(page, 'const normalized = input.map(s => decodeURIComponent(s).toLowerCase());\nconsole.log("Items", normalized.length);\n[...new Set(normalized)].sort()');
    await page.locator('#script-input').fill('["%68ello", "%77orld", "hello"]');
    const jsStatus = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const jsOut = await outputText(page);
    await page.getByRole('tab', { name: 'Console' }).click();
    const jsConsole = await outputText(page);
    record('js-normalize', jsStatus.startsWith('Completed') && jsOut.includes('hello') && jsOut.includes('world') && jsConsole.includes('Items') ? 'PASS' : 'FAIL', `${jsStatus} | ${jsOut.slice(0, 80)} | ${jsConsole.slice(0, 80)}`);

    await page.getByRole('button', { name: 'TypeScript' }).click();
    await page.locator('.script-name').fill('Filter services');
    await setEditor(page, 'interface Service { name: string; healthy: boolean }\nconst services = input as Service[];\nservices.filter(s => !s.healthy).map(s => s.name)');
    await page.locator('#script-input').fill('[{"name":"api","healthy":true},{"name":"db","healthy":false}]');
    const tsStatus = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const tsOut = await outputText(page);
    record('ts-filter', tsStatus.startsWith('Completed') && tsOut.includes('db') && !tsOut.includes('api') ? 'PASS' : 'FAIL', `${tsStatus} | ${tsOut.slice(0, 120)}`);

    await setEditor(page, "const n: number = 'text';");
    const diagStatus = await runAndWait(page);
    await page.getByRole('tab', { name: 'Problems' }).click();
    const problems = await outputText(page);
    record('ts-type-error', problems.includes("Type 'string' is not assignable to type 'number'.") && !diagStatus.startsWith('Completed') ? 'PASS' : 'FAIL', `${diagStatus} | ${problems.slice(0, 180)}`);

    await setEditor(page, 'interface Service { name: string; healthy: boolean }\nconst services = input as Service[];\nservices.filter(s => !s.healthy).map(s => s.name)');
    await page.locator('#script-input').fill('{nope');
    const runDisabled = await page.getByRole('button', { name: 'Run', exact: true }).isDisabled();
    const invalidHelp = (await page.locator('.script-help').nth(1).textContent()) ?? '';
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await closeEditor(page);
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.script-note').waitFor();
    await openFirstScript(page);
    const restoredInput = await page.locator('#script-input').inputValue();
    record('invalid-input-saved', restoredInput === '{nope' && runDisabled && /JSON|input/i.test(invalidHelp) ? 'PASS' : 'FAIL', `${restoredInput} | disabled ${runDisabled} | ${invalidHelp}`);

    const beforeLang = await page.locator('.script-editor .cm-content').innerText();
    await page.getByRole('button', { name: 'JavaScript' }).click();
    const afterLang = await page.locator('.script-editor .cm-content').innerText();
    record('language-switch', beforeLang === afterLang ? 'PASS' : 'FAIL', afterLang.slice(0, 80));

    await page.locator('#script-input').fill('null');
    await setEditor(page, 'false');
    const dirtyStatus = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const dirtyOut = await outputText(page);
    record('dirty-run', dirtyStatus.startsWith('Completed') && dirtyOut.includes('false') ? 'PASS' : 'FAIL', `${dirtyStatus} | ${dirtyOut.slice(0, 80)}`);
    record('false-result', dirtyOut.includes('false') ? 'PASS' : 'FAIL', dirtyOut.slice(0, 80));

    await setEditor(page, 'while (true) {}');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.getByRole('button', { name: 'Stop', exact: true }).waitFor();
    const stopStarted = Date.now();
    await Bun.sleep(200);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForFunction(() => /Stopped/.test(document.querySelector('.script-status')?.textContent ?? ''), undefined, { timeout: 8_000 });
    const stopMs = Date.now() - stopStarted;
    await setEditor(page, '1+1');
    const recovered = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const recoveredOut = await outputText(page);
    record('stop-loop', recovered.startsWith('Completed') && recoveredOut === '2' ? 'PASS' : 'FAIL', `${recovered} | ${recoveredOut} | stop ${stopMs} ms`, stopMs);

    await closeEditor(page);
    await placeScripts(page, [{ command: 'create_script', x: 420, y: 80, title: 'Second', source: 'input', inputText: 'null' }]);
    await page.locator('.script-note').nth(1).waitFor();
    await openScriptCard(page, 0);
    await setEditor(page, 'while (true) {}');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await closeEditor(page);
    await page.locator('.script-note').first().getByRole('button', { name: 'Run script' }).click({ force: true });
    await page.locator('.script-note').first().getByRole('button', { name: 'Stop script' }).waitFor();
    await page.locator('.script-note').nth(1).getByRole('button', { name: 'Run script' }).click({ force: true });
    await page.waitForFunction(() => /already running|Stop it first/i.test(document.body.innerText), undefined, { timeout: 5_000 }).catch(() => undefined);
    const busyText = await page.locator('body').innerText();
    const stopButtons = await page.getByRole('button', { name: 'Stop script' }).count();
    record('one-slot', /already running|Stop it first/i.test(busyText) && stopButtons === 1 ? 'PASS' : 'FAIL', `stops ${stopButtons} | ${busyText.slice(0, 160)}`);
    if (stopButtons) await page.getByRole('button', { name: 'Stop script' }).click({ force: true });

    await openFirstScript(page);
    await setEditor(page, 'decodeURIComponent');
    await page.locator('#script-input').fill('"secret-token-r2"');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await closeEditor(page);
    await page.getByRole('button', { name: 'Search' }).click();
    await page.locator('.search-palette input').fill('decodeURIComponent');
    await page.waitForFunction(() => /decodeURIComponent|Filter services|No matches/.test(document.querySelector('#search-results')?.textContent ?? ''), undefined, { timeout: 8_000 }).catch(() => undefined);
    const searchHit = (await page.locator('#search-results').innerText()) ?? '';
    record('search-source', /decodeURIComponent|Filter services/.test(searchHit) ? 'PASS' : 'FAIL', searchHit.slice(0, 140));
    await page.locator('.search-palette input').fill('secret-token-r2');
    await page.waitForFunction(() => /No matches/.test(document.querySelector('#search-results')?.textContent ?? ''), undefined, { timeout: 5_000 }).catch(() => undefined);
    const secretSearch = (await page.locator('#search-results').innerText()) ?? '';
    record('search-skips-input', /No matches/.test(secretSearch) ? 'PASS' : 'FAIL', secretSearch.slice(0, 140));
    await page.keyboard.press('Escape');

    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.script-note').first().waitFor();
    const reloaded = (await page.locator('.script-card-status').first().textContent()) ?? '';
    record('reload-idle', reloaded.includes('Idle') && !reloaded.includes('Completed') ? 'PASS' : 'FAIL', reloaded);

    await openFirstScript(page);
    await page.locator('#script-input').fill('null');
    await setEditor(page, '""');
    const emptyStatus = await runAndWait(page);
    await page.getByRole('button', { name: 'Create result note' }).click();
    await closeEditor(page);
    const emptyNotes = await page.locator('.text-note:not(.script-note)').count();
    record('materialize-empty', emptyStatus.startsWith('Completed') && emptyNotes >= 1 ? 'PASS' : 'FAIL', `${emptyStatus} | notes ${emptyNotes}`);

    await page.getByRole('button', { name: 'New note' }).click();
    await page.keyboard.insertText('input + 3');
    await page.keyboard.press('Escape');
    await page.locator('.text-note:not(.script-note)').last().click();
    await page.getByRole('button', { name: 'Code mode' }).click();
    await page.getByLabel('Code language').selectOption('javascript');
    const original = await page.locator('.text-note:not(.script-note)').last().innerText();
    await page.getByRole('button', { name: 'Create Script from Code Note' }).click();
    const scripts = await page.locator('.script-note').count();
    const kept = await page.locator('.text-note:not(.script-note)').filter({ hasText: 'input + 3' }).count();
    record('code-note-convert', scripts >= 3 && kept >= 1 && original.includes('input + 3') ? 'PASS' : 'FAIL', `scripts ${scripts} | originals ${kept} | note ${original.slice(0, 40)}`);

    await page.locator('.script-note').nth(1).getByRole('button', { name: 'Run script' }).click({ force: true });
    await page.waitForFunction(() => (document.querySelectorAll('.script-card-status')[1]?.textContent ?? '').startsWith('success'), undefined, { timeout: 15_000 }).catch(() => undefined);
    const compact = (await page.locator('.script-card-status').nth(1).textContent()) ?? '';
    record('compact-run', compact.startsWith('success') ? 'PASS' : 'FAIL', compact);

    await openScriptCard(page, 1);
    await page.getByRole('dialog', { name: 'Script Node' }).waitFor();
    await setEditor(page, '2+2');
    const stale = await page.getByRole('button', { name: 'Create result note' }).isDisabled();
    const staleOut = await outputText(page);
    record('edit-clears-result', stale && /Run the script/.test(staleOut) ? 'PASS' : 'FAIL', `disabled ${stale} | ${staleOut.slice(0, 80)}`);
    await closeEditor(page);

    await page.getByRole('button', { name: 'Project' }).click();
    await page.getByRole('button', { name: 'Script Playground' }).click();
    await page.getByRole('dialog', { name: 'Script Playground', exact: true }).waitFor();
    await page.getByRole('button', { name: 'JavaScript' }).click();
    await setEditor(page, '40+2');
    await page.locator('#script-input').fill('null');
    const playground = await runAndWait(page);
    await page.getByRole('tab', { name: 'Result' }).click();
    const playgroundOut = await outputText(page);
    record('playground-still-works', playground.startsWith('Completed') && playgroundOut === '42' ? 'PASS' : 'FAIL', `${playground} | ${playgroundOut}`);
    await page.getByRole('button', { name: 'Close Script Playground' }).click();

    const remote = localOnly(requests);
    record('no-remote-network', remote.length === 0 ? 'PASS' : 'FAIL', remote.slice(0, 8).join(' | ') || 'local only');
    await context.close();

    const offline = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const offlinePage = await offline.newPage();
    await offlinePage.goto(baseUrl, { waitUntil: 'networkidle' });
    await offlinePage.waitForFunction(async () => Boolean((await navigator.serviceWorker?.ready)?.active));
    await offlinePage.waitForTimeout(1500);
    const cached = await cacheInventory(offlinePage);
    const needed = ['compiler.worker', 'runtime.worker', 'quickjs-capped', 'ScriptPlayground', 'ScriptWorkbench', 'ScriptNodeEditor'];
    const missing = needed.filter((item) => !cached.some((url) => url.includes(item)));
    record('offline-cache-inventory', missing.length === 0 ? 'PASS' : 'FAIL', missing.length ? `missing ${missing.join(',')}` : `${cached.length} cached urls`);
    await offline.setOffline(true);
    await offlinePage.reload({ waitUntil: 'domcontentloaded' });
    await offlinePage.getByRole('button', { name: 'New script' }).click();
    await offlinePage.locator('.script-note').waitFor();
    await openFirstScript(offlinePage);
    await setEditor(offlinePage, '1 + 2');
    await offlinePage.locator('#script-input').fill('null');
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
    await offlinePage.screenshot({ path: resolve(evidence, 'script-offline.png'), fullPage: true });
    await offline.close();

    const reader = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const writerPage = await reader.newPage();
    await writerPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await writerPage.getByRole('button', { name: 'New script' }).click();
    await writerPage.locator('.script-note').waitFor();
    const readerPage = await reader.newPage();
    await readerPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await readerPage.waitForFunction(() => /another tab|Reload before editing|read-only/i.test(document.body.innerText), undefined, { timeout: 8_000 }).catch(() => undefined);
    const readOnlyBanner = await readerPage.locator('body').innerText();
    const newDisabled = await readerPage.getByRole('button', { name: 'New script' }).isDisabled();
    await readerPage.locator('.script-note').first().getByRole('button', { name: 'Edit script' }).click({ force: true });
    await readerPage.getByRole('dialog', { name: 'Script Node' }).waitFor();
    const runDisabledReader = await readerPage.getByRole('button', { name: 'Run', exact: true }).isDisabled();
    const applyDisabled = await readerPage.getByRole('button', { name: 'Apply', exact: true }).isDisabled();
    record(
      'readonly-tab',
      (/another tab|read-only|Reload before editing/i.test(readOnlyBanner) || newDisabled) && runDisabledReader && applyDisabled ? 'PASS' : 'FAIL',
      `banner ${/read-only|another tab/i.test(readOnlyBanner)} new disabled ${newDisabled} run ${runDisabledReader} apply ${applyDisabled}`,
    );
    await reader.close();

    const pwa = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const pwaPage = await pwa.newPage();
    await pwaPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await pwaPage.waitForFunction(async () => Boolean((await navigator.serviceWorker?.ready)?.active));
    const swPath = resolve(dist, 'sw.js');
    const originalSw = readFileSync(swPath, 'utf8');
    try {
      writeFileSync(swPath, `${originalSw}\n/* r2-update ${Date.now()} */\n`);
      await pwaPage.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        await registration?.update();
      });
      await pwaPage.getByRole('status', { name: 'Update available' }).waitFor({ timeout: 20_000 });
      await pwaPage.getByRole('button', { name: 'New script' }).click();
      await openFirstScript(pwaPage);
      await setEditor(pwaPage, '"dirty-script"');
      await pwaPage.getByRole('button', { name: 'Update now' }).click();
      await pwaPage.waitForFunction(() => /Apply or discard the script edit|Close the script editor/.test(document.body.innerText), undefined, { timeout: 5_000 });
      const dirtyDraft = (await pwaPage.locator('.script-editor .cm-content').innerText()).trim();
      record('pwa-update-dirty', dirtyDraft.includes('dirty-script') && /Apply or discard the script edit|Close the script editor/.test(await pwaPage.locator('body').innerText()) ? 'PASS' : 'FAIL', dirtyDraft.slice(0, 80));

      await pwaPage.locator('#script-input').fill('null');
      await setEditor(pwaPage, 'while (true) {}');
      await pwaPage.getByRole('button', { name: 'Run', exact: true }).click();
      await pwaPage.getByRole('button', { name: 'Stop', exact: true }).waitFor();
      await Bun.sleep(200);
      await pwaPage.getByRole('button', { name: 'Update now' }).click();
      await pwaPage.waitForFunction(() => /Stop the running script/.test(document.body.innerText), undefined, { timeout: 5_000 });
      const runningStatus = (await pwaPage.locator('.script-status').textContent()) ?? '';
      await pwaPage.getByRole('button', { name: 'Stop', exact: true }).click();
      record(
        'pwa-update-running',
        /Stop the running script/.test(await pwaPage.locator('body').innerText()) && (runningStatus.startsWith('Runn') || runningStatus.startsWith('Compil') || runningStatus.includes('Unsaved'))
          ? 'PASS'
          : 'FAIL',
        runningStatus,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (!results.some((item) => item.id === 'pwa-update-dirty')) record('pwa-update-dirty', 'FAIL', detail);
      if (!results.some((item) => item.id === 'pwa-update-running')) record('pwa-update-running', 'FAIL', detail);
    } finally {
      writeFileSync(swPath, originalSw);
      await pwa.close();
    }

    const many = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const manyPage = await many.newPage();
    await manyPage.goto(baseUrl, { waitUntil: 'networkidle' });
    const created = await manyPage.evaluate(async () => {
      const canvas = (window as unknown as { canvas?: { apply: (commands: unknown[]) => Promise<{ ok: boolean; error?: string }> } }).canvas;
      if (!canvas) return { ok: false, error: 'canvas api missing' };
      const commands = Array.from({ length: 100 }, (_, index) => ({
        command: 'create_script',
        x: (index % 10) * 340,
        y: Math.floor(index / 10) * 240,
        title: `S${index}`,
        source: index === 0 ? 'while (true) {}' : 'input',
        inputText: 'null',
      }));
      return canvas.apply(commands);
    });
    const boardCount = await manyPage.evaluate(() => {
      const canvas = (window as unknown as { canvas?: { getBoard: () => { nodes: Array<{ kind: string }> } } }).canvas;
      return canvas?.getBoard().nodes.filter((node) => node.kind === 'script').length ?? 0;
    });
    await manyPage.keyboard.press('z');
    await manyPage.locator('.script-note').first().waitFor({ timeout: 10_000 });
    const visibleCards = await manyPage.locator('.script-note').count();
    const editorsBefore = await manyPage.locator('.script-editor').count();
    const workersBefore = await dedicatedWorkers(manyPage);
    await manyPage.locator('.script-note').first().getByRole('button', { name: 'Run script' }).click({ force: true });
    await manyPage.getByRole('button', { name: 'Stop script' }).first().waitFor({ timeout: 10_000 });
    const panStarted = Date.now();
    await manyPage.mouse.move(640, 400);
    await manyPage.mouse.down();
    await manyPage.mouse.move(520, 340, { steps: 8 });
    await manyPage.mouse.up();
    const panMs = Date.now() - panStarted;
    await manyPage.getByRole('button', { name: 'Stop script' }).first().click({ force: true });
    await manyPage.locator('.script-note').nth(1).getByRole('button', { name: 'Edit script' }).click({ force: true });
    await manyPage.getByRole('dialog', { name: 'Script Node' }).waitFor();
    const editorsOpen = await manyPage.locator('.script-editor').count();
    record(
      'many-scripts',
      Boolean((created as { ok?: boolean }).ok) && boardCount >= 100 && visibleCards >= 1 && editorsBefore === 0 && editorsOpen === 1 && panMs < 2_000
        ? 'PASS'
        : 'FAIL',
      `created ${(created as { ok?: boolean; error?: string }).ok} board ${boardCount} visible ${visibleCards} editors ${editorsBefore}/${editorsOpen} workers ${workersBefore} pan ${panMs} ms`,
      panMs,
    );
    await many.close();

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
    const mobilePage = await mobile.newPage();
    await mobilePage.goto(baseUrl, { waitUntil: 'networkidle' });
    await mobilePage.getByRole('button', { name: 'New script' }).click();
    await mobilePage.locator('.script-note').waitFor();
    await mobilePage.locator('.script-note').getByRole('button', { name: 'Edit script' }).click({ force: true });
    await mobilePage.getByRole('dialog', { name: 'Script Node' }).waitFor();
    await mobilePage.screenshot({ path: resolve(evidence, 'script-mobile.png'), fullPage: true });
    record('mobile-layout', await mobilePage.getByRole('button', { name: 'Run', exact: true }).count() === 1 ? 'PASS' : 'FAIL', 'script editor opened at 390x844');
    await mobile.close();

    const light = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    const lightPage = await light.newPage();
    await lightPage.goto(baseUrl, { waitUntil: 'networkidle' });
    const themeToggle = lightPage.getByRole('button', { name: /Switch to (light|dark) mode/ });
    if ((await lightPage.locator('html').getAttribute('data-theme')) !== 'light') await themeToggle.click();
    await lightPage.getByRole('button', { name: 'New script' }).click();
    await lightPage.locator('.script-note').waitFor();
    await lightPage.screenshot({ path: resolve(evidence, 'script-light.png'), fullPage: true });
    record('light-theme', (await lightPage.locator('.script-note').count()) === 1 ? 'PASS' : 'FAIL', 'script card rendered in light theme');
    await light.close();

    const missingIds = expectedIds.filter((id) => !results.some((item) => item.id === id));
    if (missingIds.length) record('expected-ids', 'FAIL', `missing ${missingIds.join(',')}`);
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
