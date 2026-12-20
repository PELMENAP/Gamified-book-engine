# Reader DOM: rendering, observers, pacing and position
Root: `packages/reader-dom/src`. Package: `@gbe/reader-dom`. Tests: `packages/reader-dom/test/`. Requirements: `docs/SPEC.md` sections 3, 8, 11.

## Entry points

| File | Defines |
|---|---|
| `packages/reader-dom/src/render.ts` | `renderChapter`, `RenderedChapter`, `DEFAULT_VIRTUALIZE_ABOVE_BLOCKS` (350), `DEFAULT_WINDOW_RADIUS` (80) |
| `packages/reader-dom/src/observer.ts` | `createVisibilityObserver`, `VisibilitySample`: `IntersectionObserver` primary block tracking |
| `packages/reader-dom/src/position.ts` | `captureReadingPosition`, `restoreReadingPosition`: batched read and post-`fonts.ready` restore |
| `packages/reader-dom/src/pacing.ts` | `resolveEffectivePace`, `createPacingController`: 3 reader modes and manual `word` span stepping |
| `packages/reader-dom/src/scroll-frame.ts` | `attachScrollFrame`, `detachScrollFrame`, `onScrollEvent`, `onScrollFrame`, `getScrollFrameState` |
| `packages/reader-dom/src/presentation.ts` | `applyPresentationClasses`, `attachPresentationDecorations`: `faces`, `voices`, `threads`, `atlas` DOM layer |
| `packages/reader-dom/src/announcer.ts` | `createLiveAnnouncer`: polite `.gbe-sr-only` live region for cards, locks, interrogations, mutations, audio cues |
| `packages/reader-dom/src/index.ts` | The only public surface of the package |
| `packages/reader-dom/test/fake-dom.ts` | Zero-dependency DOM stub for unit testing |
| `packages/reader-dom/test/reader-dom.test.ts` | Text-node safety, virtualization, position fallback, pacing, `prefers-reduced-motion`, scroll-frame tests |
| `packages/reader-dom/test/presentation.test.ts` | Presentation class isolation, text-node-only decorations, `threads` jump, clean `dispose()` |
| `packages/reader-dom/test/announcer.test.ts` | Polite live announcer templates, repeat alternation, unvirtualized `screenReaderMode` ghost prefix |

## Data flow

1. `renderChapter` builds all blocks in one `DocumentFragment` using text nodes only and swaps into `container` via `replaceChildren()`.
2. `createVisibilityObserver` tracks visible block indices via `IntersectionObserver` and calls `mountWindow` when virtualized.
3. `restoreReadingPosition` resolves fallback via `resolveReadingPosition`, awaits `document.fonts.ready`, measures once, then writes scrollTop once.
4. `createPacingController` toggles reveal classes (`is-revealed`, `is-current`, `is-tempo-complete`) strictly on reader input events.
5. `scroll-frame.ts` coalesces scroll events to one `requestAnimationFrame` tick using module-level typed arrays.

## Invariants

- Text reaches the DOM only via `createTextNode`; no HTML sinks, no inline styles, no `content-visibility: auto`, no storage access.
- Virtualization activates only when `!screenReaderMode && resolved.blockCount > virtualizeAboveBlocks` (default `350`).
- Zero auto-advance timers in `pacing.ts`; every step comes from explicit reader input; `prefers-reduced-motion` shows `word` spans whole.
- `scroll-frame.ts` allocates nothing and performs zero layout reads inside `onScrollEvent` and `onScrollFrame`.
- `reader-dom` never registers a `copy` handler or calls `preventDefault` on copy events.
- `attachPresentationDecorations` inserts text nodes only (zero inline styles or external images) and `dispose()` restores exact block text.
- `screenReaderMode: true` disables virtualization and prefixes `gbe-ghost` runs with a `.gbe-sr-only` label (`Прежняя версия: `).

## Hot paths
Listed in [docs/map/HOT_PATHS.md](HOT_PATHS.md): `packages/reader-dom/src/scroll-frame.ts` (`onScrollEvent`, `onScrollFrame`).
