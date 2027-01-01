# Canvas R0 / R0.1 WASM runtime spike

This directory is an isolated feasibility harness. It is not part of the production Canvas app, and it does not add Script Nodes.

The harness runs untrusted JavaScript only inside a WebAssembly QuickJS guest. TypeScript is compiled by a pinned TypeScript 6.0.3 worker into inert JavaScript, then executed by the same guest. There is no host `eval` / `new Function` fallback.

R0.1 selects a rebuilt `quickjs-wasi@3.12.0` / QuickJS-NG 0.19.0 binary with a verified 128 MiB linear-memory maximum. The older `quickjs-emscripten` NG 0.12.1 path remains in the harness only as an experimental/unapproved comparison.

## Install

From the repository root:

```sh
bun install
cd spike/r0
bun install
```

Root TypeScript stays `7.1.2`. The browser compiler is the nested `typescript@6.0.3` package.

## Rebuild the capped engine

The harness uses the vendored binary at `spike/r0/engine/quickjs-capped.wasm`. To rebuild it from the pinned sources:

```sh
spike/r0/engine/build-capped-wasm.sh
```

That recipe checks out `quickjs-wasi@3.12.0` (`866cb01`), QuickJS-NG `1be9d97` / 0.19.0, and wasi-sdk 32, then links with `-Wl,--max-memory=134217728`. See `spike/r0/engine/PROVENANCE.json`.

## Build and preview

```sh
cd spike/r0
bun run typecheck
bun run build
bunx vite preview --config vite.config.ts --host 127.0.0.1 --port 4179
```

Open `http://127.0.0.1:4179/canvas/`. The page does not run code until **Run** is pressed.

The harness PWA allows one approved oversized compiler asset up to 10 MiB. Production Canvas still uses the 3 MiB cap.

## Tests

Unit and Bun adapter tests, from the repository root:

```sh
bun test spike/r0/tests
```

`bun test` at the repository root also picks up these files.

Real Chromium suite against the production-built harness:

```sh
cd spike/r0
bun run build
bun scripts/browser-suite.ts
```

Set `CHROME_PATH` if Chrome is not at the default macOS location. The suite writes `spike/r0/artifacts/browser-results.json`. Committed R0.1 evidence is in `spike/r0/evidence/r0.1-*.json`. The original R0 evidence remains in `spike/r0/evidence/`.

WASM inspection:

```sh
cd spike/r0
bun scripts/inspect-wasm.ts
```

## What this harness does not do

- It does not change schema 19, ZIP, clipboard, IndexedDB, or the live board.
- It does not ship in the production `/canvas/` PWA.
- It does not claim production readiness. See `R0-runtime-evaluation.md` and `R0.1-runtime-evaluation.md`.
