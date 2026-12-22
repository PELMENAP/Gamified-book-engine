# Shell: Preact UI, card selection, settings and error reports
Root: `packages/shell/src`. Package: `@gbe/shell`. Tests: `packages/shell/test/`. Requirements: `docs/SPEC.md` sections 7 and 11.

## Entry points

| File | Defines |
|---|---|
| `packages/shell/src/state.ts` | `createShellState`, `ShellState`, `ShellScreen`, `RecordedShellError`: signal-backed shell state and card/settings actions |
| `packages/shell/src/error-report.ts` | `buildSafeErrorReport`, `formatSafeErrorReport`, `SafeErrorReport`: sanitized JSON error report builder |
| `packages/shell/src/card-picker.tsx` | `CardPicker`, `formatCardCostLabel`: the table of cards, the hand with its empty places, cost and coverage, preview, exclusion live notice |
| `packages/shell/src/settings-panel.tsx` | `SettingsPanel`: accessibility, log controls, save exchange and replacement confirmation, Sense-card swap |
| `packages/shell/src/ornament.tsx` | `Ornament` and `ornamentPaths` draw a symmetric stamp from an id |
| `packages/shell/src/error-dialog.tsx` | `ErrorDialog`: modal read-only JSON preview with keyboard focus containment, manual copy and focus return |
| `packages/shell/src/shell.tsx` | `Shell`, `renderShell` and `unmountShell` manage disclosure, cards, settings, reader host and the error dialog |
| `packages/shell/src/index.ts` | The only public surface of the package |
| `packages/shell/test/shell.test.ts` | Privacy sanitization, full hand before a part, exclusion notices, `MAX_ACTIVE_CARDS`, Sense swap, settings |

## Data flow

1. Host app (`apps/pwa`) creates `ShellState` from loaded `DeckSource`, `partId`, `runN > 1`, saved cards, and `ReaderSettings`.
2. Card actions delegate strictly to `@gbe/core` (`getAvailableCards`, `preselectCards`, `toggleCard`, `swapSenseCard`, `validateCardSelection`).
3. When screen switches to `reader`, `Shell` mounts an empty `<article class="gbe-reader">` host and hands it to `@gbe/reader-dom`.
4. Settings changes propagate via `onSettingsChange`. The host applies root CSS classes and debounces persistence through `StoragePort`.
   The disclosure screen displays the optional `offlineStatus` supplied by the host.
5. Error reports are built manually on request via `buildSafeErrorReport`, shown in full inside `ErrorDialog`, and copied only on user click.
6. `exportReminder` exposes the host's optional backup prompt on the disclosure screen.
   Export and postponement are explicit actions. `saveImport` holds the validated summary and host actions for replacing the current save.
   The reader can export the current progress or cancel before applying a replacement.
7. Page changes focus the heading, a returning control or the reader article.
   The article receives focus with scrolling suppressed so position restoration controls the viewport.
   Escape follows Back on the card picker, closes settings or cancels an idle replacement. Native input and select interactions keep their own Escape handling.
8. The report opens on its heading. Tab and Shift+Tab cycle through its scrollable contents and buttons. Escape or Close returns focus to the opener.
9. `newPart` defaults to false. The host can set it before opening the picker with the preceding selection filtered for the destination part.
   While it is set, `openReader` always shows the cards first. The start button waits for `handReady`: exactly `requiredCards` compatible cards.
   Entering the reader clears the flag. A proposed full hand needs one confirmation.
   Cost summaries describe each card independently in this chapter. The preview separates additions and removals.

10. The optional `exit` prop adds a host action to the title page and the reader bar. The store uses it to return to the shelf.

## Invariants

- Preact never renders chapter paragraphs; book text reaches the DOM only through `@gbe/reader-dom` text nodes.
- Zero `innerHTML`, zero raw HTML injection, zero inline `style=` attributes, zero storage or Capacitor imports.
- Zero hardcoded book card IDs; titles, blurbs, groups, and exclusions come strictly from `DeckSource`.
- Every accessibility setting is free to every reader and never gated by a card.
- `simplifyVoices` is a free signal toggle that adds `gbe-voices-simple` without removing any active card.
- `screenReaderMode` is a free signal toggle that defaults `simplifyVoices` on and keeps `voices` active.
- Optional `cardCosts` and `cardPreviews` render as text nodes only and warn when `covered === false` so the reader never wastes a slot.
- `buildSafeErrorReport` strips quotes and Cyrillic text snippets and excludes `facts`, `highlights`, `chapters`, `locks`, and `position`.
- Error reports never auto-send; every interactive control meets >= 44 CSS px touch target and keyboard focus rules.

## Hot paths
None. Shell screens are warm/cold paths; scroll frames live in `@gbe/reader-dom` (`docs/map/HOT_PATHS.md`).
