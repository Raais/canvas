# Canvas R1 — Script Playground

Decision: **GO for independent R1 review**. This is not accepted, merged, or deployed. Human acceptance remains outstanding.

This is a source-and-test review candidate, not a security audit and not a claim that sandbox escape is impossible.

## Starting point and delivery

| Item | Value |
| --- | --- |
| Reviewed R0.1 commit | `5fa70879471571c00a43209406003a12b561bb53` |
| Production main at start | `9929dd416b2cc17684f76f6927a79df42f3a7257` |
| Feature branch | `feature/r1-script-playground` |
| Implementation commit | `87692400d8c0ac41f58539f1d520b22a78a32fa9` |
| Board schema / ZIP / clipboard / IndexedDB | 19 / 2 / 1 / 1, unchanged |
| Deploy workflow | push to `main` or `workflow_dispatch` only |

The spike remains at `spike/r0-script-runtime` for historical evidence. Production code does not import the spike UI or mixed-engine worker.

## What R1 ships

A lazy Script Playground inside Canvas, opened from **Project → Script Playground**.

- JavaScript / TypeScript switch, CodeMirror 6 editor, JSON input, Run / Stop, Cmd/Ctrl+Enter
- TypeScript diagnostics and emitted JS from the pinned browser compiler
- Structured result tree, console, copy actions, local draft recovery
- Isolated QuickJS WASM runtime, no guest network / filesystem / host objects
- Offline-first JS and TS after the production PWA install

Not in this milestone: Script Nodes, graph execution, board persistence of scripts, Monaco, package imports, or host `eval`.

## Architecture

Reusable core lives in `src/script-runtime/`:

- `controller.ts` / `runner.ts`: one compiler worker and one runtime worker, exact job identity, parent watchdog, Stop terminates the busy worker
- `compiler.worker.ts`: TypeScript 6.0.3, ES2022, semantic checking, import/export rejection
- `runtime.worker.ts`: approved capped `quickjs-wasi` only; accepts JavaScript; no engine selection or heap override
- `adapters/extract.ts`: binding-level result extraction; proxies, getters, and thenables are not invoked for classification
- Draft key: `raais-canvas-script-playground-v1` in `localStorage`

The Playground UI is a lazy chunk. Canvas startup does not instantiate the editor, compiler, or runtime. Future Script Nodes can call `createScriptRunner()` with copied source and input; they should not mount this editor.

Read-only tabs may inspect a draft. They cannot run or persist it. Opening the Playground does not dirty the board.

PWA updates flush the draft, then block while the Playground is open or running.

## Versions

| Component | Pin |
| --- | --- |
| App | React 19, Vite 8.4.6, Bun 1.3.9, app TypeScript 7.1.2 |
| Browser compiler | `browser-typescript` = typescript 6.0.3 |
| Engine | quickjs-wasi 3.12.0 / QuickJS-NG 0.19.0 |
| Capped WASM | SHA-256 `138cd1426f303b0508b0aad7f04f391eabcb919011c800f5922dc053d37f21aa` |
| WASM memory | defined, min 18 pages, max 2,048 pages = 128 MiB |
| Editor | CodeMirror state 6.7.6, view 6.44.5, commands 6.11.2, language 6.13.1, lang-javascript 6.2.5, lint 6.9.8 |

Rebuild of the capped WASM is pinned to arm64 macOS. Other platforms must use the committed artifact.

## R0.1 review findings

| Finding | Fix | Evidence |
| --- | --- | --- |
| P1 serialization invoked user code | Host binding extraction; no guest encoder; no `.then` read; proxies unsupported without traps | `src/script-runtime/adapters/extract.ts`, `adapters.bun.test.ts` |
| P1 traversal budgets skipped holes/accessors/long keys | Every node, hole, accessor, and oversized key charges the shared budget | extract + adapter tests |
| P1 experimental runtime must not ship | Production worker is JS-only capped quickjs-wasi; no emscripten, heap override, or engine query | `runtime.worker.ts`, `wasm-asset.test.ts`, `scripts/check-pwa.ts` |
| P2 error locations lost | Bounded own/prototype data reads plus captured `Error.prototype` stack getter; one-based locations | adapter syntax/runtime tests |
| P2 diagnostic/error clipping | `clipToLimits` keeps ellipsis inside char and byte caps | `utf8.test.ts` |

Residual notes:

- `Object.keys()` / own-key enumeration can still be O(n) and is bounded by heap and the execution deadline, not by a constant-work guarantee.
- Guest code can still run during evaluation, promise jobs, and the captured stack getter. Extraction itself does not call getters, `toJSON`, or proxy traps.
- The adapter still accepts a test-only `guestHeapBytes` argument for the isolated 128 MiB fixture. Production worker messages cannot set it.
- This is not a full security audit.

## Asset and cache measurements

Completed production build after the sequential gates:

| Asset | Raw bytes |
| --- | --- |
| Main `index-hSxcPDD8.js` | 1,021,684 (+1,208 vs 1,020,476 baseline) |
| Playground chunk | 467,221 |
| Compiler worker | 3,989,398 |
| Runtime worker | 74,640 |
| Capped WASM | 810,830 |
| Completed `dist` | 221 files / 11,825,340 bytes |
| Precache | Workbox reported 224 entries / 11,490.02 KiB; checker unique files 216 / 11,765,776 bytes |

Policy: ordinary assets ≤ 3 MiB, compiler worker ≤ 5 MiB, total precache ≤ 12 MiB. `scripts/check-pwa.ts` permits exactly one runtime WASM, verifies hash / memory max / imports / precache membership, and rejects oversized non-compiler assets.

Main-bundle increase is under the 50 KiB target. CodeMirror, compiler, and runtime stay out of the eager main chunk.

## How to run locally

```sh
bun install
bun test
bun run typecheck
CI=1 bun run build
bun scripts/check-pwa.ts
bunx vite preview --host 127.0.0.1 --port 4180 --strictPort
# open http://127.0.0.1:4180/canvas/
bun scripts/r1-browser-suite.ts
```

Historical spike unit tests: `cd spike/r0 && bun test tests` (27 pass). Nested spike install was not required for those unit tests.

## Automated gates

| Command | Result |
| --- | --- |
| `bun install` | exit 0, 531 installs checked, no lockfile change on the final run |
| `bun test` | 441 pass / 0 fail, exit 0 |
| `bun run typecheck` | exit 0 |
| `CI=1 bun run build` | exit 0 |
| `bun scripts/check-pwa.ts` | `pwa output ok`, exit 0 |
| `cd spike/r0 && bun test tests` | 27 pass / 0 fail |
| `bun scripts/r1-browser-suite.ts` | 14/14 PASS, Chrome 159.0.8154.113, `http://127.0.0.1:4180/canvas/` |

Browser case IDs: `open-playground`, `ts-example`, `js-arith`, `ts-diagnostic`, `js-import-denied`, `stop-loop`, `invalid-input`, `reload-draft`, `board-note-smoke`, `no-remote-network`, `wasm-request`, `offline-js`, `offline-ts`, `repeat-runs`.

Evidence: `r1/evidence/browser-results.json` and screenshots `playground-dark.png`, `playground-light.png`, `playground-mobile.png`, `playground-offline.png`.

Offline JS and TS ran in a fresh context after service-worker install, with the browser offline, before any prior Playground session in that context.

## Human checklist — NOT TESTED BY USER

A. Entry/layout/editor, theme, mobile, shortcuts, reset confirmation  
B. Copy bytes, large-result interaction, close-during-run, read-only tab, lock loss, PWA update during edit  
C. Full Canvas regression: markdown, mirrors, undo, groups, pan/zoom, search, live steps, PDF, ZIP suitcase, voice, images, protection, export/import  

Automated smoke covered opening the Playground, one note create, first-offline JS/TS, Stop/recover, and draft reload. Peripheral flows above were not fully exercised here.

## Unsupported

Imports, exports, JSX/TSX, packages, network, filesystem, board access, top-level `return`, Script Nodes, graph I/O, Monaco, debugger, and host evaluation of user source.

Drafts stay in this browser. They are not in board ZIP/backups and are not synchronized. Copy source for portable use.
