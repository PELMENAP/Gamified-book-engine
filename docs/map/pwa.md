# Encrypted web reader
Root: `apps/pwa`. Package: `@gbe/pwa`. Tests: `apps/pwa/test/`. Output: `dist/pwa`. Budget: 122 880 bytes gzip JS excluding `packs/`, `audio/`, `v/`.

## Entry points

| File | Defines |
|---|---|
| `apps/pwa/index.html` | Strict CSP meta tag, external stylesheet and module entry (`lang="ru"`) |
| `apps/pwa/vite.config.ts` | Vite config (`base: './'`, `outDir: '../../dist/pwa'`, `target: 'es2022'`, `modulePreload: { polyfill: false }`) |
| `apps/pwa/src/styles.css` | Tokens, fonts and shared parts of the [visual style](../DESIGN.md), themes, contrast, reduced motion, 44 px targets |
| `apps/pwa/src/memory.ts`, `apps/pwa/src/memory.css` | `prepareMemory` and `mountMemory` handle [highlights, recap and text cards](../memory.md) |
| `apps/pwa/src/traces.ts`, `apps/pwa/src/traces.css` | `mountTraces` previews a manually copied link and imports trace marks for the current chapter |
| `apps/pwa/src/main.ts` | Bootstraps `mountPwaApp` on `#app` and registers the service worker in production builds |
| `apps/pwa/src/web-audio.ts` | `createWebAudioSource` reads same-origin public loops by their compiled digest |
| `apps/pwa/src/page-controls.ts`, `apps/pwa/src/page-controls.css` | `mountPageControls` adds the ribbon, page buttons and a counter that can move above the buttons on narrow screens |
| `apps/pwa/src/fonts/` | Literata and Golos Text subsets and `OFL.txt` |
| `apps/pwa/src/reading-controls.ts`, `apps/pwa/src/reading-controls.css` | `mountReadingControls` provides a visible manual advance control for stepped pacing |
| `apps/pwa/src/activation.ts`, `apps/pwa/src/activation.css` | `activateWebLibrary` gates access on the stored edition key or code activation and shows pack installation progress |
| `apps/pwa/src/web-shell.ts` | `registerWebShell` reports worker installation and waiting updates on the disclosure screen |
| `apps/pwa/install/` | Installation metadata `reader.webmanifest` and icons `reader-192.png`, `reader-512.png`, `reader-maskable-512.png`, `apple-touch-icon.png` |
| `apps/pwa/src/scene-sound.ts` | `mountSceneSound` connects visible scenes to audio buses, pulse and textual cues |
| `apps/pwa/src/chapter-navigation.ts` | `findSavedChapter` locates a block. `resolveSavedPosition` recovers a missing block. `mountChapterNavigation` adds chapter controls |
| `apps/pwa/src/knowledge-locks.ts` | `mountKnowledgeLocks` renders optional passages after an answer or recovery with a wrapped key |
| `apps/pwa/src/locks.css` | Styles for knowledge lock controls and passages |
| `apps/pwa/src/chapter-cache.ts` | `createChapterCache` retains the open chapter and one idle preload from the same signed edition |
| `apps/pwa/src/glossary.ts` | `attachGlossary` opens definitions beside words |
| `apps/pwa/src/reading.ts` | `beginReading` freezes time and stages. `switchReadingLocale`, `resumeRecap` and `resumePacing` reuse the visit. `mountVersions` rebuilds prior stages |
| `apps/pwa/src/interrogations.ts` | `mountInterrogations` keeps answer drafts separate from committed laws |
| `apps/pwa/src/telemetry.ts` | `attachTelemetry` credits active time while reading and observes copies when logging is enabled |
| `apps/pwa/src/portrait.ts` | `renderPortrait` shows eligible authored claims and a neutral fallback |
| `apps/pwa/src/scene-exchange.ts`, `apps/pwa/src/scene-exchange.css` | `mountSceneExchange` previews a known scene locally under the shared cards and laws |
| `apps/pwa/src/finale.ts` | `renderFinale` presents coverage. `nextRun` resets choices and retains reading history |
| `apps/pwa/src/translations.ts` | `decodeTranslations` and `validateTranslationRuns` read localized variants for this chapter |
| `apps/pwa/src/glossary.css`, `apps/pwa/src/interrogations.css`, `apps/pwa/src/memory.css` | Reader controls and annotations |
| `apps/pwa/src/styles.d.ts` | CSS module declaration for feature stylesheets |
| `apps/pwa/src/web-chapter.ts` | `decodeWebChapter` checks the decrypted chapter pair against the verified manifest and clears its input buffers |
| `apps/pwa/src/app.ts` | `mountReaderApp` receives a `ReaderPlatform` from the web or native entry and mounts the common reader with `DISCLOSURE_TEXT` and `PRIVACY_TEXT` |
| `apps/pwa/src/reader-presentation.ts` | `applySettingsClasses`, `renderFatalError`, `cardsUnlocked`, `needsCards`, `syncAudioBuses`, `attachReaderPresentation` |
| `apps/pwa/src/reader-view.ts` | `mountReaderView`: mounts chapter DOM, locks, glossary, interrogations, pacing, pager, memory, sound, observers, telemetry and traces |
| `apps/pwa/src/save-actions.ts` | `readSaveImportCandidate`, `exportReaderSave`: validated save import parsing and export dispatch |
| `apps/pwa/src/ir-decode.ts` | `decodeChapterIr`, `decodePwaMeta`, `PwaMeta`, `DecodeResult`: pure browser `IR_FORMAT = 1` decoder |
| `apps/pwa/test/ir-decode.test.ts` | Decoder tests including mismatched chapter pairs, malformed UTF-8, buffer clearing and Russian disclosure/privacy notice checks |

## Data flow

1. The web build ships encrypted packs and a pinned public key. The service worker caches the app shell. [Platform](platform.md) handles activation, manifest verification and pack storage.
2. `mountPwaApp` waits for `createWebCodeLicense` to confirm access via `createIndexedDbKeyPort`. Only new readers see the code form.
3. `createWebLibrary` opens the first chapter. `decodePwaMeta` and `decodeChapterIr` decode the payloads. Book, chapter, content version and block order must agree.
4. `migrateSave` validates saved state, falling back to `createInitialSave`. The first deck maps a saved permanent block ID to its chapter without storing chapter text.
5. The disclosure screen shows `DISCLOSURE_TEXT`, `PRIVACY_TEXT`, cards, settings and a start/continue button.
6. Opening the reader refreshes the chapter and deck together. Settings keep the current version. A stale asynchronous result cannot replace the mounted reader after navigation.
   A part without saved cards sets `newPart`, so the picker comes before its first page, after a restart and after an import too.
7. The reader builds a frozen `ReaderSnapshot`, calls `resolve` and `renderChapter`, binds pacing and observers and restores saved lock passages before `restoreReadingPosition`.
8. The app captures position on `visibilitychange` (hidden), `pagehide` and before leaving the reader. Pacing changes debounce-save in IndexedDB.
   The page layout is the default. `settings.layout = 'scroll'` restores one long column. Screen reader mode always uses the column.
   The sticky highlight bar is excluded from the visible area.
9. Chapter controls leave the current reader mounted while loading. After a successful move the new chapter starts at its first visible block and cards follow the part.
   In page mode only the pager advances to the next chapter. The chapter toolbar retains the previous chapter action. The column has both actions where available.
10. Idle prefetch begins after rendering. Unmounting disposes passage controls. Leaving the page clears the chapter cache unless the browser retains the live page.
11. Card hints travel with the active chapter. The picker receives synchronized preview and cost maps when the chapter changes.
12. The reader offers local progress export on a return visit. Import bounds the file before reading, presents a summary and writes the replacement after confirmation.
    A failed initial save read suspends automatic writes.

## Invariants

- CSP forbids `unsafe-inline`, `unsafe-eval`, inline scripts/styles, external origins, `object-src`, and form actions.
- Text reaches the DOM only through `document.createTextNode` and `@gbe/reader-dom`; no `innerHTML` or `style=` attributes.
- No `content-visibility: auto` and no `preventDefault` in any `copy` handler.
- Reader modules never import `@gbe/compiler` or `node:*`. The app has no plaintext chapter endpoint.
- Settings apply via root CSS classes (`gbe-theme-*`, `gbe-contrast-high`, `gbe-font-simple`, `gbe-scale-*`, `gbe-lh-*`), zero inline styles.
- Presentation cards apply via `collectPresentationClasses` / `applyPresentationClasses` / `attachPresentationDecorations` without re-running `resolve`.
- Audio/pulse wire `@gbe/audio`, `createWebHaptics`, and `createWebAudioSession`, unlocking only on user click and using `.gbe-pulse-static` under `prefers-reduced-motion`.
- `pnpm check:a11y` runs `tools/check-a11y.ts` across 7 screens including activation and `screenReaderMode` (axe, landmarks, live region, keyboard, 44 px targets, CSP and console errors).
- Codes stay in memory and leave the input immediately on submit. Failure messages contain no code, key or book text.
- Trace links contain block flags. A reader opts into pauses and closing separately. The app waits for an explicit import and limits notes to the saved position.
- `decodeChapterIr` validates `IR_FORMAT = 1`, `EXPR_MAX_LENGTH`, `Int16Array` bounds, enum sets, and string/expression indices without throwing.

## Hot paths
Uses `attachScrollFrame` / `detachScrollFrame` from `@gbe/reader-dom` (`docs/map/HOT_PATHS.md`).

## Benchmark and Android handoff

- Desktop headless harness: `pnpm bench:pwa` (runs `tools/bench-pwa.ts` against `dist/pwa`, optional `--json <path>`).
- Checks cold start, chapter open, `para` input latency, scroll `longtask`, DOM stability, heap delta, reload survival, and zero CSP/console errors.
- Desktop/Playwright numbers are hints only (`docs/OPTIMIZATION.md` section 1), never proof of Stage 2 budgets.
- Android run: serve the web build over HTTPS on a mid-range Android and capture the same metrics in DevTools/Trace. WebCrypto and service workers need a secure context.
