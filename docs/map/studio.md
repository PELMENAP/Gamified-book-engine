# Author studio
Root: `apps/studio`. Package: `@gbe/studio`. Tests: `apps/studio/test/` and `apps/studio/src/studio-decoder.test.ts`. Output: `dist/studio`.

## Entry points

| File | Defines |
|---|---|
| `apps/studio/index.html` | Strict CSP meta tag, external stylesheet and module entry (`lang="ru"`) |
| `apps/studio/vite.config.ts` | Vite config (`base: './'`, `127.0.0.1`), SSE `/api/studio/events`, `/api/studio`, build snapshot |
| `apps/studio/studio-backend.ts` | `buildStudioPayload`, `writeStudioSnapshot`, `resolveStudioBookDir`, `isInsideNotesDir`, `STUDIO_DEBOUNCE_MS` |
| `apps/studio/src/studio-decoder.ts` | `decodeStudioPayload`: pure browser validator reconstructing `Int16Array` expressions |
| `apps/studio/src/studio-app.tsx` | `StudioApp`: loading, SSE rebuilds, resolve orchestration and live `@gbe/reader-dom` host |
| `apps/studio/src/studio-controls.tsx` | `StudioControls`: sidebar controls for chapters, cards, laws, decay, time, runs, glossary and locale |
| `apps/studio/src/studio-snapshot.ts` | `SEASONS`, `maxBlockCount`, `buildStudioSnapshot`: pure snapshot builder from studio controls |
| `apps/studio/src/studio-predicates.tsx` | `studioInstructions` walks opcodes. `collectPredicates`, `localSnapshot` and `StudioPredicates` expose local conditions, locales and runs |
| `apps/studio/src/studio-comparison.tsx` | `StudioComparison` retains a local text snapshot by block ID and lists added, removed and edited paragraphs |
| `apps/studio/src/studio-mechanisms.tsx` | `StudioMechanisms` indexes scene metadata, blocks, layer variants, conditions and cues for the current chapter |
| `apps/studio/src/studio-lint-panel.tsx` | `StudioLintPanel`: matrix stats, card cost/coverage table, diagnostics list |
| `apps/studio/src/main.ts` | Mounts `StudioApp` on `#app` |
| `apps/studio/src/styles.css` | Responsive 3-column layout, >= 44 px targets, keyboard focus, dark/light scheme |
| `apps/studio/test/studio-backend.test.ts` | Fixture payload, `notes/` exclusion, broken `.bmd` error reporting |
| `apps/studio/src/studio-decoder.test.ts` | Valid payload decode and fail-closed invalid IR checks |

## Data flow

1. In dev mode (`pnpm studio`, optional `GBE_BOOK_DIR`), `vite.config.ts` serves `/api/studio?chapter=<id>` with `Cache-Control: no-store`.
2. Editing `.bmd` or `.yaml` outside `notes/` triggers a debounced (`150 ms`) SSE `rebuild` event on `/api/studio/events`.
3. Every card/law/decay/night/season/`run.n`/glossary toggle re-resolves instantaneously in the browser via `@gbe/core` `resolve`.
4. During `vite build`, `studio-backend.ts` emits the neutral fixture snapshot into gitignored studio-data.json.
5. `StudioApp` falls back gracefully to static studio-data.json when opened without the dev server.
6. `pnpm studio:demo` reads every chapter of `book/demo/` on loopback through `previewDemo`. The deck and laws come from `book/`. Portrait files appear only in the reader.
7. Local studio responses include valid translated runs for the selected chapter. The build always uses the neutral fixture.
8. The open mechanism list joins source anchors to the current resolved block IDs. Layer variants inherit the scene of their target.
   A scene jump uses its first visible member in resolved order. Comparison and mechanism jumps mount the virtualized window before focusing the paragraph.
9. Memory flags and facts affect only the local snapshot.
   Switching books or chapters clears those overrides and the comparison baseline. See the [author walkthrough](../authoring.md#inspect-a-variant).

## Invariants

- `apps/studio/src/` never imports `@gbe/compiler` or `node:*` (`tools/boundaries.json`).
- Any directory named `notes` is skipped during chapter discovery and file watching, and rejected as `GBE_BOOK_DIR`.
- Strict CSP forbids `unsafe-inline`, `unsafe-eval`, inline scripts/styles, and external origins.
- The reader uses `@gbe/reader-dom` text nodes. Studio controls and comparisons render text through Preact children. No `innerHTML` or `style=` attributes.
- Dev and preview servers bind to `127.0.0.1` by default; `book/demo/` and `book/notes/` never enter `dist/studio`.

## Hot paths
None. Studio is an authoring tool outside reader device budgets (`docs/OPTIMIZATION.md` section 6).
