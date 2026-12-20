# Unencrypted PWA reader
Root: `apps/pwa`. Package: `@gbe/pwa`. Tests: `apps/pwa/test/`. Output: `dist/pwa`. Budget: 122 880 bytes gzip JS excluding `packs/`, `audio/`, `v/`.

## Entry points

| File | Defines |
|---|---|
| `apps/pwa/index.html` | Strict CSP meta tag, external stylesheet and module entry (`lang="ru"`) |
| `apps/pwa/vite.config.ts` | Vite config (`base: './'`, `outDir: '../../dist/pwa'`, `target: 'es2022'`, `modulePreload: { polyfill: false }`) |
| `apps/pwa/src/styles.css` | Accessible reader and disclosure styles, system theme/contrast/reduced-motion, 44 px targets |
| `apps/pwa/src/main.ts` | Bootstraps `mountPwaApp` on `#app` |
| `apps/pwa/src/app.ts` | `mountPwaApp`, `DISCLOSURE_TEXT`, `PRIVACY_TEXT`: mounts `@gbe/shell`, wires IndexedDB, save import/export, and `@gbe/reader-dom` |
| `apps/pwa/src/ir-decode.ts` | `decodeChapterIr`, `decodePwaMeta`, `PwaMeta`, `DecodeResult`: pure browser `IR_FORMAT = 1` decoder |
| `apps/pwa/test/ir-decode.test.ts` | Positive/negative decoder tests and Russian disclosure/privacy notice checks |
| `packages/compiler/src/export-json.ts` | `exportChapterJson`: build-time CLI writing fixture JSON and meta.json into apps/pwa/public/packs |

## Data flow

1. `prepare:content` runs `packages/compiler/src/export-json.ts` on `packages/compiler/test/fixtures/` to emit gitignored packs/ch01.json and packs/meta.json.
2. `mountPwaApp` creates IndexedDB storage (`createIndexedDbStorage`) and clock (`createWebClock`), requests persistence, and fetches packs/meta.json and packs/ch01.json.
3. `decodePwaMeta` and `decodeChapterIr` validate both payloads fail-closed and reconstruct `Int16Array` expression bytecodes.
4. Saved state is loaded and validated with `migrateSave` (falling back to `createInitialSave`).
5. First screen shows `DISCLOSURE_TEXT`, `PRIVACY_TEXT`, pacing selector (`authored` / `flow` / `para`), and a start/continue button.
6. Opening the chapter builds a frozen `ReaderSnapshot`, calls `resolve` and `renderChapter`, binds pacing/observer/scroll-frame, and calls `restoreReadingPosition`.
7. Position is captured and saved on `visibilitychange` (`hidden`), `pagehide`, and returning to the disclosure screen; pacing changes debounce-save in IndexedDB.

## Invariants

- CSP forbids `unsafe-inline`, `unsafe-eval`, inline scripts/styles, external origins, `object-src`, and form actions.
- Text reaches the DOM only through `document.createTextNode` and `@gbe/reader-dom`; no `innerHTML` or `style=` attributes.
- No `content-visibility: auto` and no `preventDefault` in any `copy` handler.
- `apps/pwa` never imports `@gbe/compiler` or `node:*`; fixture JSON generation happens strictly at build time.
- Settings apply via root CSS classes (`gbe-theme-*`, `gbe-contrast-high`, `gbe-font-simple`, `gbe-scale-*`, `gbe-lh-*`), zero inline styles.
- Presentation cards apply via `collectPresentationClasses` / `applyPresentationClasses` / `attachPresentationDecorations` without re-running `resolve`.
- Audio/pulse wire `@gbe/audio`, `createWebHaptics`, and `createWebAudioSession`, unlocking only on user click and using `.gbe-pulse-static` under `prefers-reduced-motion`.
- Accessibility check: `pnpm check:a11y` runs `tools/check-a11y.ts` (axe, landmarks, live region, keyboard `Tab`, targets >= 44 px, zero CSP/console errors across 6 screens incl. `screenReaderMode`).
- Generated apps/pwa/public/packs files are gitignored and never contain `book/notes/` or `book/demo/` text.
- `decodeChapterIr` validates `IR_FORMAT = 1`, `EXPR_MAX_LENGTH`, `Int16Array` bounds, enum sets, and string/expression indices without throwing.

## Hot paths
Uses `attachScrollFrame` / `detachScrollFrame` from `@gbe/reader-dom` (`docs/map/HOT_PATHS.md`).

## Benchmark and Android handoff

- Desktop headless harness: `pnpm bench:pwa` (runs `tools/bench-pwa.ts` against `dist/pwa`, optional `--json <path>`).
- Checks cold start, chapter open, `para` input latency, scroll `longtask`, DOM stability, heap delta, reload survival, and zero CSP/console errors.
- Desktop/Playwright numbers are hints only (`docs/OPTIMIZATION.md` section 1), never proof of Stage 2 budgets.
- Android run: build `dist/pwa`, serve it over HTTPS or LAN (or open via WebView/Chrome on a mid-range Android), capture the same metrics in DevTools/Trace and record them in the Stage 2 report.
