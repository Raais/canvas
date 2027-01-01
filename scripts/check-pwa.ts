import { readdir, stat } from 'node:fs/promises';
import { inspectWasm } from '../src/script-runtime/inspect-wasm';
import {
  CAPPED_WASM_MAX_PAGES,
  CAPPED_WASM_RAW_BYTES,
  CAPPED_WASM_SHA256,
  EXPECTED_WASM_IMPORTS,
} from '../src/script-runtime/limits';

const ORDINARY_ASSET_LIMIT = 3 * 1024 * 1024;
const COMPILER_WORKER_LIMIT = 5 * 1024 * 1024;
const PRECACHE_LIMIT = 12 * 1024 * 1024;

const manifest = await Bun.file('dist/manifest.webmanifest').json() as {
  name: string;
  short_name: string;
  id: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: Array<{ src: string; sizes: string; purpose: string }>;
};
const html = await Bun.file('dist/index.html').text();
const worker = await Bun.file('dist/sw.js').text();
const problems: string[] = [];

function expect(condition: boolean, message: string) {
  if (!condition) problems.push(message);
}

expect(manifest.name === 'canvas' && manifest.short_name === 'canvas', 'manifest name');
expect(manifest.id === '/canvas/', 'manifest id');
expect(manifest.start_url === '/canvas/' || manifest.start_url.endsWith('/canvas/'), `start ${manifest.start_url}`);
expect(manifest.scope === '/canvas/' || manifest.scope.endsWith('/canvas/'), `scope ${manifest.scope}`);
expect(manifest.display === 'standalone', 'display');
expect(manifest.theme_color === '#14171b' && manifest.background_color === '#14171b', 'colors');
expect(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.purpose.includes('any')), '192 icon');
expect(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose.includes('any') && icon.src.includes('app-512')), '512 icon');
expect(manifest.icons.some((icon) => icon.purpose.includes('maskable') && icon.src.includes('app-maskable-512')), 'maskable icon');
expect(!html.includes('href="/favicon.ico"'), 'favicon stays under the canvas base');
expect(html.includes('/canvas/favicon.ico'), 'favicon href');
expect(html.includes('manifest.webmanifest'), 'manifest link');
expect(worker.includes('DitherAtlasLayer'), 'atlas chunk precached');
expect(worker.includes('TopographicContoursLayer'), 'contours chunk precached');
expect(worker.includes('.woff2'), 'font precached');
expect(worker.includes('.css'), 'css precached');
expect(worker.includes('index.html'), 'shell precached');
expect(worker.includes('app-maskable-512.png'), 'maskable icon precached');
expect(!await Bun.file('dist/site.webmanifest').exists(), 'placeholder site.webmanifest absent');
expect(!await Bun.file('dist/manifest.json').exists(), 'placeholder manifest.json absent');
expect(worker.includes('SKIP_WAITING') && worker.includes('skipWaiting()'), 'update waits for an explicit message');
expect(!worker.includes('self.skipWaiting()') || worker.includes('SKIP_WAITING'), 'skipWaiting is not unconditional');

const assets = (await readdir('dist/assets')).map((name) => `dist/assets/${name}`);
const optimizerName = assets.find((name) => name.includes('image-optimizer.worker') && name.endsWith('.js'));
expect(Boolean(optimizerName), 'optimizer worker emitted');
if (optimizerName) {
  const optimizer = await Bun.file(optimizerName).text();
  expect(optimizer.includes('image/webp'), 'worker encodes webp');
  expect(worker.includes(optimizerName.slice(optimizerName.lastIndexOf('/') + 1)), 'optimizer worker precached');
  expect(!optimizer.includes('.wasm'), 'worker has no wasm payload');
}
const mainName = assets.find((name) => name.includes('/index-') && name.endsWith('.js'));
if (mainName) {
  const main = await Bun.file(mainName).text();
  expect(!main.includes('convertToBlob'), 'webp encoder stays out of the main bundle');
}
const wasmAssets = assets.filter((name) => name.endsWith('.wasm'));
expect(wasmAssets.length === 1, `exactly one runtime wasm asset, found ${wasmAssets.length}`);
const runtimeWasm = wasmAssets[0];
if (runtimeWasm) {
  const inspected = inspectWasm(runtimeWasm, runtimeWasm);
  expect(inspected.sha256 === CAPPED_WASM_SHA256, 'runtime wasm hash matches the pinned artifact');
  expect(inspected.raw === CAPPED_WASM_RAW_BYTES, 'runtime wasm size matches the pinned artifact');
  expect(inspected.memories.length === 1 && inspected.memories[0]?.kind === 'defined' && inspected.memories[0]?.max === CAPPED_WASM_MAX_PAGES, 'runtime wasm declares a 128 MiB maximum');
  expect(inspected.imports.map((item) => `${item.module}.${item.name}`).join(',') === EXPECTED_WASM_IMPORTS.join(','), 'runtime wasm import list matches the pin');
  expect(worker.includes(runtimeWasm.slice(runtimeWasm.lastIndexOf('/') + 1)), 'runtime wasm precached');
}
expect(!assets.some((name) => /emscripten|quickjs-ng-wasmfile|quickjs-eval/i.test(name)), 'no experimental engine assets');
expect(await Bun.file('dist/pdfjs/wasm/jbig2.wasm').exists(), 'pdf.js jbig2 wasm copied');
expect(await Bun.file('dist/pdfjs/wasm/openjpeg.wasm').exists(), 'pdf.js openjpeg wasm copied');
expect(await Bun.file('dist/pdfjs/wasm/qcms_bg.wasm').exists(), 'pdf.js qcms wasm copied');
expect(!await Bun.file('dist/pdfjs/wasm/quickjs-eval.wasm').exists(), 'pdf.js eval wasm is not shipped');
const pdfWorker = assets.find((name) => name.includes('pdf.worker') && (name.endsWith('.mjs') || name.endsWith('.js')));
expect(Boolean(pdfWorker), 'pdf.js worker emitted');
if (pdfWorker) expect(worker.includes(pdfWorker.slice(pdfWorker.lastIndexOf('/') + 1)), 'pdf.js worker precached');
expect(worker.includes('.bcmap'), 'pdf.js cmaps precached');
expect(worker.includes('.wasm'), 'pdf.js wasm precached');
const viewerName = assets.find((name) => name.includes('PdfViewer-') && name.endsWith('.js'));
expect(Boolean(viewerName), 'pdf viewer chunk emitted');
if (viewerName) expect(worker.includes(viewerName.slice(viewerName.lastIndexOf('/') + 1)), 'pdf viewer chunk precached');
if (mainName) {
  const mainJs = await Bun.file(mainName).text();
  expect(!mainJs.includes('pdf.worker.min.mjs'), 'pdf.js worker stays out of the main bundle');
  expect(!mainJs.includes('quickjs-eval'), 'pdf eval runtime stays out of the main bundle');
  expect(!mainJs.includes('createProgram'), 'typescript compiler stays out of the main bundle');
  expect(!mainJs.includes('quickjs-wasi'), 'runtime engine stays out of the main bundle');
  expect(!mainJs.includes('run-memory-cap-test'), 'test-only heap override stays out of the main bundle');
}
const compilerWorker = assets.find((name) => name.includes('compiler.worker') && name.endsWith('.js'));
expect(Boolean(compilerWorker), 'compiler worker emitted');
if (compilerWorker) {
  const compilerBytes = (await stat(compilerWorker)).size;
  expect(compilerBytes <= COMPILER_WORKER_LIMIT, `compiler worker ${compilerBytes} exceeds 5 MiB`);
  expect(worker.includes(compilerWorker.slice(compilerWorker.lastIndexOf('/') + 1)), 'compiler worker precached');
}
const runtimeWorker = assets.find((name) => name.includes('runtime.worker') && name.endsWith('.js'));
expect(Boolean(runtimeWorker), 'runtime worker emitted');
if (runtimeWorker) {
  const runtimeSource = await Bun.file(runtimeWorker).text();
  expect(!runtimeSource.includes('run-memory-cap-test'), 'runtime worker has no heap override');
  expect(!runtimeSource.includes('quickjs-emscripten'), 'runtime worker has no experimental engine');
  expect(worker.includes(runtimeWorker.slice(runtimeWorker.lastIndexOf('/') + 1)), 'runtime worker precached');
}
const playgroundChunk = assets.find((name) => name.includes('ScriptPlayground') && name.endsWith('.js'));
expect(Boolean(playgroundChunk), 'playground chunk emitted');
if (playgroundChunk) expect(worker.includes(playgroundChunk.slice(playgroundChunk.lastIndexOf('/') + 1)), 'playground chunk precached');
const workbenchChunk = assets.find((name) => name.includes('ScriptWorkbench') && name.endsWith('.js'));
expect(Boolean(workbenchChunk), 'shared script editor chunk emitted');
if (workbenchChunk) expect(worker.includes(workbenchChunk.slice(workbenchChunk.lastIndexOf('/') + 1)), 'shared script editor chunk precached');
const scriptEditorChunk = assets.find((name) => name.includes('ScriptNodeEditor') && name.endsWith('.js'));
expect(Boolean(scriptEditorChunk), 'script node editor chunk emitted');
if (scriptEditorChunk) expect(worker.includes(scriptEditorChunk.slice(scriptEditorChunk.lastIndexOf('/') + 1)), 'script node editor chunk precached');

for (const name of assets) {
  const size = (await stat(name)).size;
  const compiler = Boolean(compilerWorker && name === compilerWorker);
  if (compiler) expect(size <= COMPILER_WORKER_LIMIT, `${name} exceeds the compiler worker budget`);
  else expect(size <= ORDINARY_ASSET_LIMIT, `${name} exceeds the 3 MiB asset budget`);
}

const precacheUrls = [...worker.matchAll(/url:"([^"]+)"/g)].map((match) => match[1]!);
const precacheFiles = new Set<string>();
let precacheBytes = 0;
for (const url of precacheUrls) {
  const relative = url.replace(/^\/canvas\//, '').replace(/^\.\//, '');
  const path = relative === '' || relative === 'index.html' ? 'dist/index.html' : `dist/${relative}`;
  if (precacheFiles.has(path)) continue;
  precacheFiles.add(path);
  try {
    precacheBytes += (await stat(path)).size;
  } catch {
    problems.push(`precache file missing: ${path}`);
  }
}
expect(precacheBytes <= PRECACHE_LIMIT, `precache ${precacheBytes} exceeds 12 MiB`);
console.log(`precache ${precacheFiles.size} entries / ${precacheBytes} bytes`);
const packages = await Bun.file('package.json').json() as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
const dependencyNames = [...Object.keys(packages.dependencies ?? {}), ...Object.keys(packages.devDependencies ?? {})];
expect(!dependencyNames.some((name) => /avif|squoosh|sharp|wasm-vips|jsquash/i.test(name)), 'no external encoder package');

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('pwa output ok');
