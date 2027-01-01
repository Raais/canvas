# Canvas R0 WASM runtime spike

This directory is an isolated feasibility harness. It is not part of the production Canvas app, and it does not add Script Nodes.

The harness runs untrusted JavaScript only inside a WebAssembly QuickJS guest. TypeScript is compiled by a pinned TypeScript 6.0.3 worker into inert JavaScript, then executed by the same guest. There is no host `eval` / `new Function` fallback.

## Install

From the repository root:

```sh
bun install
cd spike/r0
bun install
```

Root TypeScript stays `7.1.2`. The browser compiler is the nested `typescript@6.0.3` package.

## Build and preview

```sh
cd spike/r0
bunx vite build --config vite.config.ts
bunx vite preview --config vite.config.ts --host 127.0.0.1 --port 4179
```

Open `http://127.0.0.1:4179/canvas/`. The page does not run code until **Run** is pressed.

## Tests

Unit and Bun adapter tests, from the repository root:

```sh
bun test spike/r0/tests
```

`bun test` at the repository root also picks up these files.

Real Chromium suite against the production-built harness, using the installed Google Chrome:

```sh
cd spike/r0
bunx vite build --config vite.config.ts
bun scripts/browser-suite.ts
```

The suite writes `spike/r0/artifacts/browser-results.json`. A committed copy of the last run is in `spike/r0/evidence/`.

WASM inspection:

```sh
cd spike/r0
bun scripts/inspect-wasm.ts
```

## What this harness does not do

- It does not change schema 19, ZIP, clipboard, IndexedDB, or the live board.
- It does not ship in the production `/canvas/` PWA.
- It does not claim production readiness. See `R0-runtime-evaluation.md`.
