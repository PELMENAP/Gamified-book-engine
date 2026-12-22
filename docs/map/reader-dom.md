# Reader DOM: rendering, observers, pacing and position
Root: `packages/reader-dom/src`. Package: `@gbe/reader-dom`. Tests: `packages/reader-dom/test/`. Requirements: `docs/SPEC.md` sections 3, 8, 11.

## Entry points

| File | Defines |
|---|---|
| `packages/reader-dom/src/render.ts` | `renderChapter`, `RenderedChapter`, `DEFAULT_VIRTUALIZE_ABOVE_BLOCKS` (350), `DEFAULT_WINDOW_RADIUS` (80) |
| `packages/reader-dom/src/observer.ts` | `createVisibilityObserver`, `VisibilitySample`: `IntersectionObserver` primary block tracking |
| `packages/reader-dom/src/position.ts` | `captureReadingPosition`, `restoreReadingPosition`: batched read and post-`fonts.ready` restore |
| `packages/reader-dom/src/pacing.ts` | `resolveEffectivePace`, `createPacingController`: 3 reader modes and manual `word` span stepping |
| `packages/reader-dom/src/pager.ts` | `createPager`, `splitPages`, `createWheelGesture`: whole paragraphs on pages, one step per gesture |
| `packages/reader-dom/src/scroll-frame.ts` | `attachScrollFrame`, `detachScrollFrame`, `onScrollEvent`, `onScrollFrame`, `getScrollFrameState` |
| `packages/reader-dom/src/presentation.ts` | `applyPresentationClasses`, `attachPresentationDecorations`: `faces`, `voices`, `threads`, `atlas` DOM layer |
| `packages/reader-dom/src/announcer.ts` | `createLiveAnnouncer`: polite `.gbe-sr-only` live region for cards, locks, interrogations, mutations, audio cues |
| `packages/reader-dom/src/index.ts` | The only public surface of the package |
| `packages/reader-dom/test/fake-dom.ts` | Zero-dependency DOM stub for unit testing |
| `packages/reader-dom/test/reader-dom.test.ts` | Text-node safety, virtualization, position fallback, pacing, `prefers-reduced-motion`, scroll-frame tests |
| `packages/reader-dom/test/pager.test.ts` | Page splitting properties and wheel gestures |
| `packages/reader-dom/test/presentation.test.ts` | Presentation class isolation, text-node-only decorations, `threads` jump, clean `dispose()` |
| `packages/reader-dom/test/announcer.test.ts` | Polite live announcer templates, repeat alternation, unvirtualized `screenReaderMode` ghost prefix |

## Data flow

1. `renderChapter` builds all blocks in one `DocumentFragment` using text nodes only and swaps into `container` via `replaceChildren()`.
2. `createVisibilityObserver` ranks revealed blocks by intersection area.
   It passes visible bounds, including the next unrevealed block, to `setVisibleRange` when a pacing controller is supplied.
   In a long chapter, slot intersections mount the window. Only intersections of the actual paragraphs count toward visibility and dwell.
3. `createPacingController` reveals through `initialBlockId` and clamps `initialTempoWords` to the current paragraph. The PWA resolves missing blocks before initialization.
4. `restoreReadingPosition` resolves fallback via `resolveReadingPosition`, mounts the target and awaits `document.fonts.ready`.
   It reopens the target window if necessary before measuring once and writing scrollTop once.
5. `captureReadingPosition` uses the active paragraph when passed a paced state. Flow uses the first visible block in the current flow segment at the viewport edge.
6. `createPager` measures blocks once per layout change, hides other pages with `is-off-page` and drives the same pacing controller.
   It overrides `mountWindow`, so jumps to a block turn to its page. Wheel, keys, taps and swipes each give one step.
7. `scroll-frame.ts` coalesces scroll events to one `requestAnimationFrame` tick using module-level typed arrays.

## Invariants

- Text reaches the DOM only via `createTextNode`; no HTML sinks, no inline styles, no `content-visibility: auto`, no storage access.
- One uninterrupted wheel movement gives at most one step, and steps are at least 600 ms apart. A page taller than the window scrolls to its end first.
- A page break never separates a heading from the next block. A block taller than the window gets its own page.
- Virtualization activates only when `!screenReaderMode && resolved.blockCount > virtualizeAboveBlocks` (default `350`).
- A mounted `.gbe-vslot` forms a flow root so its measured height includes paragraph margins. `ResizeObserver` caches positive slot heights in a `Float32Array`.
- A released slot uses a non-focusable empty SVG with the measured height. Unmeasured slots use the stylesheet's empty-slot estimate.
- Released slots stay hidden from accessibility tools. A focused control keeps its paragraph mounted outside the regular window until focus moves and the window shifts.
- Destroying the chapter disconnects size observation.
- Zero auto-advance timers in `pacing.ts`; every step comes from explicit reader input; `prefers-reduced-motion` shows `word` spans whole.
- Optional `blockPaces` follows rendered block order. Missing entries use `scenePace`. Forced flow and paragraph settings override authored scene modes.
- In authored mode, consecutive flow blocks scroll freely. Reader input at the visible boundary enters the next or previous paced block. Observation alone never advances the text.
- A tempo span in authored flow interrupts that segment for manual word steps. Reduced motion keeps the span whole and scrolling uninterrupted.
- `scroll-frame.ts` allocates nothing and performs zero layout reads inside `onScrollEvent` and `onScrollFrame`.
- `reader-dom` never registers a `copy` handler or calls `preventDefault` on copy events.
- `attachPresentationDecorations` inserts text nodes only (zero inline styles or external images) and `dispose()` restores exact block text.
- `screenReaderMode: true` disables virtualization and prefixes `gbe-ghost` runs with a `.gbe-sr-only` label (`Прежняя версия: `).

## Hot paths
Listed in [docs/map/HOT_PATHS.md](HOT_PATHS.md): `packages/reader-dom/src/scroll-frame.ts` (`onScrollEvent`, `onScrollFrame`).
