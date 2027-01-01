# R0 runtime evaluation

Date: 1 January 2027  
Branch: `spike/r0-script-runtime`  
Base: `9929dd416b2cc17684f76f6927a79df42f3a7257`  
Decision: **CONDITIONAL GO** for continued isolated investigation. **Not production-ready. Not accepted. Not deployed.**

This spike proves a local, cancellable JS/TS execution core can run in the Canvas Vite environment. It does not prove a production sandbox.

## 1. Result

R0 spike is complete as an experimental harness and evidence report.

**CONDITIONAL GO** means: keep investigating on this isolated branch. Do not ship Script Nodes.

Recommended investigation path:

- Runtime candidate to keep studying: `quickjs-wasi@3.12.0` (QuickJS-NG 0.19.0), because it is the newer auditable engine pin and the browser suite ran it successfully.
- Do **not** select it for production yet. Its WASM memory is defined with initial 18 pages and **no maximum**. A 160 MiB `ArrayBuffer` grew linear memory to 169,148,416 bytes when the guest heap limit was raised.
- Alternative `quickjs-emscripten@0.32.0` NG variant can be given a host `WebAssembly.Memory` with a 128 MiB maximum, and that cap rejected a 160 MiB allocation. Its vendored engine is QuickJS-NG **0.12.1**, older than the 0.19.0 security fixes.
- Compiler path: nested `typescript@6.0.3`, target ES2022, semantic diagnostics on. The built compiler worker is **7,317,664 bytes**, above the 3 MiB Workbox cap, so offline first TS compile failed.
- Editor path: textarea is enough for R0. Monaco 0.55.1 was measured and not integrated. `min/vs/assets/ts.worker-CMbG-7ft.js` is 7,011,550 bytes and `min/vs/editor.api-CalNCsUg.js` is 3,669,759 bytes, both over 3 MiB.

The most important blockers are: no single pinned engine currently has both a current security revision and an enforceable 128 MiB WASM linear-memory maximum, and the TypeScript compiler asset exceeds the current PWA file cap.

## 2. Repository

| Item | Value |
|---|---|
| Base SHA | `9929dd416b2cc17684f76f6927a79df42f3a7257` |
| Spike branch | `spike/r0-script-runtime` |
| Production `main` | unchanged at `9929dd4` |
| Deploy | not triggered; workflow deploys only on push to `main` or `workflow_dispatch` |
| Schema / ZIP / clipboard / IndexedDB | unchanged (`SCHEMA_VERSION = 19`) |
| Production app entry | unchanged; spike is not imported from `src/` |

Changed files are the spike tree, root devDependency pins for the candidate engines and test tools, the lockfile, and `.gitignore` entries for spike build output.

## 3. Architecture

```
Harness page (main thread)
  -> RuntimeController: one active job, generation IDs, parent watchdog
    -> compiler.worker.ts  (TypeScript 6.0.3, terminable)
    -> runtime.worker.ts   (fresh WASM VM per job, terminable)
         -> quickjs-wasi adapter  OR  quickjs-emscripten NG adapter
              guest bootstrap: bounded console, input, encoder
```

- User source never runs on the page thread or as ordinary worker JavaScript.
- Each run creates a new worker and a new VM. Immutable WASM bytes may be fetched again; guest heaps are not reused.
- Stop/timeout terminates the worker from the parent. A posted cancel message is not the backstop.
- Results are encoded **inside the guest** with depth/entry/string limits. The host does not `dump()` guest objects and then slice them.
- Accessors are reported as `accessor` and are not invoked. Cycles are tagged. `__proto__` and `constructor` are ordinary data keys.
- Input is explicit JSON only. The next VM does not see the previous VM's globals.
- No module loader is installed for `quickjs-wasi`. The emscripten adapter also supplies no guest module source.
- Bytecode, snapshots, std, os, and WASI extensions are not accepted from user source.

### Engine and toolchain pins

| Item | quickjs-wasi | quickjs-emscripten NG |
|---|---|---|
| npm pin | `quickjs-wasi@3.12.0` | `quickjs-emscripten@0.32.0`, `@jitl/quickjs-ng-wasmfile-release-sync@0.32.0`, `quickjs-emscripten-core@0.32.0` |
| Lock integrity | `sha512-hE78hEjGwRPXtMK3+hbBbGTg2Ms/DXF5dhZkpaEqpHwF9FkrlrZ4RKtb1UMbEdUoTlH7EfqX+MvGrvwzP7XzwQ==` | NG wasmfile `sha512-XAX2jjZWWh3M0YaRqi82xMKNW/gkF6mo3MpW3UY2cmVxnQai1JuboVsJQVoLU629iEL4XWvHtO4h5lo7NRnAcg==` |
| License | MIT | MIT |
| Embedded engine | Runtime `versions.quickjs = 0.19.0`. Upstream release notes: quickjs-wasi 3.12.0 commit `866cb01`, QuickJS-NG 0.19.0 tag `1be9d97` | Package README: QuickJS-NG **v0.12.1** |
| WASM SHA-256 | `c1241b248bfb581220b8876206020ca88a746cc64e705116bbdf5e4db800a689` | `b56fe5094b8751c47b8c32fb5ed4d75afe2dbb43412d3d983ac5d1156af456da` |
| WASM raw / gzip | 683,362 / 308,224 | 528,551 / 249,353 |
| JS glue raw / gzip | 139,620 / 33,684 | browser mjs 9,500 / 4,348 |
| Memory | defined, min 18 pages, **max none** | imported `a.a`, min 256 pages, max 32768 pages (2 GiB) unless the host supplies a tighter memory |
| Compiler | `typescript@6.0.3` nested in `spike/r0` | same |
| Repo compiler | `typescript@7.1.2` unchanged | same |

### Import surface

`quickjs-wasi` imports:

- `env.host_get_timezone_offset`, `env.host_interrupt`, `env.host_promise_rejection`, `env.host_module_normalize`, `env.host_module_load`, `env.host_call`
- `wasi_snapshot_preview1.clock_time_get`, `fd_close`, `fd_fdstat_get`, `fd_seek`, `fd_write`, `random_get`

The adapter sets timezone offset to `0`, installs an interrupt handler, and does **not** install a module loader. Guest scripts do not receive std/os. `fd_write` is a trusted WASI import used by the C runtime, not a guest JS API.

`quickjs-emscripten` NG browser glue imports minified `a.b`…`a.u` plus memory `a.a`. The glue implements assertions, WASI environ/fd helpers, `Date`, `setTimeout`, heap resize, and host callbacks `callFunction`, `shouldInterrupt`, `loadModuleSource`, `normalizeModule`, `freeHostRef`. The adapter does not provide a module loader callback that returns source. Guest inspection still showed `window`, `fetch`, `std`, and `os` as `undefined`.

### Limits used

| Resource | Value |
|---|---|
| Execution | 5,000 ms + 250 ms watchdog grace |
| Compile/init | 10,000 ms |
| Guest heap | 64 MiB |
| WASM linear memory target | 128 MiB |
| Stack | 512 KiB |
| Source | 256 KiB |
| Input / result | 2,000,000 chars and 2 MiB |
| Console | 500 entries / 256 KiB |
| Inspection | depth 32 / 10,000 entries / 8,192 char strings |
| Promise jobs | 10,000 under the same deadline |
| Queue | 1 active; a new Run supersedes the current job |

`memoryLimit` is not treated as a WASM linear-memory maximum.

### Issue triage

Audit [#1902](https://github.com/quickjs-ng/quickjs/issues/1902) targeted QuickJS-NG 0.18.0.

| Finding | Reachability in this spike | 0.19.0 (`quickjs-wasi`) | 0.12.1 (emscripten NG) |
|---|---|---|---|
| JS_ReadObject RegExp bytecode (#1900 / PR #1938 closed unmerged) | Bytecode/deserialization only. Adapter never loads bytecode, snapshots, or `JS_ReadObject` input | Still a reason to keep bytecode unreachable | Same, and older |
| JS_ReadObject duplicate-key UAF (PR #1993 open) | Same: unreachable if no serialized objects are loaded | Unresolved upstream, mitigated here only by not exposing the API | Older engine; same mitigation required |
| Source-reachable 0.18 items fixed in PR #1923 (`for (await using)`, captured-variable limits, FinalizationRegistry UAF, module UAF, atom slice) | Source-reachable | Release notes say 0.19.0 includes those security fixes | 0.12.1 predates 0.19.0; treat as unresolved for production |
| Remaining low/medium audit items (interrupt polling, normalize, etc.) | Source-reachable resource issues | Not independently re-audited in this spike | Not independently re-audited |

This is not a security audit. Unresolved material issues block a production recommendation.

## 4. Comparisons

Platform: macOS, Google Chrome 159.0.8154.113, production-built harness at `http://127.0.0.1:4179/canvas/`.

| Measure / gate | quickjs-wasi | quickjs-emscripten NG | Notes |
|---|---|---|---|
| Wrapper + embedded engine | 3.12.0 / NG 0.19.0 | 0.32.0 / NG 0.12.1 | Runtime `versions.quickjs` confirmed 0.19.0 for wasi |
| License, SHA-256 | MIT, see above | MIT, see above | |
| Issue triage | 0.19.0 includes PR #1923; bytecode APIs must stay closed | 0.12.1 is too old for a production pin | |
| Raw WASM / glue / gzip | 683362 / 139620 / 308224 and 33684 | 528551 / 9500 / 249353 and 4348 | |
| WASM memory maximum | **FAIL**: no max | Binary max 2 GiB; host can supply 2048-page / 128 MiB memory | Cap tested under Bun, not re-run as a 160 MiB browser allocation |
| JS and TS execution | PASS in Chromium | PASS in Chromium | Semantic error `const n: number = 'text'` flagged by TS 6.0.3 |
| Cold VM start in browser | about 4–9 ms after worker start | about 3–5 ms | Full Run round-trip is dominated by new worker creation |
| Warm 30 identical `1+1` runs | median 183 ms, p95 202 ms | median 183 ms, p95 199 ms | Includes new worker + new VM each run |
| Infinite loop timeout | 1513.8 ms at 1500 ms limit; heartbeat gap 55.5 ms | 1503.8 ms; heartbeat gap 54.6 ms | Interrupt worked; parent watchdog also tested |
| Stop-to-idle | 2 ms | 2 ms | Parent `terminate()` |
| Heap / typed array | 64 MiB heap rejected unbounded arrays and 80 MiB `Uint8Array` | same | |
| 128 MiB linear-memory gate | **FAIL** | PASS only with host-supplied max memory | wasi 160 MiB ArrayBuffer grew linear memory past 128 MiB |
| 120 repeated wasi runs | 120/120 in 22,727 ms | not repeated to 120 | Fresh worker each run |
| Capability denial | PASS | PASS | `window`, `fetch`, storage, `std`, `os` undefined |
| Offline first JS | PASS | not the offline subject | Fresh profile, SW control, then offline reload |
| Offline first TS | **FAIL** | same compiler | Compiler worker 7.32 MB not precached |
| Maintainability | Newer engine, weaker memory ceiling | Enforceable cap, stale engine, abort-on-dispose after some traps | Neither is a production winner |

### Compiler / editor

| Candidate | Size | Integration | Emit | Type check | Autocomplete | Source map | PWA offline | Footprint |
|---|---|---|---|---|---|---|---|---|
| Textarea + TS 6.0.3 worker | compiler worker 7,317,664 bytes | Implemented | ES2022 JS string | Yes, semantic errors block Run | No | Mapper present; some runtime errors had no line | **FAIL** under 3 MiB cap | Too large for current precache |
| Monaco 0.55.1 | ts.worker min 7,011,550; editor.api min 3,669,759 | Measured only, not mounted | Would duplicate TS | Available in Monaco | Yes, if integrated | Yes | Would fail the same cap | Not suitable without a split or opt-in cache |
| esbuild-wasm | not installed | Not used | Transpile only | No | No | Possible | Likely also large | Not needed for R0 |

## 5. Verification

### Repository gates

Baseline before spike edits, recorded earlier on this same HEAD:

- `bun test`: 394 pass / 0 fail
- `bun run typecheck`: exit 0
- `bun run build`: exit 0, chunk-size and ineffective-dynamic-import warnings
- `bun scripts/check-pwa.ts`: `pwa output ok`
- main JS `dist/assets/index-BGwLA1pQ.js`: 1,020,476 raw / 316,845 gzip
- precache: 220 entries / 6269.05 KiB

After spike, same production commands:

- `bun test`: **404 pass / 0 fail** (10 additional spike tests)
- `bun run typecheck`: exit 0
- `bun run build`: exit 0, same warnings
- `bun scripts/check-pwa.ts`: `pwa output ok`
- main JS still `index-BGwLA1pQ.js`, 1,020,476 raw
- dist 217 files, 6,478,843 bytes
- precache still 220 entries / 6269.05 KiB
- no `.wasm` in production `dist/assets`
- PDF wasm still under `dist/pdfjs/wasm`

Production preview smoke on a disposable origin `http://127.0.0.1:4180/canvas/`: page title `canvas`, body showed Saved/Project, no page errors. Note creation, mirrors, PDF, live steps, and undo/redo were **NOT TESTED**.

### Unit tests

`spike/r0/tests/protocol.test.ts`, `controller.test.ts`, `adapters.bun.test.ts`: 10 pass. These are not browser evidence.

### Browser suite

Command: `cd spike/r0 && bunx vite build --config vite.config.ts && bun scripts/browser-suite.ts`

Last run: **67/69 passed, 2 failed**. Evidence: `spike/r0/evidence/browser-results.json`.

Passed for both engines unless noted: arithmetic, console levels, empty/0/false/null/undefined, Unicode, inert HTML text, BigInt, syntax error, throw, class/Map/Set, cycles, `__proto__`/`constructor`, getters as accessors, capability denial, import denial, input isolation, fresh VM, infinite-loop timeout, recovery, Stop, recursion, bounded regex completion, unresolved promise, microtask chain job cap, heap exhaustion, 80 MiB typed array rejection, TS success, TS semantic error, TS syntax error.

Also passed: 30-run warm timings, 120 wasi repeats, stale replacement, blocking-worker watchdog (411 ms), UI typing during a loop (max heartbeat gap 52.4 ms), no remote requests, offline first JS `6 * 7 = 42`.

Failed, and left failing:

- `offline-ts-first-compile`: compiler worker missing from the offline cache
- `compiler-precache`: `compiler.worker-CjcyRGLX.js` 7,317,664 bytes, `precached=false`

Offline method: fresh persistent Chrome profile, load harness, wait for service worker, reload so the worker controls the page, `setOffline(true)`, reload, then first JS run and first TS compile. Only local or blob requests were observed.

Spike PWA differences from production: separate build, name `canvas-r0-spike`, same `/canvas/` base and 3 MiB cap, `showMaximumFileSizeToCacheInBytesWarning` so the oversized compiler does not fail the spike build. Production Canvas still cannot claim Script Node offline support.

## 6. How to test

Local harness: `http://127.0.0.1:4179/canvas/` after the build/preview commands in the README.

Manual checklist, all **NOT TESTED BY USER**:

- **NOT TESTED BY USER**: Run `1 + 2` as JavaScript and confirm result `3`
- **NOT TESTED BY USER**: Run a TypeScript program with an interface and array filter
- **NOT TESTED BY USER**: Confirm `const n: number = 'text'` is a type error
- **NOT TESTED BY USER**: Start `while (true) {}` and press Stop; confirm the heartbeat keeps moving
- **NOT TESTED BY USER**: Let the same loop time out, then run `40 + 2`
- **NOT TESTED BY USER**: Run `new Uint8Array(80*1024*1024)` and confirm a memory-limit error
- **NOT TESTED BY USER**: Start a long run, immediately Run a second program, confirm only the second result remains
- **NOT TESTED BY USER**: Fresh profile, cache the harness, go offline, reload, run JS; then try TS and observe the compiler-cache failure

Executed checks from this spike are listed in section 5. They are not a substitute for the user's own run.

## 7. R1 recommendation

Do not start R1 until these decisions are made:

1. **Runtime**: rebuild or replace the engine so one pin has QuickJS-NG 0.19.0-or-later **and** a declared WASM memory maximum of 128 MiB. `quickjs-wasi` is the better engine base; it needs a rebuilt binary. `quickjs-emscripten` 0.32.0 NG is not an acceptable production pin at 0.12.1.
2. **Mode**: keep Playground script mode, fresh VM per run, explicit Run, no auto-run.
3. **Syntax**: single-file JS/TS, no imports, no JSX, guest `eval` only inside the VM if it remains enabled.
4. **Limits**: keep the table in section 3 until measurements justify a change. Enforce linear memory independently of `memoryLimit`.
5. **Editor**: textarea plus one compiler is enough until a compiler/editor asset plan fits the PWA cap or an explicit opt-in cache is accepted.
6. **Packaging**: do not add WASM or the 7.32 MB compiler to the production precache. Do not raise the 3 MiB cap silently. Offline TS needs a split, a smaller compiler, or a documented extra cache.
7. **Assumptions**: Date and `Math.random` are present and nondeterministic. `performance` exists. Results are tagged previews, not exact JSON for every JS value.

Next research step if the rebuilt engine is not practical: produce a reproducible QuickJS-NG 0.19.0 WASM with `maximum` memory pages set, then rerun this same suite. Do not fall back to host JavaScript execution.
