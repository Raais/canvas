import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { inspectWasm } from './wasm-inspect-lib';

const repo = resolve(import.meta.dirname, '../../..');
const files = [
  'spike/r0/engine/quickjs-capped.wasm',
  'node_modules/quickjs-wasi/quickjs.wasm',
  'node_modules/quickjs-wasi/dist/index.js',
  'node_modules/@jitl/quickjs-ng-wasmfile-release-sync/dist/emscripten-module.wasm',
];

for (const file of files) {
  const path = resolve(repo, file);
  if (file.endsWith('.wasm')) console.log(JSON.stringify(inspectWasm(path, file), null, 2));
  else {
    const data = readFileSync(path);
    console.log(JSON.stringify({
      path: file,
      raw: data.byteLength,
      gzip: gzipSync(data).byteLength,
      sha256: createHash('sha256').update(data).digest('hex'),
    }, null, 2));
  }
}
