# Core: expression evaluator, resolver and reader state
Root: `packages/core/src`. Package: `@gbe/core`. Tests: `packages/core/test/`. Formats: `docs/formats/expr.md`, `docs/formats/ir.md`, `docs/formats/save.md`.

## Entry points

| File | Defines |
|---|---|
| `packages/core/src/expr-eval.ts` | `evaluate(program, snapshot, strings)`: postfix `Int16Array` boolean evaluator |
| `packages/core/src/resolve.ts` | `resolve(chapter, snapshot, out, glossary?, translations?)`, `createResolvedChapter`, `ResolvedGlossaryTable`, `ChapterTranslations` |
| `packages/core/src/save-log.ts` | `encodeBase64`, `decodeBase64`, `encodeChapterLog`, `decodeChapterLog`, `remapChapterLog` |
| `packages/core/src/save.ts` | `createDefaultSettings`, `createInitialSave`, `migrateSave`, `SaveError`, `MigrateSaveResult` |
| `packages/core/src/snapshot.ts` | `buildReaderSnapshot`, `resolveReadingPosition`: frozen snapshot and fallback position |
| `packages/core/src/visits.ts` | `createChapterVisit`, `ChapterVisit`, `resolveReading`, `seenVersions` track visits, stage changes and prior readings |
| `packages/core/src/telemetry.ts` | `createReadingTelemetry` credits active reading and flags long copies. `summarizeReading` returns per-theme signal sums, sample sizes and revisited block counts. |
| `packages/core/src/cards.ts` | `getAvailableCards`, `validateCardSelection`, `preselectCards`, `toggleCard`, `swapSenseCard`, `requiredCardCount` |
| `packages/core/src/store.ts` | `createStoreAccount`, `buyBooks`, `returnBook`, `markBookOpened`, `topUpAccount`, `seriesOffers`, `accountBalance`, `readStoreAccount` |
| `packages/core/src/trace.ts` | `validateTraceCode` and `validateSceneCode` check imported values against `TraceScope` and `SceneScope` and return fresh data or null |
| `packages/core/src/presentation.ts` | `collectPresentationClasses`, `buildMotifIndex`, `findPreviousMotifOccurrence`, `buildAtlasEntries`, `SIMPLIFY_VOICES_CLASS` |
| `packages/core/src/index.ts` | The only public surface of the package |
| `packages/core/test/expr-eval.test.ts` | Per-opcode unit tests and fail-closed checks on malformed bytecode |
| `packages/core/test/resolve.test.ts` | Layer ordering, priority, whitespace, `core` invariants, decay clamping, `fast-check` properties |
| `packages/core/test/save.test.ts` | Base64 LE codec, log remapping, v1→v3 migration, future version and corrupt save rejection |
| `packages/core/test/snapshot.test.ts` | Frozen `ReaderSnapshot` semantics and `resolveReadingPosition` fallback cases |
| `packages/core/test/cards.test.ts` | Unit and `fast-check` property tests for deck availability, exclusions, preselect, and Sense swaps |
| `packages/core/test/store.test.ts` | Purchases, returns, discounts, damaged records and `fast-check` sequences that keep the balance above zero |
| `packages/core/test/trace.test.ts` | Trace and scene code validation, negative cases and `fast-check` fuzzing |
| `packages/core/test/visits.test.ts` | Decay stages, returns, recall, seen versions, telemetry limits and copy threshold |
| `packages/core/test/presentation.test.ts` | Presentation class purity across `resolve`, motif index navigation, and atlas entries |

## Data flow

1. `evaluate` runs `Int16Array` opcodes against `ReaderSnapshot` and `strings` using the module-level `Uint8Array(EXPR_MAX_STACK)`.
2. `migrateSave` validates untrusted JSON saves step by step (`v2` adds `settings.locale`, `v3` adds `settings.layout`), verifying log arrays via `decodeChapterLog`.
3. `buildReaderSnapshot` freezes a fresh `ReaderSnapshot` from a validated `SaveFile`, deck, laws, block ids, and explicit `TimeState`.
4. `resolve` applies `LAYER_ORDER`, `priority`, `core` invariants, clamped `decayStage`, step 8 `glossary`, and 3 whitespace rules into `out`.
5. `resolveReadingPosition` preserves offset for visible blocks or falls back to the nearest following visible block (or last visible block).

## Invariants

- Pure runtime: no DOM, storage, audio, clock, randomness or Capacitor (`tools/boundaries.json`).
- Base64 lives directly on `Uint8Array` (no DOM or Node base64 helpers); `dwellMs` is little-endian `Uint32Array` (`4 * N` bytes).
- Zero per-call allocation in `evaluate`: `EVAL_STACK` is a reusable module-level `Uint8Array(EXPR_MAX_STACK)`.
- Fail closed in `evaluate` (returns `false`) and `migrateSave` (returns structured errors without throwing; rejects `schemaVersion > SAVE_SCHEMA_VERSION`).
- `OP_LAW_EQ` uses 1-based value indices; `LAW_UNSET` (`0`) never matches any law value.
- `resolve` never modifies punctuation: only collapses repeated ASCII spaces, trims block edge spaces/tabs, and drops empty blocks.
- `core` blocks are never removed, never replaced by non-`core` blocks, and never modified by the `time` layer.
- `decayStage` clamps `snapshot.decayStages[block.index] ?? 0` to `[0, maxStage]` present among a block's `when`-matching runs.
- When `glossary` is passed, step 8 substitutes `stages[clamp(snapshot.glossaryStage, 0, stages.length - 1)]` and preserves `ResolvedRun.word`.
- `buildReaderSnapshot` copies all sets, maps, and typed arrays so later save mutations never affect an open chapter.
- [Translations](../formats/translations.md) match snapshot locale, block ID and original run index. Missing entries use source text and glossary stages.
- With the log off, snapshot construction ignores logged flags and stages. Explicit highlights remain available.
- The reading tick credits only the active block, up to 1 second per tick and three expected reading times after activity.
- Speed starts at 200 words per minute. The rolling median uses the last nine completed observations of at least 20 words. Ghost runs do not affect word counts.
- Theme totals include seen blocks with positive dwell and resolved text. Each signal is the natural log of actual over expected dwell, clamped to ±2.
- Card selection rules read `group`, `unlockPart`, `excludes`, and `availableByPart` solely from `DeckSource` (zero hardcoded card IDs).
- Trace entries have unique block IDs and a single optional closing point. Scene codes need a locally seen scene in the requested chapter and compatible deck and law selections.
- `unlockedAll` exposes all cards while still capping selections at `MAX_ACTIVE_CARDS` (`4`); `toggleCard` rejects conflicts without mutating inputs.
- `requiredCardCount` is the size of the largest hand without exclusions, at most `MAX_ACTIVE_CARDS`, so the reader is never asked for an impossible hand.
- Store steps are pure and return the unchanged account with a refusal code when a step is not allowed.
- `swapSenseCard` replaces one selected `group === 'sense'` card with another available `sense` card in place, preserving all other slots.
- Presentation helpers never touch `resolve` text: `simplifyVoices` adds `SIMPLIFY_VOICES_CLASS` while keeping the card class active.

## Hot paths
None yet; `evaluate` allocates nothing and `resolve` reuses `out.blocks`, `out.runs`, and module-level scratch arrays.
