# Decision log

Append-only. Each entry: date, context, decision, reason, how to revert. Requirements: `docs/SPEC.md`.

## D-0001 · 2026-11-26 · Repository rules follow the TheRavine model
Context: the author asked for development principles, a file map and AI-agent rules modelled on the TheRavine repository.
Decision: `CLAUDE.md` with a routing table to `docs/map/`, `AGENTS.md` pointing to it, `PHILOSOPHY.md`, `docs/OPTIMIZATION.md`,
`docs/SECURITY.md`, `docs/PROMPT_TEMPLATE.md`, generated `docs/map/INDEX.md`, and a doc checker in CI.
Reason: agents read only the map of the touched area; the checker keeps maps true to the code.
Revert: documentation only.

## D-0002 · 2026-11-26 · The specification lives in the repository
Decision: the task prompt is stored verbatim as `docs/SPEC.md`; maps and guides link to its sections instead of copying them.
Reason: one source of truth for requirements. Revert: delete the file and inline the needed sections.

## D-0003 · 2026-11-26 · Tooling versions
Checked on npm: TypeScript 7.0.2, Vite 8.3.8, Vitest 5.1.2, fast-check 4.11.0, Capacitor 8.6.3, Preact 11.2.0,
`@preact/signals` 2.11.4, Playwright 1.65.1, Workbox 7.4.1, pnpm 12.23.0.
Decision: pin TypeScript 7, Vite 8, Vitest 5, fast-check 4 now; add the others at the stage that uses them, after a recheck.
pnpm is pinned to 10.28.0 (`packageManager`), the version present in the build environment; moving to 12 is a one-line change.
Reason: `tsc -b` with project references, `erasableSyntaxOnly` and `.ts` import rewriting pass on TypeScript 7.
Revert: change versions in `package.json`.

## D-0004 · 2026-11-26 · Tools are TypeScript run directly by Node
Decision: scripts in `tools/` are `.ts` files executed by Node ≥ 22.18 type stripping, with no build step or extra runner.
Reason: one language for the whole repository, no dependency to run checks. Constraint: erasable syntax only (no enums).
Revert: compile `tools/` with `tsc` to `.mjs`.

## D-0005 · 2026-11-26 · Package scope and source-first workspaces
Decision: packages are `@gbe/<name>`; `exports` points to `packages/<name>/src/index.ts`; `tsc -b` emits declarations only for type checks.
Reason: Vite and Vitest consume sources directly, so there is no package build in the edit loop.
Revert: add a build step and point `exports` to `dist/`.

## D-0006 · 2026-11-26 · Boundaries enforced twice
Decision: `tools/boundaries.ts` checks imports and forbidden globals per package from `tools/boundaries.json`; in addition
`format` and `core` compile without the `DOM` lib. Comments, HTML sinks, `eval`, `any` and copy blocking are checked by `tools/guard.ts`.
Reason: the spec requires a boundary linter; own scripts are smaller and faster than an ESLint setup and keep rules as data.
Revert: replace with ESLint rules of the same content.

## D-0007 · 2026-11-26 · IR additions to section 6
Decision: `CompiledChapter` gains `scenes: Scene[]` (pov, mood, pace, ambience, themes, decay rule per scene);
`Cue` is `{ kind, block, value }`; `ResolvedChapter` is a flat block and run list for allocation-free rendering.
Reason: section 6 leaves `Cue` and scene parameters undefined while sections 5 and 8 need them.
Revert: bump `IR_FORMAT` and move scene data into blocks.

## D-0008 · 2026-11-26 · Block ids are unique per book
Decision: 4 characters of base36 (`BLOCK_ID_PATTERN`), unique across the book, not per chapter.
Reason: `seen.<id>`, `marked.<id>`, traces and translations reference blocks without a chapter prefix; 1.6 million ids suffice.
Revert: bump `IR_FORMAT`, widen the pattern; existing ids stay valid.

## D-0009 · 2026-11-26 · Expressions are postfix `Int16Array` programs
Decision: opcodes and operand counts in `packages/format/src/expr.ts`, table in `docs/formats/expr.md`.
Reason: evaluation with a fixed stack and no allocation; compact in packs; no code execution.
Revert: bump `EXPR_FORMAT`.

## D-0010 · 2026-11-26 · Stage 0 probe is its own app
Decision: `apps/probe` measures WebCrypto, `CompressionStream`, storage of a non-extractable `CryptoKey`, audio start,
a 30,000-character chapter pipeline and scroll frames. It builds with `base: './'` so the same files run in Capacitor.
Reason: the stage 0 criterion needs numbers from real devices before pack code is written.
Revert: delete `apps/probe`; nothing depends on it.

## D-0011 · 2026-11-26 · The concept file is not in the repository yet
Context: the prompt refers to `Примерный концепт архитектуры сюжета.md`; only the prompt was provided.
Decision: `book/notes/README.md` names the expected path; the demo chapter waits for the concept file.
Revert: none needed.

## D-0012 · 2026-11-26 · Stage plan in the repository
Decision: `docs/ROADMAP.md` (Russian, like the TheRavine roadmap) splits `docs/SPEC.md` stages into prompt-sized tasks.
It is the only plan allowed in git; `CLAUDE.md` names the exception. `tools/docmap.json` excludes it from path checks,
because it names files of future stages. The resolver moves from stage 2 to task 1.5: the lint matrix needs it.
Revert: delete the file and the exception.

## D-0013 · 2026-11-28 · `.bmd` grammar choices left open by section 5
Context: task 1.1 turns the section 5 markup into an AST; the section leaves these points open.
Decision:
- Paragraph = consecutive non-blank lines; a blank line, a directive line or a line starting with `@` ends it. `^id` closes the last line only.
- `::scene{…}` has no `::end`: it lasts until the next `::scene` or the end of the file. `::core`, `::optional`, `::interrogation`, `::lock`, `::recap`, `::portrait`, `::print` need `::end` and may nest; a `::scene` inside an open block reports `missing-end` for that block.
- Parameters: required for `scene`, `interrogation`, `lock`; forbidden for `core`, `optional`, `end`; optional for `recap`, `portrait`, `print` until their stages define them. Parameters stay raw text.
- `alt` and `decay` variants are trimmed at both ends, including the space after the header colon and before `}`; the other span kinds keep every character after the first colon.
- `alt` takes exactly 2 variants, `decay` at least 2; an empty variant is legal. `{tempo word:}` accepts the mode `word` only, the value of `Run.tempo`.
- Whitespace between `@name` and the line, and before `^id`, is a separator and not text.
- Names: card, glossary form `[A-Za-z0-9_-]+`; glossary word `[\p{L}\p{N}_-]+`; speaker `[\p{L}\p{N}_-]+`. Stricter checks against the deck and glossary belong to 1.5 and 1.7.
- No escape for `{` and `}` exists in the spec, so a literal brace cannot be written yet; an unmatched `}` is an error.
- Layer directives (`::layer`, `::after`, `::replace`, `::remove`) are unknown directives until 1.5.
- Columns count UTF-16 units; a leading BOM takes none; `\r\n` and `\n` both end a line, and an inner paragraph newline is stored as `\n`.
Reason: each choice keeps the author's text intact and makes every error point at a single construct.
Revert: edit `packages/compiler/src/parser.ts` and `inline.ts`, regenerate the goldens with `GOLDEN_UPDATE=1`.

## D-0014 · 2026-12-02 · AGENTS.md is the single rule set, CLAUDE.md imports it
Context: `AGENTS.md` was a pointer to `CLAUDE.md`. Claude Code reads `CLAUDE.md` when both exist and Codex read a redirect; the rules sat in the Claude-specific file.
Decision: all tool-agnostic sections moved verbatim to `AGENTS.md`, with "Setup commands" and "Testing" added. `CLAUDE.md` is `@AGENTS.md` plus a short Claude section: the push retry rule and a fallback summary of the report format.
The report format became the output style `.claude/output-styles/report.md`, set as `outputStyle` in `.claude/settings.json`. `docs/PROMPT_TEMPLATE.md` names `AGENTS.md` as the source.
Adopted (Anthropic memory docs, read 2026-12-02): the `@AGENTS.md` import is the documented pattern for a project that already has `CLAUDE.md`. Rejected: a symlink `CLAUDE.md` → `AGENTS.md`, because Edit and Write refuse to write through it and Windows clones break it.
Reason: one rule set, no hop, no drift between agents.
Revert: move the sections back into `CLAUDE.md` and restore the pointer.

## D-0015 · 2026-12-02 · The map keeps what tools cannot see
Context: `docs/map/INDEX.md` listed every export with `file:line`, and a large-files map listed declarations of files over 400 lines. Both go stale on any edit and grep or the language server find the same facts.
Decision: `tools/docmap.ts` no longer generates the export table or the large-files file; the large-files map is deleted. `INDEX.md` keeps the packages table. The check that every backticked name in the maps occurs in the code is unchanged. Subsystem maps are unchanged. The 400-line soft limit for files stays a structural rule.
Reason: generated line numbers cost a commit on every code change and add a hop that a search does faster.
Revert: restore `generateLarge` and the export loop in `tools/docmap.ts` from git history.

## D-0016 · 2026-12-02 · Three skills, procedures only
Decision: `.claude/skills/` holds `device-budget`, `golden-update` and `pack-audit`; `.agents/skills/` holds copies for Codex, with an openai.yaml policy file switching off implicit invocation for the two with side effects. Rules stay in `AGENTS.md`.
`golden-update` first looks for `GOLDEN_UPDATE` in the code and stops when it is absent: no regeneration switch and no compiler goldens exist yet. It never regenerates `packages/crypto/vectors/pack-header.json`.
Not verified: the Codex skill location and the openai.yaml key come from earlier knowledge; the Codex documentation was not reachable from the session. Check both before relying on the copies.
Reason: skills load on demand and carry procedures; policy in skills would be read late or never.
Revert: delete both directories.

## D-0017 · 2026-12-02 · Guardrails: deterministic rules and hooks only
Context: `AGENTS.md` forbids reading `book/notes/`, committing secrets and irreversible steps, and nothing enforced it.
Decision: `.claude/settings.json` holds deny rules, ask rules and three command hooks (`.claude/hooks/`), described in `docs/SECURITY.md` section 8. The pre-tool hook also covers Read and Bash, because a Bash `cat` is the obvious way around a Read rule; it is a text match, not a parser. The Stop hook skips a clean working tree and yields when `stop_hook_active` is true, so it blocks once; Claude Code also caps consecutive Stop continuations at 8.
Rejected: prompt and agent hooks for enforcement. They are non-deterministic, cost tokens on every call and can be talked out of a verdict.
Accepted limits: deny rules are not an operating system boundary, so a sandbox stays required for untrusted input. Codex hooks need a trusted folder, so CI stays the primary enforcement and hooks are defense in depth. `WebFetch` is denied, so documentation lookups need a person to lift the rule. The Read deny on `book/notes/` also stops book-text tasks until the author lifts it.
Revert: delete `.claude/settings.json` and `.claude/hooks/`.

## D-0018 · 2026-12-02 · No vector or RAG retrieval over the code
Context: retrieval over an embedding index was considered for finding code.
Decision: not used; no embedding dependency, index or service is added.
Reason: neither Anthropic nor OpenAI recommends it for agentic coding; both lean on grep, file reads and language servers. An index needs a server or a model call, against "no required server" in `PHILOSOPHY.md`; the repository is small enough for grep, and the subsystem maps carry invariants and entry points.
Revert: add the index as a dev tool under `tools/` with a pinned dependency and a new entry here; it must never run in the reader.

## D-0019 · 2026-12-18 · Pin `yaml` 2.9.1 in `@gbe/compiler`
Context: task 1.2 needs YAML loaders and schema validators with exact `file:line:col` positions for mapping keys, sequence items and scalar nodes.
Checked on npm: `yaml` 2.9.1.
Decision: add exact-pinned `"yaml": "2.9.1"` to `packages/compiler/package.json` dependencies.
Reason: `yaml` parses into a full AST with `LineCounter`, preserves byte/character ranges on keys, items and scalars, has zero runtime dependencies, ships TypeScript types and is already allowed in `tools/boundaries.json` for `packages/compiler`.
Revert: remove `yaml` from `packages/compiler/package.json`, run `pnpm install` and replace the parser wrapper in `packages/compiler/src/yaml-reader.ts`.

## D-0020 · 2026-12-18 · `book ids` CLI entry, CSPRNG IDs and `tombstones.yaml` quoting
Context: task 1.3 needs non-destructive block ID assignment, a release check and tombstone tracking before the full CLI in task 1.8.
Decision:
- `tombstones.yaml` stays under `SOURCE_FORMAT = 1` (`format`, `ids`) and `serializeTombstones` double-quotes every 4-char base36 ID, sorted ascending and unique.
- `assignBlockIds` defaults to `node:crypto` `randomBytes` with unbiased rejection sampling (`byte < 252`) and accepts an injectable `nextId` for deterministic tests; deletion→tombstone recording uses an optional `previousIds` set rather than a hidden state file.
- `packages/compiler/src/cli-ids.ts` is the minimal standalone entry (`node packages/compiler/src/cli-ids.ts [bookDir] [--check]`, wired as `book:ids`), strictly skipping `notes/` and using forward-slash relative paths.
- `tombstones.yaml` in `book/` is created only when tombstones are present, keeping the repository clean when none exist.
Reason: quoting prevents YAML 1.2 from parsing valid base36 IDs such as `0000`, `1e23`, `true` or `null` as non-strings; `randomBytes` avoids `Math.random` bias; skipping a hidden state file keeps git history and `tombstones.yaml` as the single source of truth; keeping `cli-ids.ts` narrow lets task 1.8 mount it into the unified `book` CLI without rework.
Revert: delete `packages/compiler/src/cli-ids.ts`, `tombstones.ts`, `block-ids.ts`, `docs/formats/tombstones.md` and the `book:ids` script.

## D-0021 · 2026-12-18 · Expression bytecode conventions and fail-closed evaluator
Context: task 1.4 implements the postfix `Int16Array` expression compiler in `@gbe/compiler` and `evaluate` in `@gbe/core` under `EXPR_FORMAT = 1`.
Decision:
- `OP_LAW_EQ` value indices start at `1` (index in `LawSource.values` plus `1`), reserving `0` for `LAW_UNSET` so an unset law never matches.
- `OP_RUN_EQ` accepts non-negative integers `0..32767` so operands fit in signed `Int16Array` without changing `EXPR_FORMAT`.
- `evaluate(program, snapshot, strings)` reuses a module-level `Uint8Array(EXPR_MAX_STACK)` stack (zero allocation per call) and fails closed (returns `false`) on malformed/truncated bytecode, stack underflow/overflow, unknown opcode, or final stack depth other than `1`.
- Boolean `OP_AND` and `OP_OR` pop both operands in postfix order because `EXPR_FORMAT = 1` has no jump opcodes; all leaf opcodes are pure and side-effect free.
Reason: keeps `EXPR_FORMAT = 1` intact, avoids per-frame allocations in `@gbe/core` and guarantees invalid bytecode never throws or reads uninitialized state.
Revert: bump `EXPR_FORMAT`, update `docs/formats/expr.md`, `packages/compiler/src/expr-compile.ts` and `packages/core/src/expr-eval.ts`.

## D-0022 · 2026-12-18 · Resolver in stage 1.5, layer lowering and JSON IR codec
Context: task 1.5 lowers `.bmd` scenes and layer files into `CompiledChapter` and adds `resolve(chapter, snapshot, out)` in `@gbe/core`.
Decision:
- The resolver lives in stage 1 (task 1.5) rather than stage 2 because the linter matrix (task 1.7) needs it.
- Layer files are parsed via `parseLayerBmd`, keeping `parseBmd` and existing `.bmd` scene goldens unchanged. When `::layer` omits `layer=`, it is inferred from the filename (`*.law-*`, `*.run-*`, `*.memory-*`, `*.decay-*`, `*.time-*`, else `*.<name>.bmd` → `card`) and then from the `when` expression prefix. Default `priority` is `0`.
- Inline `{+card:}`, `{-card:}`, `{alt card: A | B}`, `{if expr:}`, `{decay: ...}`, and `{tempo word:}` lower directly to `Run` metadata; nested conditions combine with `OP_AND`. `{w word}` / `{w word.form}` remain literal placeholder text until glossary resolution in task 1.6.
- `decodeCompiledChapter` / `encodeCompiledChapter` use deterministic JSON under `IR_FORMAT = 1` with `exprs: number[][]` reconstructed to `Int16Array[]` and `exprs[0]` reserved for constant `OP_TRUE`.
- In `resolve`, `decayStage` clamps `snapshot.decayStages[block.index] ?? 0` to `[0, maxStage]` present among a block's active runs, whitespace normalization performs only the three spec operations (collapse repeated ASCII spaces across adjacent runs, trim block edge spaces/tabs, drop empty blocks), and `core` invariants are enforced again at resolve time.
Reason: keeps `IR_FORMAT = 1` intact, satisfies `docs/SPEC.md` section 6 without touching punctuation, and reuses `out` buffers cleanly.
Revert: move `resolve.ts` or replace `ir-codec.ts` with a binary codec by bumping `IR_FORMAT` and updating `docs/formats/ir.md`.

## D-0023 · 2026-12-18 · Unified `book` CLI and `parse → merge → validate → lint → build` pipeline
Context: task 1.8 adds the unified compiler entry point ahead of glossary (1.6) and linter (1.7) so authors can inspect resolved plain text and run smoke goldens.
Decision:
- `packages/compiler/src/cli.ts` (`pnpm book`) mounts `ids` (delegating straight to `runBookIdsCli`, keeping `book:ids` intact) and `build`.
- `runChapterPipeline` executes `parse → merge → validate → lint → build` in fixed order; `lint` is an explicit empty hook until task 1.7, and `--target=encrypt` fails with a message pointing to task 4.3.
- Scene files are `parts/<part>/<chapter>/<name>.bmd` (one dot); layer files are `<name>.<layer>.bmd` (two or more dots). Directories named `notes` are always skipped.
- `buildSnapshot` validates card/law IDs strictly against the loaded `deck.yaml` and `laws.yaml` (no hardcoded book IDs in engine code), using 1-based law indices (`0` = `LAW_UNSET`, `D-0021`).
- `renderChapterText` concatenates runs verbatim per block, separates blocks with a blank line, and ends with a single LF newline (or `''` when empty).
Reason: keeps one pipeline for text review, linter (1.7), and encryption (4.3) without coupling engine code to any specific book.
Revert: remove `cli.ts`, `pipeline.ts`, `text-output.ts` and the `book` script in `package.json`.

## D-0024 · 2026-12-18 · Glossary indexing, bare `{w word}` rule and optional `resolve` parameter
Context: task 1.6 resolves `{w word}` / `{w word.form}` against `glossary/*.yaml` and applies stage display templates at step 8 of `resolve` without bumping `IR_FORMAT = 1`.
Decision:
- `createGlossaryTable` sorts words and form keys in ascending code-unit order to assign deterministic `wordIndex` (`0..N-1`) and `formIndex` (`0..M-1`), rejecting duplicate `GlossaryEntry.word` entries.
- Bare `{w word}` resolves strictly to the `nom` form key; if absent, compilation fails with `glossary-error`.
- `selectGlossaryStageIndex(entry, chapterId)` picks the latest stage with `from <= chapterId` (defaulting to stage `0` when none precedes `chapterId` or when `stages` is empty).
- `formatGlossaryDisplay` performs a linear single-pass literal replacement of `{word}` and `{gloss}` without regex backtracking or punctuation changes.
- In `compileChapter`, `Run.text` stores the inflected form (`word`), `Run.word` stores `wordIndex`, and `Run.wordForm` stores `formIndex`. Any `{w ...}` reference without a `GlossaryTable` fails with `glossary-error`.
- `resolve(chapter, snapshot, out, glossary?)` accepts an optional `ResolvedGlossaryTable` instead of adding a glossary table to `CompiledChapter`, keeping `IR_FORMAT = 1` intact. When `glossary` is passed, step 8 substitutes `stages[clamp(snapshot.glossaryStage, 0, stages.length - 1)]` while preserving `ResolvedRun.word`.
- In `pipeline.ts`, omitting `snapshot.glossaryStage` selects each word's active stage for the chapter via `selectGlossaryStageIndex`; specifying `snapshot.glossaryStage` overrides the stage uniformly across all words.
Reason: keeps `IR_FORMAT = 1` backward-compatible, prevents silent fallback on missing Russian cases, and preserves numeric word IDs for tap-to-define in task 5.2.
Revert: remove `packages/compiler/src/glossary.ts` and the optional `glossary` parameter from `resolve`.

## D-0025 · 2026-12-19 · Compiler linter scopes, punctuation rules and pairwise fallback
Context: task 1.7 implements the three-scope linter (global matrix, local predicates, whole-book data flow), Russian punctuation boundary checks, and card word-cost reports without modifying `IR_FORMAT = 1`.
Decision:
- Source locations for diagnostics come from a sidecar `ChapterSourceMap` returned by `compileChapter` (`blockPos`, `scenePos`, `modPos`), keeping `CompiledChapter` and `IR_FORMAT = 1` unchanged.
- Global matrix enumerates valid card sets of size `0..MAX_ACTIVE_CARDS` over `affectsText` cards respecting `excludes`, multiplies by referenced law values (`1..N`, with `LAW_UNSET` always covered in baseline), extreme `decay` stages (`0` and max), and `time.night`, pruning unreferenced axes and capping at `MAX_MATRIX_VARIANTS = 4096`.
- Local predicate checks enumerate all combinations up to 8 predicates (and product `<= 256`; `run.n` uses `1` and `2`, `time.season` uses `SEASON_*`, `factEq` tests unset plus referenced values); above that threshold they switch to a deterministic greedy pairwise covering array with a `pairwise-fallback` warning.
- Punctuation checks report only (never mutate text): space before `, . ! ? : ; ) »`, doubled punctuation except ellipsis (`...` / `…`) and expressive `!?` / `?!`, missing space after `. ! ? …` before a letter, and empty dialogue dashes (`—` / `–` with no word chars).
- Whole-book data flow requires every `seen.<id>` and `fact.*` read to have a preceding source on the chapter/block path and warns when a `fact.*` block lacks an unconditional fallback run. Sensitive-theme portrait checks flag default or caller-supplied reproach patterns until full portrait mechanics land in task 6.2.
Reason: keeps runtime free of lint matrix cost (`docs/OPTIMIZATION.md`), avoids spamming duplicate diagnostics across variants, and flags Russian span-boundary punctuation issues where the author wrote them.
Revert: remove `packages/compiler/src/lint*.ts` and restore the empty lint hook in `packages/compiler/src/pipeline.ts`.

## D-0026 · 2026-12-19 · `SaveFile` schema v2, pure base64 LE log codec and frozen snapshots
Context: task 2.1 needs `ReaderSettings.locale`, untrusted save validation/migration, content-update log remapping, and frozen `ReaderSnapshot` assembly inside `@gbe/core` without DOM or Node globals.
Decision:
- Bump `SAVE_SCHEMA_VERSION` from `1` to `2` in `packages/format/src/save.ts` and add `locale: Locale` to `ReaderSettings`.
- Step-by-step migration `v1 → v2` fills `settings.locale` with `options.defaultLocale` when absent or empty; `schemaVersion > SAVE_SCHEMA_VERSION` is rejected with `unsupported-version` without throwing.
- `packages/core/src/save-log.ts` implements RFC 4648 base64 directly on `Uint8Array` (no `atob`/`btoa`/Buffer) and encodes `dwellMs` as little-endian `Uint32Array` (`4 * N` bytes) and `visits`, `flags`, `decayStage` as `Uint8Array` (`N` bytes).
- `buildReaderSnapshot` copies `seen`, `marked`, `copied`, `facts`, `laws`, and `decayStages` into fresh containers so later save mutations never affect an open chapter; `time` is passed explicitly as input (never read from a clock). Unknown card IDs in `activeCards`/`cardsByPart` are safely ignored to tolerate deck updates without crashing saved state.
- `resolveReadingPosition` keeps `offset` when `position.block` is visible, otherwise picks the nearest following visible block from `chapterBlockOrder` with `offset: 0`, falling back to the last visible block in `resolved` (or `null` if empty).
- Validation bounds for `ReaderSettings`: `fontScale` in `0.5..3`, `lineHeight` in `1..3`, `lastOpenedAt >= 0` finite.
Reason: keeps `@gbe/core` free of DOM/storage/clock/randomness, matches `docs/SECURITY.md` fail-closed save import rules, and prevents live mutation or lost reading positions across updates.
Revert: revert `SAVE_SCHEMA_VERSION` to `1`, remove `locale` from `ReaderSettings`, and remove `save-log.ts`, `save.ts`, `snapshot.ts` from `@gbe/core`.

## D-0027 · 2026-12-19 · Platform ports, web adapters, export interval and `fake-indexeddb` 6.2.9
Context: task 2.2 defines all 9 platform ports and implements the Stage 2 web adapters (`StoragePort`, `ClockPort`, `SharePort`) plus safe save export/import helpers in `@gbe/platform`.
Checked on npm: `fake-indexeddb` 6.2.9.
Decision:
- Pin `"fake-indexeddb": "6.2.9"` in root `devDependencies` and allow it in `tools/boundaries.json` `testImports` only (production boundaries unchanged).
- Keep `@gbe/platform` decoupled from `@gbe/core`: `importSaveJson` accepts a caller-supplied `validate` callback and enforces a default 1 MiB UTF-8 byte cap before `JSON.parse`.
- `createIndexedDbStorage` stores `SaveFile` records in database `gbe-reader` (object store `saves`, version `1`) with serialized write transactions; `deleteLog(bookId)` atomically clears `chapters`, `highlights`, and `lastOpenedAt` while preserving `settings` and `locks`.
- `createWebClock` treats local hours `< 6 || >= 22` as `night: true` and maps months `12,1,2` → winter, `3,4,5` → spring, `6,7,8` → summer, `9,10,11` → autumn.
- `shouldPromptSaveExport` defaults to a 7-day reminder interval (`7 * 24 * 60 * 60 * 1000` ms).
- `createWebShare` uses `navigator.share` (mapping `AbortError` to `'cancelled'`) and `navigator.clipboard.writeText` without touching `copy` event handlers or calling `preventDefault`.
Reason: covers all Stage 2 web storage/clock/share requirements with deterministic unit tests and strict security boundaries.
Revert: remove `fake-indexeddb` from `package.json` and `tools/boundaries.json`, and revert `packages/platform/src/`.

## D-0028 · 2026-12-19 · Plain-DOM reader, virtualization window, pacing and zero-dependency fake DOM
Context: task 2.3 implements `@gbe/reader-dom` rendering, `IntersectionObserver` visibility, position restore, pacing modes, and the zero-allocation scroll frame handler.
Decision:
- Render chapters in one `DocumentFragment` using `createTextNode` only; apply presentation via classes (`gbe-block`, `gbe-line`, `gbe-core`, `gbe-word`, `gbe-tempo`, `gbe-ghost`) with zero inline styles and no `content-visibility: auto`.
- Virtualization uses `DEFAULT_VIRTUALIZE_ABOVE_BLOCKS = 350` and `DEFAULT_WINDOW_RADIUS = 80` wrapper slots (`.gbe-vslot`), disabled whenever `screenReaderMode` is `true`.
- `resolveEffectivePace` lets reader settings `'flow'` and `'para'` override scene pace, while `'authored'` uses `scenePace`. Under `'para'` and `'word'`, stepping happens strictly on explicit reader input (keyboard, wheel, click/tap, vertical swipe) with zero timers; `prefers-reduced-motion: reduce` marks `word` spans complete immediately.
- `scroll-frame.ts` keeps all per-frame state in module-level `Float64Array(4)` and `Uint8Array(2)` with named module-level handlers (`onScrollEvent`, `onScrollFrame`) and zero layout reads.
- Unit tests use a zero-dependency DOM stub (`packages/reader-dom/test/fake-dom.ts`) rather than adding `jsdom` or `happy-dom`.
Reason: meets CSP, accessibility, and allocation rules with zero new runtime or test dependencies.
Revert: revert `packages/reader-dom/` and remove the `reader-dom` rows from `AGENTS.md`, `docs/map/README.md`, and `docs/map/HOT_PATHS.md`.

## D-0029 · 2026-12-19 · Unencrypted PWA reader, strict CSP and build-time fixture JSON
Context: task 2.4 creates `apps/pwa` to read a compiled JSON chapter in the browser without encryption, with strict CSP and a 120 KB gzip JS budget.
Decision:
- Configure `apps/pwa/vite.config.ts` with `base: './'`, `outDir: '../../dist/pwa'`, `emptyOutDir: true`, `target: 'es2022'`, and `modulePreload: { polyfill: false }`.
- Enforce a strict CSP meta tag in `apps/pwa/index.html` (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'`); all UI and chapter content are built with `createTextNode` and external CSS, with zero inline scripts/styles and no `content-visibility: auto`.
- Generate chapter JSON (ch01.json) and meta.json under apps/pwa/public/packs at build time from the neutral Russian fixture `packages/compiler/test/fixtures/` via standalone `packages/compiler/src/export-json.ts`; keep that generated directory gitignored so no stale build artifacts or `book/notes/`/`book/demo/` text enter git or `dist/pwa`.
- Decode IR in the browser with pure `apps/pwa/src/ir-decode.ts` (`decodeChapterIr`, `decodePwaMeta`) validating `IR_FORMAT = 1`, `EXPR_MAX_LENGTH`, `Int16Array` ranges, enum sets, and array bounds fail-closed, keeping `apps/pwa` free of `@gbe/compiler` and `node:*`.
- Show the disclosure warning (text may change on return) and device-only privacy notice on the first screen alongside a persisted pacing selector (`authored`, `flow`, `para`).
Reason: proves the unencrypted browser reader end to end within strict CSP, privacy, and bundle-size boundaries without coupling browser code to compiler or Node APIs.
Revert: remove `apps/pwa/`, `packages/compiler/src/export-json.ts`, the `apps/pwa` entries in `tsconfig.json`, `tsconfig.test.json`, `tools/boundaries.json`, `.github/workflows/ci.yml`, `.gitignore`, `AGENTS.md`, `docs/map/README.md`, and delete `docs/map/pwa.md`.

## D-0030 · 2026-12-19 · Playwright 1.66.1 benchmark harness and honest Stage 2 gate
Context: task 2.5 adds a reproducible headless Chromium benchmark (`tools/bench-pwa.ts`) for `apps/pwa` to track cold start, chapter open time, input-to-next-paragraph latency under `para` pacing, longest main-thread task while scrolling, CSP/console errors, and optional heap delta.
Checked on npm: `playwright` 1.66.1 (updated from 1.65.1 noted in `D-0003`).
Decision:
- Pin `"playwright": "1.66.1"` in root `devDependencies` and add `"playwright"` to `tools.imports` in `tools/boundaries.json` (keeping `forbid: ["dom"]` for `tools` and all production package rules unchanged).
- Implement `tools/bench-pwa.ts` using an ephemeral `127.0.0.1:0` HTTP server with strict MIME types, always closed in `finally`. Pass browser-side probe snippets as string expressions to `page.evaluate` so `tools` keeps zero `DOM` lib dependency and stays free of forbidden globals under `tools/boundaries.ts`.
- Treat all desktop/Playwright timings strictly as desktop/headless hints (`docs/OPTIMIZATION.md` section 1). Keep task 2.5 open in `docs/ROADMAP.md` until the author measures the same budgets on a mid-range Android device.
Reason: provides a deterministic regression check for CSP, errors, pacing, and rendering latency while keeping Stage 2 claims honest.
Revert: remove `playwright` from `package.json` and `tools/boundaries.json`, delete `tools/bench-pwa.ts`, and remove its rows from `docs/map/tools.md` and `docs/map/pwa.md`.

## D-0031 · 2026-12-19 · Pure card selection rules, part caps and explicit exclusion rejection
Context: task 3.1 implements deck selection logic (`getAvailableCards`, `validateCardSelection`, `preselectCards`, `toggleCard`, `swapSenseCard`) in `@gbe/core` driven solely by `DeckSource`.
Decision:
- Parse `partId` strictly with `PART_ID_PATTERN` (`/^[0-9]{2}$/`) via base-10 `parseInt`; invalid `partId` yields no available cards unless `unlockedAll` is `true` (post-finale unlocks all cards while keeping `MAX_ACTIVE_CARDS = 4`).
- Filter eligible cards by `card.unlockPart <= partNumber` preserving `deck.cards` order, then cap to `deck.availableByPart[partId]` when that property is a non-negative integer smaller than the eligible count.
- Check exclusions symmetrically (`a.excludes.includes(b.id) || b.excludes.includes(a.id)`) even if source data is asymmetric.
- `toggleCard` rejects adding an excluded card with `{ ok: false, error: { code: 'excluded', cardId, otherCardId } }` rather than silently removing an already chosen card. Removing a selected card always succeeds and never mutates input arrays.
- `swapSenseCard` swaps two distinct `group === 'sense'` cards in place (preserving length and all non-Sense slots) and validates the resulting selection before accepting.
Reason: keeps selection logic deterministic, book-agnostic, non-mutating, and safe against accidental slot loss.
Revert: remove `packages/core/src/cards.ts`, `packages/core/test/cards.test.ts`, and its exports from `packages/core/src/index.ts`.

## D-0032 · 2026-12-20 · Preact 11.3.0 shell, signals 2.12.0, `@axe-core/playwright` 4.14.1 and privacy-safe error reports
Context: task 3.2 implements `@gbe/shell` with the 4-of-N card picker, always-accessible settings panel, manual privacy-safe error report view, and Playwright axe checks for `apps/pwa`.
Checked on npm: `preact` 11.3.0 (was 11.2.0 in `D-0003`), `@preact/signals` 2.12.0 (was 2.11.4 in `D-0003`), `@axe-core/playwright` 4.14.1.
Decision:
- Pin `preact` `11.3.0` and `@preact/signals` `2.12.0` in `packages/shell/package.json` with `jsx: "react-jsx"` and `jsxImportSource: "preact"` in `packages/shell/tsconfig.json`.
- Pin `@axe-core/playwright` `4.14.1` in root `devDependencies` and allow it in `tools.imports` in `tools/boundaries.json` (production package boundaries unchanged; `tools` keeps `forbid: ["dom"]`).
- Allow `@gbe/shell` in `apps/pwa` imports in `tools/boundaries.json`.
- Build shell state with `@preact/signals` delegating card operations strictly to `@gbe/core` (`getAvailableCards`, `preselectCards`, `toggleCard`, `swapSenseCard`, `validateCardSelection`). Preact never renders chapter paragraphs: it owns a plain DOM host node handed to `@gbe/reader-dom`.
- Build error reports strictly through `buildSafeErrorReport`, emitting only error name/code, sanitized short message (truncated to 160 chars, control/line chars stripped, potential quote/text snippets redacted), app version, runtime label, `contentVersion`, `schemaVersion`, active card count, and boolean/enum settings flags. Never auto-send; always display the exact JSON before manual copy/export.
- Apply reader settings (`theme`, `contrast`, `font`, `fontScale`, `lineHeight`) via root CSS classes in `apps/pwa/src/styles.css` (zero inline `style=` attributes, strict CSP preserved).
Reason: keeps the shell small, accessible, CSP-safe, and free of book text leaks while meeting the 120 KB gzip JS budget.
Revert: revert `packages/shell/src/`, `tools/check-a11y.ts`, `docs/map/shell.md`, and restore plain-DOM `apps/pwa/src/app.ts`; remove pinned dependencies from `package.json`, `packages/shell/package.json`, and `tools/boundaries.json`.

## D-0033 · 2026-12-20 · Data-driven presentation layer (`faces`, `voices`, `threads`, `atlas`)
Context: task 3.3 implements presentation cards using `CardSource.presentationClass` without affecting resolved text or hardcoding book card IDs in engine code.
Decision:
- Derive root presentation classes purely via `collectPresentationClasses(deck, activeCards, { simplifyVoices })` in `@gbe/core`, deduplicated and sorted lexicographically. When `simplifyVoices` is `true`, append `gbe-voices-simple` while keeping the card's own `presentationClass` active.
- Build motif navigation purely via `buildMotifIndex` and `findPreviousMotifOccurrence` over `Block.themes` bits `0..30` across surviving blocks in `ResolvedChapter`.
- Compute scene margin metadata purely via `buildAtlasEntries` from `CompiledChapter.scenes` and surviving blocks, omitting empty scenes.
- Keep `SAVE_SCHEMA_VERSION = 2` unchanged; expose `simplifyVoices` as a free shell signal preference in `SettingsPanel` (not gated by any card).
- Attach DOM decorations via `attachPresentationDecorations` in `@gbe/reader-dom` using text nodes only (zero `innerHTML`, zero inline `style=`, zero external images). Its `dispose()` removes only added nodes/attributes/classes, restoring original block text byte-for-byte.
- Add `applyPresentationClasses` managing only its own class set on a root element via a `WeakMap` so toggling cards never clobbers theme/contrast/pacing classes and never re-runs `resolve`.
Reason: satisfies `docs/SPEC.md` sections 6, 7, and 11 with strict CSP safety, accessibility, and zero text mutation.
Revert: remove `packages/core/src/presentation.ts`, `packages/reader-dom/src/presentation.ts`, their tests, the `simplifyVoices` toggle in `@gbe/shell`, and the presentation CSS blocks in `apps/pwa/src/styles.css`.

## D-0034 · 2026-12-20 · Audio engine fades, zero-alloc envelopes, lazy buffers and visual pulse fallback
Context: task 3.4 implements `@gbe/audio` and the web adapters for `HapticsPort` and `AudioSessionPort` in `@gbe/platform`.
Decision:
- Store all envelope state in module-level typed arrays in `packages/audio/src/envelope-frame.ts` (`BUS_AMBIENCE = 0`, `BUS_MUSIC = 1`, `BUS_PULSE = 2`, `BUS_COUNT = 3`) using smoothstep arithmetic inside `stepEnvelopes(dtMs)` with zero per-frame allocations. Mid-fade retargeting always starts from `CURRENT_GAIN` so redirects never click.
- Default crossfade duration is `800 ms`; interrupt/resume fade duration is `120 ms`.
- Never instantiate or resume `AudioContext` until `unlock()` is called from an explicit user gesture. Cache decoded audio buffers lazily by track key and deduplicate in-flight loads.
- `createPulseController` always drives a visual pulse callback alongside optional haptics (`navigator.vibrate`), capping intensity and using a static indicator class under `prefers-reduced-motion`.
- `createWebAudioSession` listens to `visibilitychange`, `pagehide`, and optional `navigator.mediaDevices` `devicechange` without ever calling `getUserMedia`.
Reason: keeps sound strictly optional, click-free, low-memory, and accessible on devices without headphones or vibration.
Revert: remove `packages/audio/src/` (restore empty `index.ts`), `packages/platform/src/web-haptics.ts`, `packages/platform/src/web-audio-session.ts`, their tests, and the audio rows in `AGENTS.md`, `docs/map/README.md`, and `docs/map/HOT_PATHS.md`.

## D-0035 · 2026-12-20 · Neutral card previews, path containment and cost/coverage notices
Context: task 3.5 adds 16 neutral spoiler-free Russian preview files (`book/previews/*.bmd`), compiler preview validation, and word-cost / uncovered-chapter notices in `@gbe/shell`.
Decision:
- Keep every preview file inside `book/previews/<id>.bmd` on a neutral spoiler-free snippet with zero literal `{`/`}`, valid `.bmd` syntax, and clean Russian punctuation. Never bundle `book/previews/` into `dist/pwa/` so `tools/leakcheck.ts` stays clean.
- `validateCardPreviews(bookRoot, deck)` rejects absolute paths, drive-letter paths, and `..` traversal escaping `bookRoot`, parses every file with `parseBmd`, forbids literal braces, and checks Russian punctuation with `checkPunctuation`.
- `formatCardCostReport(cardCosts, cardCoverage?)` outputs deterministic added/removed/net word counts and flags `covered: false` cards explicitly.
- `CardPicker` accepts optional `cardCosts` and `cardPreviews` maps via props or `ShellState`, rendering text nodes only and displaying an advance warning when `covered === false` so the reader never wastes a slot.
Reason: satisfies `docs/SPEC.md` section 7 balance and preview requirements without leaking `book/` plaintext into `dist/pwa` or hardcoding card IDs in `@gbe/shell`.
Revert: remove `book/previews/`, `packages/compiler/src/previews.ts`, `packages/compiler/test/previews.test.ts`, and the optional `cardCosts`/`cardPreviews` hooks from `@gbe/shell`.

## D-0036 · 2026-12-20 · Author studio backend split, `GBE_BOOK_DIR`, SSE debounce and CI snapshot
Context: task 3.6 builds `apps/studio` so the author can toggle cards, laws, decay stages, time of day, season, `run.n`, and glossary stages beside the live linter report with hot rebuild on `.bmd`/`.yaml` edits.
Decision:
- Keep `apps/studio/src/` 100% browser-pure (zero `@gbe/compiler` or `node:*` imports) enforced by a dedicated `apps/studio/src` rule in `tools/boundaries.json`, while Node-side compilation lives in `apps/studio/studio-backend.ts` and `apps/studio/vite.config.ts`.
- Default `bookDir` to `packages/compiler/test/fixtures` and allow overriding via `GBE_BOOK_DIR` for local authoring; reject/skip any directory segment named `notes` at discovery, watch, and override time.
- Debounce SSE `rebuild` events on `/api/studio/events` by `150 ms` (`STUDIO_DEBOUNCE_MS`) and serve `/api/studio` with `Cache-Control: no-store`.
- During `vite build`, always emit the neutral fixture snapshot into gitignored `studio-data.json` so `dist/studio` works statically without bundling `book/demo/` or `book/notes/`.
- Bind Vite dev/preview server to `127.0.0.1` by default and enforce strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; ...`, zero `unsafe-inline`/`unsafe-eval`).
Reason: gives instant zero-round-trip variant toggling in the browser while preserving strict package boundaries, leak safety, and CSP compliance.
Revert: remove `apps/studio/`, its entries in `tsconfig.json`, `tools/boundaries.json`, `.gitignore`, `package.json`, `AGENTS.md`, `docs/map/README.md`, and delete `docs/map/studio.md`.

## D-0037 · 2026-12-20 · Screen reader mode, polite live announcer and text alternatives
Context: task 3.7 adds screen-reader mode (`screenReaderMode`) in `@gbe/shell` and `apps/pwa`, polite live-region announcements in `@gbe/reader-dom`, and Playwright accessibility-tree verification in `tools/check-a11y.ts`.
Decision:
- Keep `SAVE_SCHEMA_VERSION = 2` unchanged; expose `screenReaderMode` as a free shell signal preference in `SettingsPanel` (never gated by a card). Enabling it defaults `simplifyVoices` to `true` while keeping the `voices` card active and forces `renderChapter(..., { screenReaderMode: true })` (linear unvirtualized DOM even above `DEFAULT_VIRTUALIZE_ABOVE_BLOCKS`).
- Add `createLiveAnnouncer(container)` using `.gbe-sr-only` (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`, zero inline styles) with typed Russian announcement helpers for card changes, lock states, interrogations, mutated/ghost text, and audio/pulse cues. Repeat announcements alternate a trailing non-breaking space so screen readers re-read identical strings without timers.
- When `screenReaderMode` is `true`, prepend a `.gbe-sr-only` prefix (`Прежняя версия: `) inside `gbe-ghost` runs so mutated history is clear without color/opacity cues.
- Add an optional `onTextAlternative` hook on `createPulseController` so pulse events announce text alternatives via the live region.
- Extend `tools/check-a11y.ts` to verify landmarks, `<h1>`, polite live regions, keyboard flow, >= 44×44 px targets, axe, CSP, and console errors across both standard and `screenReaderMode: true`. Manual VoiceOver (iOS) and TalkBack (Android) runs remain required on real mobile hardware before closing Stage 7.4.
Reason: keeps every mechanic usable without sight, color, or sound while preserving strict CSP and honest hardware verification boundaries.
Revert: remove `packages/reader-dom/src/announcer.ts`, `packages/reader-dom/test/announcer.test.ts`, the `screenReaderMode` toggle in `@gbe/shell` and `apps/pwa`, and the `screenReaderMode` pass in `tools/check-a11y.ts`.

## D-0038 · 2026-12-20 · HKDF key hierarchy, pack codec, zip-bomb cap and `keyring.bin` layout
Context: task 4.1 implements Stage 4 WebCrypto pack encryption/decryption and `keyring.bin` in `@gbe/crypto` without touching `packages/crypto/vectors/pack-header.json`.
Decision:
- Derive CEK with HKDF-SHA256 (`salt = UTF-8(bookId)`, `info = UTF-8("gbe:cek:v1|" + chunkId + "|" + contentVersion)`), preview key `PK` (`info = "gbe:pk:v1"`), and wrapping keys (`info = "gbe:wrap:v1|" + purpose`).
- Derive opaque pack filenames from the first `16` bytes (`PACK_FILENAME_HMAC_BYTES`) of `HMAC-SHA256(masterKey, UTF-8(chunkId))` encoded with RFC 4648 lowercase base32 + `.bin`.
- Cap `inflateRaw` output at `DEFAULT_MAX_DECOMPRESSED_BYTES = 4 MiB` (`4 * 1024 * 1024`) to stop decompression bombs, cancelling the stream and returning `oversize`.
- Use a fixed binary `keyring.bin` format (`BKR1`, version `1`, `19 B` header as AES-256-GCM AAD, `53 B` fixed entries, max `1024` entries) defined solely in `packages/crypto/src/keyring-layout.ts` and documented in `docs/formats/keyring.md`.
- Keep all WebCrypto and `CompressionStream` calls behind replaceable helpers; real-device WKWebView checks (`task 0.2`) remain open before deciding whether a fallback behind `CryptoPort` is needed.
Reason: provides strict authenticated encryption, opaque filenames, zip-bomb resistance, and zero literal offsets with WebCrypto only.
Revert: remove `packages/crypto/src/keys.ts`, `compression.ts`, `pack.ts`, `keyring-layout.ts`, `keyring.ts`, `packages/crypto/vectors/pack-crypto.json`, `packages/crypto/test/pack-crypto.test.ts`, and `docs/formats/keyring.md`.

## D-0039 · 2026-12-20 · Signed manifest v1
Task 4.2 implements the existing `MANIFEST_FORMAT = 1` schema. The [wire format](formats/manifest.md) fixes field order and preserves array order.

Use WebCrypto ECDSA P-256 with SHA-256 and encode the 64-byte IEEE P1363 signature as 128 lowercase hex digits to reuse the digest codec.
Limit the UTF-8 document to 512 KiB by default and each file list to 2048 entries to bound verification and validation work.
Select a trusted public key locally and verify the exact bytes before parsing JSON so unauthenticated fields cannot drive loading.
Require unique basenames across packs and assets. Allow ASCII letters, digits, underscores, hyphens and interior single dots to exclude traversal, separators, drive prefixes and URL escapes.
Check file length and SHA-256 before use or decryption.

To revert, remove the manifest helpers, exports, tests and wire format documentation together.

## D-0040 · 2026-12-20 · Encrypted test channels and storage verification

Task 4.3 builds a full edition with `pnpm book build --target=encrypt --book=packages/compiler/test/fixtures --channel=web --test-keys`.
The web profile downloads packs with code licensing. The iOS and Android profiles bundle them with store-paid licensing and no service worker.
These profiles select data packaging only. They do not issue production keys, implement purchases or publish a release.

Scope local test keys to the book and edition under ignored `keys/gbe-test/` so rebuilding preserves the edition key and signing identity.
Losing MASTER makes compatible updates impossible. The public JWK is a build input for pinning in the app.
The reader must never take its trust anchor from the same untrusted download as the manifest.

For each chapter in declared reading order, emit an encrypted IR pack followed by an encrypted metadata pack of kind `deck`.
Use `chapter:<id>` and `deck:<id>` as chunk IDs. Sign the digests of both packs, the channel config and the keyring.
Reject lock containers before lowering their contents into a regular pack. Only replace recognized outputs belonging to a verified prior build, keeping web activation files.

CI checks all channels for private source fragments. A separate gate checks encrypted output and browser storage against the neutral compiler fixture.
The gate requires a saved reading position and reports counts without echoing matched text.
Use `pnpm check:leaks dist/web --fixture --reader` for the local fixture check after building the web channel and PWA.

To revert, remove the test channel command and its CI steps together, retaining the general output scan.

## D-0041 · 2026-12-20 · Activation on static hosting

Task 4.4 uses a separate 128-bit random code for every activation file. The [activation format](formats/activation.md) reuses the authenticated keyring layout.
The web adapter requests only the hashed name under `/v/` and bypasses the HTTP cache. Service workers must also bypass this directory.
The local edition key is a non-extractable AES-GCM key in IndexedDB scoped by book and edition.
Removing a hosted file stops new activations once the change reaches the host. Existing devices can still read offline.
Code sharing is an accepted risk.

Run `pnpm book codes --book=packages/compiler/test/fixtures --count=2 --test-keys` against a verified web test build.
The author selected a UTF-8 text export with one grouped code per line. Each batch also has an encrypted copy under a distinct key derived from MASTER.
Both files stay in the ignored local test key directory. Only encrypted activation files enter the web channel.
Treat the sales export as a secret and remove it after transfer to the sales platform.

To revert, remove the code command, activation codec and web adapters. Retain the author's private exports and key material.

## D-0042 · 2026-12-21 · Knowledge locks in encrypted editions

Task 4.5 separates lock paragraphs before the compiler interns strings. Their compiled IR has its own string table and authenticated pack.
Regular chapter and deck pairs stay in reading order. Lock packs follow them and have no edition keyring entry.
The regular IR keeps a structural marker at the first protected paragraph ID. The resolver still drops empty blocks.
The compiler checks each protected scene independently, so the public marker does not have to supply visible text.

The encrypted deck carries optional references to lock files and versioned copies of their content keys.
A user-entered answer requires one PBKDF2-HMAC-SHA256 derivation. AES-GCM authenticates each copy against its book, lock, content version and purpose.
A successful open stores only a newly wrapped content key in the existing save v2 lock entry.
A stale or invalid wrapper cannot unlock different content. Short answers remain vulnerable to guessing.

Require an explicit `--lock-iterations=<n>` on test builds containing locks. Accept 1 through 5,000,000 to bound work on imported records.
Test values do not establish the target device's 500 ms setting. A release must use a measurement from the Android probe.

To revert, restore the encrypted compiler's lock rejection and remove the lock codec, loader and associated tests.

## D-0043 · 2026-12-21 · Offline web editions

Pin workbox-build 7.4.1, checked in the registry on 2026-12-21. Use [generateSW](https://developer.chrome.com/docs/workbox/modules/workbox-build) only for the web shell.
The activated reader caches verified ciphertext separately by digest. An install publishes its signed manifest after checking all downloads and opening the requested pair.
A higher signed content version takes effect when opening a chapter. Settings keep the same chapter. An incomplete update leaves the last edition active.
A separate local test directory provides the fixture, signing pin and a single reusable test activation. Losing MASTER makes compatible updates impossible.
The test harness builds a second signed edition in a temporary directory, exercises an interrupted install and reopens both editions offline.
To revert, remove the web worker, build adapter and offline storage path together.

## D-0044 · 2026-12-21 · Reading order and chapter lifetime

Reader metadata v2 carries chapter order and a first-deck index of permanent block IDs. Legacy metadata maps to its own single chapter.
Use the position's ID to resume without decrypting every chapter or extending saves. Reuse an authenticated chapter only within the same signed edition and with an active key.
Keep one adjacent chapter in memory through idle preloading. Retain the current and preceding encrypted file sets across successful updates.
A knowledge lock can recover its saved wrapped key. The current hint field names a resource, so the reader uses neutral instructions until localized text is available.
To revert, disable preloading and switch navigation back to a single chapter.

## D-0045 · 2026-12-21 · Visits and the reader snapshot

A visit counts a revealed block once per chapter opening. Returning from settings preserves its time, stage and visit counters.
Compute stage changes from previous visits or a seen chapter, advance at most one authored stage and commit it when the block becomes visible.
The reading log keeps counters and stages. The previous version and the post-finale journal use the resolver with the current reading context at earlier stages.
Keep the feature selection in the deck's presentation classes. A card ID can change independently of its reader capability.
To revert, leave the saved log intact and render the original snapshot without the additional visit layer.

## D-0046 · 2026-12-21 · Author controls and private reading history

In reader metadata v2, localized glossary forms are scoped to the current chapter. Definitions stay available without a card.
Store interrogation choices as IDs, law values and facts. Only a scene exit commits a draft. The witness class enables authored responses.
A three-day gap or the first opening of a part enables its skippable recap. Highlights record permanent IDs and offsets.
A reading session credits revealed blocks by visible area. The speed estimate starts at 200 words per minute and uses the median of nine observations.
Copy events count only with the log enabled. They leave the clipboard untouched. Turning off and clearing the log stops collection.
Portrait claims require sufficient observations. A neutral alternative covers disabled logs and sparse evidence.
Trace links cover one chapter. The reader chooses any additional fields before copying a preview. Shared scene codes require local evidence of a complete scene.
The finale reports the fraction of base paragraph IDs seen and the number of parts per selected card. A new run keeps seen stages, highlights and opened locks.
To revert, remove the optional UI features and leave the existing ID-based save readable.

## D-0047 · 2026-12-21 · Mobile resources and store constraints

Consulted [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) sections 3.1.1 and 4.2 and [Google Play functionality policy](https://support.google.com/googleplay/android-developer/answer/9898783?hl=en) on 2026-12-21.
Use a store-paid test profile with locally bundled content. Keep license code entry and the worker in the web entry point.
Optional audio shows the transfer size before a reader action. The reader works without it. Native store purchases require a real entitlement provider and restoration.
Show reviewers the reader-specific interactions and offline use. Store acceptance is a separate decision by each reviewer.

The registry lists Capacitor 9 as latest. Stay on the project's Capacitor 8 line and pin core, CLI, Android and iOS to 8.7.1.
Use Filesystem 8.1.6 for private files, App 8.1.2 for lifecycle, Haptics 8.0.2 for pulses and Share 8.0.3 for explicit save exports.
Use [Capacitor Secure Storage](https://github.com/aparajita/capacitor-secure-storage) 8.0.1 for the OS-backed vault.
Splitting a test edition key inside an installable package only slows extraction. Keep the master and signing private key on the build machine.
To revert, remove the mobile workspace, its dependencies and the native implementations of the shared ports.

## D-0048 · 2026-12-21 · Canonical editions and local assembly

Build each static edition from its YAML choices in author-declared order. Reject missing or invisible print alternatives before rendering.
Keep the selected cleartext edition under editions-out, away from distributable encrypted resources. Use SOURCE_DATE_EPOCH for reproducible publication timestamps.
Translation templates are exclusive writes. Missing and stale translations fall back to the original block and are reported by the compiler.
The release command requires explicit test mode and writes isolated release directories. It never signs store binaries or publishes.
To revert, remove the extra CLI targets and retain the original sources, translation files and private test key directories.

## D-0049 · 2026-12-22 · Separate mobile test profiles

Keep paid access as the default. The optional IAP fixture uses distinct encrypted preview and full editions under the same signing pin.
Build the preview from an explicit prefix of whole chapters. Reject references to unreleased chapters. Keep preview progress in memory so that a preview lock wrapper never replaces one in the paid save.
Keep both the probe and the purchase projects separate from the paid project. Development sync builds fresh resources. A release handoff requires a matching channel and product descriptor.
The [Apple entitlement API](https://developer.apple.com/documentation/storekit/transaction/currententitlements) supplies the StoreKit 2 ownership stream. Use [Google Play Billing](https://developer.android.com/google/play/billing/integrate) for the Android provider, pinned to [9.2.1](https://developer.android.com/google/play/billing/release-notes) for the one-time product and offer APIs used by the bridge. Only a reader action can start a purchase.
The native code and [review materials](store-review.md) are for integration. Device installation, sandbox purchases and final store declarations require a separate release pass.
To revert, leave the purchase product and preview count unset and use the paid project.

## D-0050 · 2026-12-22 · Chapter-specific previews and studio inspection

Keep card examples and costs in v3 encrypted chapter metadata. Older decks supply empty maps. A new part proposes compatible selections from the last part. The previous position remains active until the reader accepts the new part.
The local demo studio reads flat scenes and glossary overrides in memory. Compare rendered variants by permanent block ID and index mechanics from compiled IR. Keep author drafts outside the distributable studio snapshot.
To revert, use the standard chapter directory, omit hints from the picker and keep the older metadata decoder.

## D-0051 · 2026-12-22 · Reading continuity and local progress

Select authored pacing per visible block. Reopening settings preserves the visit, time and decay stages. A language change keeps the paragraph and restarts its word sequence. The save keeps its existing block and pixel offset layout.
Use prior log order to locate a surviving neighbor when a saved block was removed. Skip automatic writes if the initial save could not be loaded. Confirm replacements after bounded decoding and keep the old session until storage accepts the replacement.
The web reader records a single per-book timestamp when the reader exports or defers a reminder. Reoffer after seven days. Friend marks live in the active reader only and follow its current position. Never persist an incoming link.
To revert, omit the optional reminders and trace state, keep the same save schema and use the single scene fallback.

## D-0052 · 2026-12-22 · Sound, pulse and chapter summaries

Add an optional scene pulse to the existing cue table. Author-selected pulse and visible step buttons do not move text automatically.
Web audio is optional and public. Use a separate input directory of bounded MP3 loops, strip common tags, serve by digest and load on an enabled bus only. Native audio uses its own explicit download flow.
Use authored recap material for a skippable short-edition summary and show each passage only once per opening.
To revert, omit scene pulses and the web audio directory and retain the opening recap alone.

## D-0053 · 2026-12-22 · Interrogations in the text preview

The text target prints an interrogation as its question and ordinary answers. Reactions, effects and the witness answer stay hidden, so `book lint --chapter` checks the same chapter that the encrypted build accepts.
To revert, compile the text target with `compileChapter` and keep interrogations out of previewed chapters.

## D-0054 · 2026-12-22 · Test keys and builds per book

`bookTestDirectory` places a second book under its own hashed folder. The book that already owns the original folder keeps it. The tools import this function, so the root package has a workspace development dependency on `@gbe/compiler`.
To revert, use one folder and remove it by hand before building another book.

## D-0055 · 2026-12-22 · Reading place below the highlight bar

Capture and restore of the position start below the sticky highlight bar. A recap that was skipped or passed stays closed when the reader returns from the settings.
To revert, pass a zero viewport offset and mount the recap on every return.

## D-0056 · 2026-12-22 · Mechanics book and edition checks in CI

A neutral test book holds every reading mechanic. `pnpm check:mechanics` reads it twice in Chromium. CI adds accessibility, EpubCheck 5.4.0, Typst 0.15.2 and one release build of that book.
EpubCheck and Typst come from pinned PyPI packages in CI only, because they carry their own binaries and add nothing to the workspace dependencies.
To revert, remove the CI steps and the test book.

## D-0057 · 2026-12-22 · Demo chapter in the reader

`pnpm pwa:demo` turns `book/demo` into a one-chapter book with the id suffix `-demo`, so its keys and saves stay apart from the real book. The content version is the latest source change in seconds, so an installed reader takes an edited demo after a restart.
The command leaves out interrogations, because a law needs a following chapter, and portraits, because the demo has no neutral passage or rejection response yet. It prints what was left out.
The demo markup follows the current format. The clue of the lock moved in front of it, because the reader hides the locked passage. Retired ids are in `book/tombstones.yaml`. A test compiles the demo for the studio and for the encrypted build.
The dev server links feature stylesheets instead of injecting them, so development and release builds show the same page under the same CSP.
To revert, remove the command and `tools/lib/demo-book.ts` and restore the injected styles.

## D-0058 · 2026-12-22 · Cards before every part

The reader cannot open a part before choosing its cards. The hand must be as large as the deck and exclusions allow, at most four. A proposed hand from the previous part still needs a confirmation. The plot stays whole with any hand.
To revert, make `openReader` accept an incomplete hand again.

## D-0059 · 2026-12-22 · Pages by default

The author asked to stop readers from racing through the text with the wheel. Chapters now open as pages of whole paragraphs. One wheel movement gives at most one step. The long column stays available in the settings and in screen reader mode. Save schema 3 stores `settings.layout`.
To revert, set the default layout to `scroll`.

## D-0060 · 2026-12-22 · Visual style

`docs/DESIGN.md` describes the style: bookbinding, one red ribbon for everything that belongs to the reader, ornaments and covers drawn in code. The method comes from unslop (CC BY 4.0) with attribution there.
Literata and Golos Text come from Fontsource 5.3.1 as Cyrillic and Latin subsets under OFL 1.1. They are copied into the repository, because the CSP forbids other origins and the reader works offline. They add no dependency.

## D-0061 · 2026-12-22 · Store on test money

`apps/store` is a separate static application around the shared reader, so the reader keeps its own budget and works without a store. The ledger is the only source of the balance. A book can be returned until it is opened.
The store build issues its own test code for each book in memory and publishes it beside the book. The sales export stays private. These codes protect nothing and exist only in the test build.
To revert, remove `apps/store`, `tools/store-build.ts` and `book/store.yaml`.

## D-0062 · 2026-12-22 · The demo as a two-part book

`book/demo/` now has the layout of an ordinary book and takes only the deck, laws and previews from `book/`. A second part follows the question about `mind`, so the reader sees its effect. The reader therefore includes the question and the portrait, and the omission step of D-0057 is gone.
The second part is a separate part, so the demo also shows the recap and the choice of cards before a part. Its text, the portrait and the part titles are a draft for the author. They leave the open lines of the story open.
Glossary explanations now match the gender of their words, so either form fits the sentence. The form `cap` starts a sentence. Tombstones of the demo moved to the demo.
To revert, remove part 02 and `book/demo/portrait/` and restore the omission step.

## D-0063 · 2026-12-24 · Windows checkouts

The documentation check normalizes CRLF before counting characters and comparing the generated index. Compiler tests match multiline edits using the fixture's own line endings. This keeps the original bytes available to the parser and works in existing checkouts without changing Git settings.

## D-0064 · 2026-12-24 · Chapter navigation in page mode

The pager owns the forward action until the next chapter opens. This keeps one focus target when the last step changes its caption. The chapter toolbar still goes back. Scroll and screen reader modes keep their independent chapter controls.

## D-0065 · 2026-12-24 · Native test builds

The probe and reader invoke the package manager supplied by the workspace. Node runs JavaScript entry points and the OS runs standalone pnpm binaries directly. Both paths pass arguments without a shell.

Reviewed [Apple section 3.1.1](https://developer.apple.com/app-store/review/guidelines/) and [Google Play payments](https://support.google.com/googleplay/android-developer/answer/9858738) on 2026-12-24. Keep test money and web activation out of native builds. Use the existing paid app test profile for local runs. The npm registry also lists Android 8.7.2. Keep the matched Capacitor 8.7.1 pins for this build.

## D-0066 · 2026-12-24 · Android demo APK

The debug command shares the web demo assembler, test lock settings and cleanup. It checks the assets copied by Capacitor for an encrypted manifest, packs and leaked demo text before running the project's Gradle wrapper. The Android project is generated locally. Keep native plugin sources in `apps/mobile/native/android` and their installation in `apps/mobile/prepare-native.ts` so generated files and machine paths stay out of version control.

## D-0067 · 2026-12-24 · Local Android reader data

The generated reader opts out of Android Auto Backup. [Android backup rules](https://developer.android.com/identity/data/autobackup) also cover device transfers on Android 12 and later because the manifest flag alone has device-specific behavior. Reader-initiated export stays available. Disable [Capacitor logging](https://capacitorjs.com/docs/v8/config) in the native reader, including debug builds, to avoid logging bridge payloads.

## D-0068 · 2026-12-24 · Dismissing save export

The Android Share plugin reports chooser dismissal as an error with the message `Share canceled`. Treat that result as a cancellation, keep the export reminder and clean up the temporary file. Storage and other sharing failures still reach the error handler.

## D-0069 · 2026-12-24 · Android emulator verification

Run the Android scenario separately from the repository checks. It requires an explicitly selected offline emulator with the debug demo and no existing saves. Exercise the native lifecycle through ADB and the reader through WebView. Keep the resulting save for inspection. Logs identify the failing step without printing passages or saved state.

## D-0070 · 2026-12-24 · Page controls on narrow screens

Reserve the full counter width in the page bar. On narrow screens give it a separate row at 130% and 150% text size and on the last page, where the chapter action has a longer caption. Browser and Android checks measure the controls at 150% with the real reader styles.
