import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { CAPPED_WASM_SHA256 } from '../src/limits';

const dist = resolve(import.meta.dirname, '../dist');
const sw = readFileSync(resolve(dist, 'sw.js'), 'utf8');
const assetsDir = resolve(dist, 'assets');
const files = readdirSync(assetsDir).map((name) => {
  const path = resolve(assetsDir, name);
  return { name, size: statSync(path).size, path, precached: sw.includes(name) };
});

const THREE_MIB = 3 * 1024 * 1024;
const TEN_MIB = 10 * 1024 * 1024;
const problems: string[] = [];

const compiler = files.find((file) => file.name.startsWith('compiler.worker') && file.name.endsWith('.js') && !file.name.endsWith('.map'));
const wasm = files.find((file) => file.name.endsWith('.wasm') && file.name.includes('quickjs'));
if (!compiler) problems.push('compiler worker missing');
if (!wasm) problems.push('capped quickjs wasm missing');
if (compiler && !compiler.precached) problems.push(`${compiler.name} is not precached`);
if (wasm && !wasm.precached) problems.push(`${wasm.name} is not precached`);
if (compiler && compiler.size > TEN_MIB) problems.push(`${compiler.name} exceeds 10 MiB harness allowance`);

for (const file of files) {
  if (file.name.endsWith('.map')) continue;
  const approvedCompiler = compiler && file.name === compiler.name;
  if (file.size > THREE_MIB && !approvedCompiler) {
    problems.push(`${file.name} is ${file.size} bytes and is not an approved oversized asset`);
  }
  if (file.size > TEN_MIB) problems.push(`${file.name} exceeds 10 MiB`);
}

if (wasm) {
  const hash = createHash('sha256').update(readFileSync(wasm.path)).digest('hex');
  if (hash !== CAPPED_WASM_SHA256) problems.push(`packaged wasm hash ${hash} does not match ${CAPPED_WASM_SHA256}`);
}

const oversized = files.filter((file) => !file.name.endsWith('.map') && file.size > THREE_MIB);
console.log(JSON.stringify({
  compiler: compiler ? { name: compiler.name, size: compiler.size, precached: compiler.precached } : null,
  wasm: wasm ? { name: wasm.name, size: wasm.size, precached: wasm.precached } : null,
  oversized,
  problems,
}, null, 2));

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
