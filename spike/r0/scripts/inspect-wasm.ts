import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../..');

function readLeb(data: Uint8Array, index: { i: number }): number {
  let result = 0;
  let shift = 0;
  while (true) {
    const byte = data[index.i]!;
    index.i += 1;
    result |= (byte & 0x7f) << shift;
    if (byte < 0x80) return result;
    shift += 7;
  }
}

function inspect(path: string) {
  const data = readFileSync(path);
  const bytes = new Uint8Array(data);
  const cursor = { i: 8 };
  const imports: Array<{ module: string; name: string; kind: number }> = [];
  const memories: Array<{ kind: string; min: number; max: number | null }> = [];
  const exports: string[] = [];
  while (cursor.i < bytes.length) {
    const section = bytes[cursor.i]!;
    cursor.i += 1;
    const size = readLeb(bytes, cursor);
    const end = cursor.i + size;
    if (section === 2) {
      const count = readLeb(bytes, cursor);
      for (let n = 0; n < count; n += 1) {
        const modLen = readLeb(bytes, cursor);
        const module = new TextDecoder().decode(bytes.subarray(cursor.i, cursor.i + modLen));
        cursor.i += modLen;
        const nameLen = readLeb(bytes, cursor);
        const name = new TextDecoder().decode(bytes.subarray(cursor.i, cursor.i + nameLen));
        cursor.i += nameLen;
        const kind = bytes[cursor.i]!;
        cursor.i += 1;
        if (kind === 0) readLeb(bytes, cursor);
        else if (kind === 1) {
          cursor.i += 1;
          const flags = bytes[cursor.i]!;
          cursor.i += 1;
          readLeb(bytes, cursor);
          if (flags & 1) readLeb(bytes, cursor);
        } else if (kind === 2) {
          const flags = bytes[cursor.i]!;
          cursor.i += 1;
          const min = readLeb(bytes, cursor);
          const max = flags & 1 ? readLeb(bytes, cursor) : null;
          memories.push({ kind: `import ${module}.${name}`, min, max });
        } else if (kind === 3) cursor.i += 2;
        imports.push({ module, name, kind });
      }
    } else if (section === 5) {
      const count = readLeb(bytes, cursor);
      for (let n = 0; n < count; n += 1) {
        const flags = bytes[cursor.i]!;
        cursor.i += 1;
        const min = readLeb(bytes, cursor);
        const max = flags & 1 ? readLeb(bytes, cursor) : null;
        memories.push({ kind: 'defined', min, max });
      }
    } else if (section === 7) {
      const count = readLeb(bytes, cursor);
      for (let n = 0; n < count; n += 1) {
        const nameLen = readLeb(bytes, cursor);
        exports.push(new TextDecoder().decode(bytes.subarray(cursor.i, cursor.i + nameLen)));
        cursor.i += nameLen;
        cursor.i += 1;
        readLeb(bytes, cursor);
      }
    }
    cursor.i = end;
  }
  return {
    path,
    raw: data.byteLength,
    gzip: gzipSync(data).byteLength,
    sha256: createHash('sha256').update(data).digest('hex'),
    imports,
    memories,
    exports: exports.slice(0, 12),
    exportCount: exports.length,
  };
}

const files = [
  'node_modules/quickjs-wasi/quickjs.wasm',
  'node_modules/quickjs-wasi/dist/index.js',
  'node_modules/@jitl/quickjs-ng-wasmfile-release-sync/dist/emscripten-module.wasm',
  'node_modules/@jitl/quickjs-ng-wasmfile-release-sync/dist/emscripten-module.browser.mjs',
];

for (const file of files) {
  const path = resolve(repo, file);
  if (file.endsWith('.wasm')) console.log(JSON.stringify(inspect(path), null, 2));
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
