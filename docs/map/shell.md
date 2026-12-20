# Shell: Preact UI, card selection, settings and error reports
Root: `packages/shell/src`. Package: `@gbe/shell`. Tests: `packages/shell/test/`. Requirements: `docs/SPEC.md` sections 7 and 11.

## Entry points

| File | Defines |
|---|---|
| `packages/shell/src/state.ts` | `createShellState`, `ShellState`, `ShellScreen`, `RecordedShellError`: signal-backed shell state and card/settings actions |
| `packages/shell/src/error-report.ts` | `buildSafeErrorReport`, `formatSafeErrorReport`, `SafeErrorReport`: sanitized JSON error report builder |
| `packages/shell/src/card-picker.tsx` | `CardPicker`, `formatCardCostLabel`: 4-of-N grid, preview slot, word-cost/uncovered notices, exclusion live notice |
| `packages/shell/src/settings-panel.tsx` | `SettingsPanel`: always-free accessibility settings, log toggle/clear, save export/import, Sense-card swap |
| `packages/shell/src/error-dialog.tsx` | `ErrorDialog`: read-only JSON preview modal with manual copy/close controls |
| `packages/shell/src/shell.tsx` | `Shell`, `renderShell`: composes disclosure, cards, settings, reader host, and error dialog |
| `packages/shell/src/index.ts` | The only public surface of the package |
| `packages/shell/test/shell.test.ts` | Privacy sanitization, preselect continuation, exclusion notices, `MAX_ACTIVE_CARDS`, Sense swap, settings |

## Data flow

1. Host app (`apps/pwa`) creates `ShellState` from loaded `DeckSource`, `partId`, `runN > 1`, saved cards, and `ReaderSettings`.
2. Card actions delegate strictly to `@gbe/core` (`getAvailableCards`, `preselectCards`, `toggleCard`, `swapSenseCard`, `validateCardSelection`).
3. When screen switches to `reader`, `Shell` mounts an empty `<article class="gbe-reader">` host and hands it to `@gbe/reader-dom`.
4. Settings changes propagate via `onSettingsChange`; the host applies root CSS classes and debounces persistence through `StoragePort`.
5. Error reports are built manually on request via `buildSafeErrorReport`, shown in full inside `ErrorDialog`, and copied only on user click.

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
