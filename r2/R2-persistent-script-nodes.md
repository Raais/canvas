# Canvas R2 — Persistent Script Nodes

Decision: **GO for independent R2 review**. This is not accepted, merged, or deployed. Human acceptance remains outstanding.

This is a source-and-test review candidate, not a security audit and not a claim that sandbox escape is impossible.

## 1. Starting point and delivery

| Item | Value |
| --- | --- |
| Feature branch | `feature/r2-script-nodes` |
| Branch URL | https://github.com/Raais/canvas/tree/feature/r2-script-nodes |
| Implementation commit | `db041c071708a62bb15ab360e2ac46391167f663` |
| Base / current main | `6bcdb2f294fa61e1299c32a94245d3c34b5f3820` |
| Board schema / ZIP / clipboard / IndexedDB | 20 / 2 / 1 / 1 |
| Deploy workflow | unchanged: push to `main` or `workflow_dispatch` only |
| Production | unchanged: https://raais.github.io/canvas/ |

Remote `origin/main` was fetched and still points at the accepted R1.2 commit above. This branch was created from that SHA. Main has not advanced.

Do not merge, push main, or deploy from this report.

## 2. What R2 ships

Script Nodes are persistent Canvas cards. Execution stays manual and sandboxed. The R1 Playground remains a separate scratchpad.

Daily-use flow:

1. Toolbar **New script**, or **Create Script from Code Note** on an unprotected JavaScript or TypeScript code note whose language is explicitly JS or TS.
2. A new script starts as JavaScript with source `const value = input;\nconsole.log(value);\nvalue` and input `null`. It stays idle until Run.
3. Open the card to edit title, language, source, and JSON input in the shared R1 editor.
4. **Apply** saves the draft. Dirty **Run** saves once, then runs that snapshot. Invalid JSON can be saved; Run is rejected.
5. Close the editor. The card shows language, a bounded source preview, status, and a short result preview.
6. **Create result note** turns a current successful complete result into an ordinary note.
7. Reload or import: source and input survive. Every script is idle. Results are not restored.

Not in this milestone: R2A graph I/O, autorun, Alchemy ingredients, modules/imports, extra guest APIs, host eval, bytecode restore, output persistence, password protection, mirrors, or MCP run/stop/result.

## 3. Domain, migration, and transport

`ScriptNode` is a `ContentNode`:

- `kind: 'script'`
- `title`, `language: 'javascript' | 'typescript'`, `source`, `inputText`, `configVersion: 1`
- geometry, optional `parentId`, tones, `lastEditedAt`
- default size 320×220, minimum 180×104, title max 120
- source and input use the R1 public limits; empty source and invalid JSON may persist

Schema 19 boards migrate to 20 without inventing scripts from code notes. Schema 19 documents that claim a script kind are rejected. Schema 21 is rejected. Historical clients that only understand schema 19 fail closed on schema 20 rather than dropping scripts.

ZIP archive stays 2 and graph clipboard stays 1. Both already store board JSON through `parseBoard`. Scripts have no assets. The clipboard character cap remains 1,500,000, so a very large script selection can fail clipboard copy while ZIP still works.

Persisted script fields are configuration only. Board JSON, ZIP, and clipboard tests assert that result, console, emitted JS, and run state are absent. Runtime-looking extra fields are discarded on parse and never executed.

Shift+C copies script source. Graph clipboard keeps the full configuration and allocates new IDs on paste.

## 4. Integration inventory

| Path | Script participation |
| --- | --- |
| `src/domain/types.ts`, `board.ts` | Parse/create/update at schema ≥20; min size; collapse; tones; reject step input that points at a live script |
| `geometry.ts`, groups, physics, duplicate | Content node: group, move, duplicate, physics |
| `search.ts`, `src/search/query.ts` | Index title and source; date search uses `lastEditedAt`; input/results omitted |
| `copy-contents.ts` | Shift+C copies source |
| `graph-clipboard.ts`, ZIP | Full config through existing parse; no format bump |
| `flow-projection.ts`, `ScriptNode.tsx` | Memoized card; one rich editor at a time |
| `BoardView.tsx` | Creation, run/stop, editor session, PWA, lock loss, shared slot |
| Alchemy / steps | Scripts cannot feed live steps; F/Alchemy still requires a note, mirror, or step |
| Mirrors / protection | Existing text-only actions reject scripts |
| `commands.ts`, `describe.ts`, `find.ts`, `canvas-api.ts` | `create_script` / `edit_script`; targeted reads may return capped `inputText`; bulk reads return `inputLength` only |
| PWA / `pwa-update.ts` | Dirty editor, open editor, or running script blocks update |
| Playground | Unchanged product surface; shares the one execution slot |

## 5. Editor, runner, and execution identity

The accepted R1 CodeMirror editor, result tree, console, diagnostics, and emitted JS view were extracted into `ScriptWorkbench`. Playground and Script Node editors share that UI. The compiler, runtime worker, and WASM stay lazy. Idle cards start zero dedicated workers.

`RuntimeController.claimResult` delivers a job-owned terminal result once and drops retained completions. The undelivered cap is 8. Tests run 40 sequential jobs and assert retained count 0 after each claim.

`createScriptExecutionManager` owns one slot per tab across Playground and Script Nodes. Job identity is board session + epoch + node id + executable-content revision + snapshot. Geometry, title, group, and color changes do not invalidate a current result. Source, language, or input changes do. A second Run while busy is refused with Stop still reachable. Cache budget is 16 entries / 8 MiB.

The manager is dynamically imported so the main bundle does not contain the engine label, compiler, or worker factory. `ENGINE_LABEL` now lives in `src/script-runtime/engine-label.ts` for the same reason.

Pinned runtime unchanged:

- QuickJS-NG 0.19.0 / quickjs-wasi 3.12.0
- WASM SHA-256 `138cd1426f303b0508b0aad7f04f391eabcb919011c800f5922dc053d37f21aa`
- 810,830 bytes, memory max 2,048 pages
- Heap 64 MiB, stack 512 KiB, WASM 128 MiB
- Source 256 KiB; input/result 2e6 chars / 2 MiB; 5 s + 250 ms watchdog; 10 s compile

## 6. Automated gates

Commands:

```sh
bun ci
bun test
bun run typecheck
CI=1 bun run build
bun scripts/check-pwa.ts
cd spike/r0 && bun test tests
bun scripts/r1-browser-suite.ts
bun scripts/r2-browser-suite.ts
```

| Command | Result |
| --- | --- |
| `bun ci` | exit 0, 531 installs checked, no lockfile change |
| `bun test` | 487 pass / 0 fail, 65 files |
| `bun run typecheck` | exit 0 |
| `CI=1 bun run build` | exit 0 |
| `bun scripts/check-pwa.ts` | `pwa output ok`, exit 0 |
| `cd spike/r0 && bun test tests` | 27 pass / 0 fail |
| `bun scripts/r1-browser-suite.ts` | 26/26 PASS, Chrome 159.0.8154.113 |
| `bun scripts/r2-browser-suite.ts` | 29/29 PASS, Chrome 159.0.8154.113 |

Build warnings, unchanged in kind from R1: chunks larger than 500 kB (`PdfViewer`, compiler worker) and the existing fflate ineffective dynamic import.

Schema assertion updates from 19 to 20, and future-schema rejection from 20 to 21, are the legitimate test changes. `run16` now treats 18/19/20 as accepted schemas.

Evidence:

- `r2/evidence/browser-results.json`
- `r2/evidence/sizes.json`
- `r2/evidence/script-card-dark.png`
- `r2/evidence/script-light.png`
- `r2/evidence/script-mobile.png`
- `r2/evidence/script-offline.png`
- R1 suite rerun on this build: 26/26 PASS

## 7. Size and PWA delta versus accepted R1

| Asset | R1 baseline | R2 |
| --- | --- | --- |
| Main bundle | 1,021,948 | 1,048,632 |
| Playground chunk | 472,393 | 6,713 plus shared workbench 446,332 |
| Compiler worker | 3,989,449 | 3,989,449 |
| Runtime worker | 76,787 | 76,788 |
| Capped WASM | 810,830 | 810,830 |
| Precache unique | 216 files / 11,773,410 bytes | 221 files / 11,802,586 bytes |

Ordinary assets remain ≤ 3 MiB, compiler worker ≤ 5 MiB, unique precache ≤ 12 MiB. No new budget exception. Main bundle does not contain `quickjs-wasi` or `createProgram`. Offline R2 tests install the production cache, go offline before opening a Script Node, then run JavaScript and TypeScript.

## 8. Review findings fixed on this branch

| Finding | Fix |
| --- | --- |
| Eager manager import pulled the engine label and runtime path into the main bundle, failing the existing PWA check | Lazy-load `execution.ts`; move `ENGINE_LABEL` out of `limits.ts` |
| Geometry/title board updates could stop a live run | `noteExecutableChange` is a no-op when the executable snapshot is unchanged |
| Shared Playground runner could show a previous node result | Playground ignores results until it starts its own job |
| Completion map could retain large results after R2 fan-out | `claimResult` releases the job-owned record after delivery |

## 9. Tradeoffs and limitations

- Code-note conversion requires an explicit JavaScript or TypeScript language on the note. Auto-detected code notes stay inert until the language is chosen.
- Graph clipboard remains capped at 1,500,000 characters.
- Create result note uses the existing 1 MiB text import limit.
- Read-only tabs can inspect and copy; they cannot apply, run, or materialize.
- This is not a full security audit. Guest evaluation can still run during extraction bounds already accepted in R1.

## 10. How to test locally

```sh
bun install
CI=1 bun run build
bunx vite preview --host 127.0.0.1 --port 4180 --strictPort
```

Open http://127.0.0.1:4180/canvas/

JS example — title Normalize URLs, input `["%68ello", "%77orld", "hello"]`:

```js
const normalized = input.map(s => decodeURIComponent(s).toLowerCase());
console.log("Items", normalized.length);
[...new Set(normalized)].sort()
```

Expected value: `["hello", "world"]`.

TS example — title Filter services, input `[{"name":"api","healthy":true},{"name":"db","healthy":false}]`:

```ts
interface Service { name: string; healthy: boolean }
const services = input as Service[];
services.filter(s => !s.healthy).map(s => s.name)
```

Expected value: `["db"]`.

Automation uses the existing `{ command: '...', ...fields }` envelope:

```json
[
  {"command":"create_script","ref":"s","x":120,"y":80,"title":"Normalize","language":"javascript","source":"String(input).trim()","inputText":"\" hello \""},
  {"command":"edit_script","id":"$s","title":"Normalize string"}
]
```

## 11. Human acceptance checklist

All items: **NOT TESTED BY USER**.

1. New Script Node is easy to find, looks native and starts idle. Automated equivalent: PASS (`create-script`).
2. JS normalization example succeeds with correct result and console. Automated equivalent: PASS (`js-normalize`).
3. TS filtering example succeeds; type errors are shown and don't execute. Automated equivalent: PASS (`ts-filter`, `ts-type-error`).
4. JSON input editing/invalid JSON; saved draft reopened intact. Automated equivalent: PASS (`invalid-input-saved`).
5. Language switch, name, code editor controls, Cmd/Ctrl+Enter and copy work. Automated equivalent: partial PASS (`language-switch`); keyboard/copy remain for human check.
6. Apply/close/save/discard/cancel work; dirty Run commits once; editor does not hijack board shortcuts. Automated equivalent: partial PASS (`dirty-run`).
7. Full results, false/0/null/empty string, errors and logs render correctly. Automated equivalent: partial PASS (`false-result`, `materialize-empty`).
8. Compact Run/Stop and expanded Run/Stop operate on same script. Automated equivalent: partial PASS (`compact-run`, `stop-loop`).
9. Infinite loop stops; timeout recovers; next script succeeds. Automated equivalent: PASS (`stop-loop`).
10. Running a script while moving/panning the board feels responsive. Automated equivalent: partial PASS (`many-scripts` pan 198 ms).
11. Second script cannot unexpectedly run concurrently or overwrite first result. Automated equivalent: PASS (`one-slot`).
12. Editing executable content clears old result; geometry/color changes don't. Automated equivalent: partial PASS (`edit-clears-result`).
13. Copy full valid result and create normal result note; empty string supported; stale/unsupported materialize blocked. Automated equivalent: partial PASS (`materialize-empty`, `edit-clears-result`).
14. Materialized result note is independent, undoable, and usable by existing computation steps. Automated equivalent: not fully covered.
15. Creating a script from a JS/TS code note leaves source note unchanged; ordinary notes stay inert. Automated equivalent: PASS (`code-note-convert`).
16. Drag, resize, collapse if supported, group/ungroup, move groups, styling, physical links and selection work. Automated equivalent: not fully covered.
17. Duplicate/paste script or group creates independent idle copy. Automated equivalent: unit PASS.
18. Delete, undo/redo, group deletion preserve data without resurrecting execution. Automated equivalent: not fully covered in Chrome.
19. Search title/source/date and X-ray work; input/result not indexed. Automated equivalent: partial PASS (`search-source`, `search-skips-input`).
20. Reload persists source/config; results reset; no run on open. Automated equivalent: PASS (`reload-idle`).
21. Existing schema-19 ZIP loads; schema-20 ZIP roundtrip preserves scripts and old attachments. Automated equivalent: unit PASS.
22. Malformed/future/oversized import or paste fails safely. Automated equivalent: unit PASS.
23. Script protection/mirror creation not allowed; protected text cannot be copied into script via conversion. Automated equivalent: unit PASS.
24. Script cannot be an existing Alchemy step input; existing built-in chains still work. Automated equivalent: unit PASS.
25. AI create/edit script, batch refs, read metadata and undo work; no new AI execution capability. Automated equivalent: unit PASS.
26. Read-only tab inspects but cannot run/modify; writer lock loss stops active job and preserves recovery. Automated equivalent: partial PASS (`readonly-tab`).
27. PWA update remains accessible and safe during dirty edit and running script. Automated equivalent: PASS (`pwa-update-dirty`, `pwa-update-running`).
28. First offline JS and TS runs after fresh cached production install work. Automated equivalent: PASS (`offline-js`, `offline-ts`).
29. Dark/light, mobile layout, and many-node board usability. Automated equivalent: PASS (`light-theme`, `mobile-layout`, `many-scripts`).
30. Standalone R1 Playground unchanged, including drafts, diagnostics and first offline TS. Automated equivalent: R1 suite 26/26 PASS, plus `playground-still-works`.
31. Mirrors, PDF scroll, ZIP Suitcases, voice, images, drawing, notes, old search/AI access and backup/undo functionality still work. Automated equivalent: existing unit suite PASS; full human regression remains.
32. No unexpected network traffic, no board mutation from execution alone, no derived runtime state in backup/clipboard. Automated equivalent: partial PASS (`no-remote-network`); ZIP/clipboard unit PASS.

Stop after push for independent review and human browser acceptance.
