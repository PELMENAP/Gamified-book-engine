# Author studio
Root: `apps/studio`. Package: `@gbe/studio`. Tests: `apps/studio/test/` and `apps/studio/src/studio-decoder.test.ts`. Output: `dist/studio`.

## Entry points

| File | Defines |
|---|---|
| `apps/studio/index.html` | Strict CSP meta tag, external stylesheet and module entry (`lang="ru"`) |
| `apps/studio/vite.config.ts` | Vite config (`base: './'`, `127.0.0.1`), SSE `/api/studio/events`, `/api/studio`, build snapshot |
| `apps/studio/studio-backend.ts` | `buildStudioPayload`, `writeStudioSnapshot`, `resolveStudioBookDir`, `isInsideNotesDir`, `STUDIO_DEBOUNCE_MS` |
| `apps/studio/src/studio-decoder.ts` | `decodeStudioPayload`: pure browser validator reconstructing `Int16Array` expressions |
| `apps/studio/src/studio-app.tsx` | `StudioApp`: 3-column controls and live `@gbe/reader-dom` host |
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

## Invariants

- `apps/studio/src/` never imports `@gbe/compiler` or `node:*` (`tools/boundaries.json`).
- Any directory named `notes` is skipped during chapter discovery and file watching, and rejected as `GBE_BOOK_DIR`.
- Strict CSP forbids `unsafe-inline`, `unsafe-eval`, inline scripts/styles, and external origins.
- Text reaches the DOM only through `@gbe/reader-dom` text nodes; zero `innerHTML` or `style=` attributes.
- Dev and preview servers bind to `127.0.0.1` by default; `book/demo/` and `book/notes/` never enter `dist/studio`.

## Hot paths
None. Studio is an authoring tool outside reader device budgets (`docs/OPTIMIZATION.md` section 6).
