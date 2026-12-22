# Compiler: `.bmd` parser and YAML loaders
Root: `packages/compiler/src`. Package: `@gbe/compiler`. Tests: `packages/compiler/test/`. Grammar and schemas: `docs/SPEC.md` sections 5 and 7.

## Entry points

| File | Defines |
|---|---|
| `packages/compiler/src/lexer.ts` | `lex(source, file)`: source to `Token[]`; token texts concatenate back to the source byte for byte |
| `packages/compiler/src/parser.ts` | `parseBmd` (one file), `parseChapter` (files of one chapter, shared id registry); block structure, directives, ids |
| `packages/compiler/src/inline.ts` | `InlineParser`: spans, first-colon rule, `alt` and `decay` trimming, glossary references |
| `packages/compiler/src/ast.ts` | `FileNode`, `SceneNode`, `ContainerNode`, `ParagraphNode`, `InlineNode` union, `Position`, `RawText` |
| `packages/compiler/src/errors.ts` | `ParseError`, `ParseErrorCode`, `formatPosition`, `formatParseError` (`file:line:col: [code] message`) |
| `packages/compiler/src/yaml-errors.ts` | `YamlError`, `YamlErrorCode`, `YamlValidationResult`, `formatYamlError` (`file:line:col: [code] path: message`) |
| `packages/compiler/src/yaml-reader.ts` | `YamlValidator`, `parseYaml`, `failValidation`, `finishValidation`, `pathProp`, `pathIndex` using `yaml` AST and `LineCounter` |
| `packages/compiler/src/yaml-validate.ts` | Validators for book, deck, laws, themes, character, glossary, part and edition YAML; `LawsFile`, `ThemesFile` |
| `packages/compiler/src/book-loader.ts` | `loadBook(rootDir)` and `LoadedBook`: loads `book/` files, skips absent optional files/dirs, cross-checks declared parts and ids |
| `packages/compiler/src/tombstones.ts` | `validateTombstones`, `serializeTombstones`, `loadTombstones`, `saveTombstones`, `LoadedTombstones` |
| `packages/compiler/src/block-ids.ts` | `assignBlockIds`, `checkReleaseBlockIds`, `formatBlockIdError`, `BlockIdError`, `AssignBlockIdsResult` |
| `packages/compiler/src/cli-ids.ts` | `runBookIdsCli`: standalone `node packages/compiler/src/cli-ids.ts [bookDir] [--check]` entry (`book:ids`) |
| `packages/compiler/src/expr.ts` | `parseExpr`, `printExprAst`, `formatExprError`, `positionAtOffset`, `ExprAst`, `ExprError` |
| `packages/compiler/src/expr-compile.ts` | `compileExpr`, `compileExprAst`, `createExprSymbols`, `evaluateExprAst`, `ExprSymbols` |
| `packages/compiler/src/glossary.ts` | `createGlossaryTable`, `resolveGlossaryRef`, `selectGlossaryStageIndex`, `formatGlossaryDisplay`, `toResolvedGlossaryTable`, `chapterGlossary` |
| `packages/compiler/src/layer-parser.ts` | `parseLayerBmd`, `formatLayerError`, `LayerFileNode`, `LayerOpNode`, `LayerError` |
| `packages/compiler/src/merge.ts` | `compileChapter`, `compileParsedChapter`, `formatCompileError`, `CompileChapterInput`, `CompileChapterResult`, `CompileError` |
| `packages/compiler/src/locks.ts` | `compileEncryptedChapter` extracts each `CompiledLock` from the AST before lowering the main chapter |
| `packages/compiler/src/interrogations.ts` | `parseInterrogation` reads questions and effects. `extractInterrogation` requires a permanent id. `lintInterrogations` compares visible law outcomes |
| `packages/compiler/src/preview-chapter.ts` | `compilePreviewChapter` shows an interrogation in the text target as a question with its ordinary answers |
| `packages/compiler/src/portrait.ts` | `extractPortraitFiles`, `extractPortrait`, `PortraitSource` and `compilePortrait` validate authored claims and the encrypted theme index |
| `packages/compiler/src/ir-codec.ts` | `encodeCompiledChapter`, `decodeCompiledChapter`: deterministic JSON IR codec under `IR_FORMAT = 1` |
| `packages/compiler/src/lint-types.ts` | `LintDiagnostic`, `ChapterSourceMap`, `CardCostEntry`, `MatrixStats`, `ChapterLintReport`, `BookLintReport`, `formatLintDiagnostic` |
| `packages/compiler/src/lint-text.ts` | `checkPunctuation`, `checkResolvedVariant`, `countWordsInText`, `textOfResolvedBlock` |
| `packages/compiler/src/lint-matrix.ts` | `runMatrixLint`, `MAX_MATRIX_VARIANTS` (4096): global matrix and card word-cost report |
| `packages/compiler/src/lint-local.ts` | `runLocalLint`: exhaustive (`<= 8` predicates) and pairwise (`> 8`) local predicate checks |
| `packages/compiler/src/lint-dataflow.ts` | `runDataflowLint` checks cross-chapter reads, fallbacks and sensitive themes. `lintCopyReactions` caps authored reactions at three per book. |
| `packages/compiler/src/lint.ts` | `lintChapter`, `lintBook`: aggregates matrix, local, dataflow and card coverage reports |
| `packages/compiler/src/text-output.ts` | `buildSnapshot`, `renderChapterText`: validated snapshot builder and plain-text renderer |
| `packages/compiler/src/translations.ts` | `translationBlocks`, `translationSourceHash`, `loadChapterTranslations` and `serializeTranslations` handle [localized runs](../formats/translations.md) |
| `packages/compiler/src/translation-template.ts` | `runTranslationCli` writes new templates with chapter, layer and print-only blocks in one private file per chapter |
| `packages/compiler/src/pipeline.ts` | `runChapterPipeline` compiles one chapter. `compileEncryptedBook` processes the declared chapter order. `previewDemo` opens local flat scenes in memory |
| `packages/compiler/src/cli.ts` | `runBookCli` dispatches IDs, translation templates, lint, text, static editions, encrypted builds and activation codes |
| `packages/compiler/src/editions.ts` | `selectEditionLocale`, `compileEdition`, `runEditionCli` and `StaticEdition` select one canonical localized text in chapter order |
| `packages/compiler/src/static-chapter.ts` | `compileStaticChapter`, `compilePrintTranslations` and `missingPrintReplacement` select, lower and check print alternatives |
| `packages/compiler/src/epub.ts`, `packages/compiler/src/archive.ts` | `renderEpub` creates an EPUB archive from the selected paragraphs |
| `packages/compiler/src/typst.ts` | `renderTypst` produces printable source from the same canonical paragraph model |
| `packages/compiler/src/mobile.ts` | `buildMobileFixture` prepares paid test assets. `buildMobileIapFixture` provides distinct preview and full packs and split keys with a common public signing pin |
| `packages/compiler/src/test-directory.ts` | `bookTestDirectory` gives each book its own folder of local test keys and builds |
| `packages/compiler/src/release.ts` | `runReleaseCli` orchestrates local [test releases](../release.md) with an optional locale for the two static outputs |
| `packages/compiler/src/store-catalog.ts` | `validateStore` checks `book/store.yaml` ([store.md](../formats/store.md)) |
| `packages/compiler/src/codes.ts` | `createTestAccess`, `runCodesCli`, `issueTestCodes`: grouped sales export, encrypted ledger and one static activation file per code |
| `packages/compiler/src/chapter-meta.ts` | `chapterMeta` shares reader metadata between JSON export and encryption |
| `packages/compiler/src/test-keys.ts` | `testKeyDirectory`, `loadOrCreateTestKeys`, `loadExistingTestKeys`: local test keys scoped to book and edition, never distributed |
| `packages/compiler/src/encrypt.ts` | `buildTestChannel` and `verifyTestWebBuild` manage test builds. `buildIapFiles` signs both editions in memory for mobile fixtures |
| `packages/compiler/src/export-json.ts` | `exportChapterJson` exports plaintext IR and metadata for standalone fixtures |
| `packages/compiler/src/previews.ts` | `validateCardPreviews`, `formatCardCostReport`, `formatPreviewError`: preview checks and cost summary |
| `packages/compiler/src/index.ts` | The only public surface of the package |
| `packages/compiler/test/golden/` | `*.bmd` inputs and `*.ast.json` dumps; `GOLDEN_UPDATE=1` rewrites the dumps |
| `packages/compiler/test/parse.test.ts` | Golden comparison |
| `packages/compiler/test/lexer.test.ts` | Round trip, position oracle, fuzz |
| `packages/compiler/test/errors.test.ts` | One case per `ParseErrorCode` with exact line and column |
| `packages/compiler/test/book-yaml.test.ts` | Real `book/` load, optional YAML fixtures, and negative cases with exact field paths and line numbers |
| `packages/compiler/test/block-ids.test.ts` | Tombstones YAML, byte-exact `assignBlockIds`, idempotency, release check, and CLI `notes/` exclusion |
| `packages/compiler/test/expr.test.ts` | Expression parser/compiler unit tests and `fast-check` property tests against `evaluateExprAst` |
| `packages/compiler/test/golden-merge/` | Scene + layer inputs and `chapter.ir.json` dump; `GOLDEN_UPDATE=1` rewrites the dump |
| `packages/compiler/test/merge.test.ts` | Golden merge, IR codec round-trip/validation, negative merge conflicts, layer syntax errors |
| `packages/compiler/test/fixtures/` | Neutral Russian fixture book (`book.yaml`, `deck.yaml`, `laws.yaml`, `parts/01/ch01/`, `golden/*.txt`) |
| `packages/compiler/test/book-mechanics/` | Neutral Russian book with every reading mechanic, two parts, an English chapter and both static editions |
| `packages/compiler/test/mechanics.test.ts` | Text preview, encrypted metadata, static editions, translations and test folders on that book |
| `packages/compiler/test/smoke.test.ts` | Smoke goldens per card/law/`decay`/`time.night`, CLI delegation, negative flags, `notes/` exclusion |
| `packages/compiler/test/encrypt.test.ts` | Temporary test builds, signature and digest verification, keyring and IR decryption, metadata, key reuse and nonce rotation |
| `packages/compiler/test/locks.test.ts` | Encrypted builds with two locks, isolation, activation, decrypted IR, malformed lock and layer rejection |
| `packages/compiler/test/codes.test.ts` | Batch creation, sales and ledger round trip, code activation, tampering and missing keys |
| `packages/compiler/test/glossary.test.ts` | `{w word.form}` resolution, stage selection, formatter, negative positions, pipeline integration |
| `packages/compiler/test/lint.test.ts` | Punctuation, empty scene, missing core, local/pairwise, dataflow, card cost, 9-card matrix timing |
| `packages/compiler/test/previews.test.ts` | All 16 real `book/previews/` checks, path traversal/brace/syntax negatives, cost report |
| `packages/compiler/test/golden-json.ts` | Stable JSON with sorted keys |

## Data flow

1. `lex` splits the source into line-aware tokens and tracks the open-span stack so `|` is a token only inside `alt` and `decay`.
2. `parseBmd` groups tokens into lines; a blank line, a directive or an `@` line ends a paragraph.
3. Directives build `SceneNode` (open until the next `::scene`) and `ContainerNode` (open until `::end`).
4. Each paragraph loses its `@speaker` and `^id` tokens, then `InlineParser` builds the `InlineNode` tree.
5. `loadBook` parses YAML with `yaml` (`strict: true`, `uniqueKeys: true`), validates schemas matching `@gbe/format`, and collects positioned `YamlError[]`.
6. The AST and loaded metadata go to merging (1.5); `expr` and `params` stay raw `RawText` until 1.4 and 1.5.

## Invariants

- Every node and token carries `Position` with 1-based `line` and `col` in UTF-16 units; a BOM takes no column.
- The first colon ends the span header; everything after it is literal, including a leading space or punctuation.
- Only `alt` and `decay` trim: each variant loses spaces and tabs at both ends; a `|` inside another span kind is text.
- Whitespace between `@name` and the line, and between the text and `^id`, is a separator and not part of any text node.
- The parser checks container syntax. Encrypted builds isolate locks. [Static editions](../editions.md) substitute authored print blocks before selecting the canonical text.
- Translation templates derive ordinary blocks from the encrypted chapter compiler.
- Print sources use the same replacement placement rules as static editions and omit unpaired interactive passages.
- Only print replacement paragraphs enter the supplementary template section.
- Their translations stay out of interactive decks.
- Static lint reports stale and missing translations by block.
- [Interrogations](../formats/reader-meta.md#interrogations) are direct scene children. The chapter retains an empty anchor and the encrypted deck carries all choices and effects.
- [Portraits](../formats/reader-meta.md#portrait) use scoped statistics. The build rejects sensitive-theme reproaches using the explicit marker and `DEFAULT_REPROACH_PATTERNS`.
- `::scene` needs parameters; `::core`, `::optional`, `::end` take none; `::recap`, `::portrait`, `::print` may have them.
- `compileParsedChapter` accepts one optional scene parameter `pulse=true` or `pulse=false`.
- The enabled pulse form emits a [pulse cue](../formats/ir.md#nested-records) for the first block of a nonempty scene.
- `BLOCK_ID_PATTERN` from `@gbe/format` decides whether an id is well formed; a duplicate is reported at its second use.
- The lexer never throws; the parser collects every error, sorted by position, and still returns a tree.
- YAML validators reject unknown keys on schema objects and report `file`, `line`, `col`, `path` and `code` on every failure.
- `validateDeck`: `availableByPart` limits are non-negative monotonic integers; declared `book.yaml` parts have entries (extra future-part limits allowed).
- `validateDeck`: `excludes` are non-self, existing and strictly symmetric; every `sense` card sets `audioBus` or `presentationClass`.
- `loadBook` requires `book.yaml`, skips missing optional dirs (`themes.yaml`, `characters/`, `glossary/`, `parts/`, `editions/`), checks filename/dir ids and skips `book/notes/`.
- `assignBlockIds` inserts ` ^<id>` (or `^<id>` after trailing space/tab) before line end, preserving other bytes, skipping blanks/directives, retrying collisions.
- `serializeTombstones` double-quotes every `BLOCK_ID_PATTERN` value, sorts ascending, deduplicates, and ends with LF; `cli-ids.ts` skips `notes/` completely.
- `compileExpr` uses 1-based `OP_LAW_EQ` value indices (`0` is `LAW_UNSET`), limits `run.n` to `0..32767`, and enforces `EXPR_MAX_LENGTH` and `EXPR_MAX_STACK`.
- `parseLayerBmd` keeps `parseBmd` scene goldens untouched, infers omitted `layer=` from filename then `when`, and defaults `priority` to `0`.
- `compileChapter` sets `exprs[0] = OP_TRUE`, resolves `{w word.form}` via `GlossaryTable`, and rejects missing targets, `core` removal/non-`core` replace, `time` on `core`, and conflicts.
- `createGlossaryTable` sorts words and form keys ascending, requires `nom` for bare `{w word}`, rejects duplicates, and builds stage templates without regex backtracking.
- `chapterGlossary` selects each referenced word's display stage for the encrypted [reader metadata](../formats/reader-meta.md). Terms used only inside locks stay out of the regular deck.
- `runChapterPipeline` skips `notes/` and splits 1-dot scene files from multi-dot layer files. Standalone encrypted previews reject locks.
- `compileEncryptedChapter` accepts scene locks directly or under `::optional`.
- A scene lock requires a book-unique id, hint id, quoted answers and paragraphs with permanent ids.
- The encrypted chapter compiler omits print-only passages and rejects nested locks, core locks and layer edits to protected blocks.
- Each payload uses an independent compiler, string table and expression table.
- The regular IR keeps a single empty `lock` block at the first protected id.
- Lint checks the lock payload separately and permits scenes made entirely of placeholders.
- `compileEncryptedBook` combines neutral examples from `previews/*.bmd` with the current chapter's lint costs in [encrypted card hints](../formats/reader-meta.md#card-hints).
- `book build --target=encrypt --channel=web --test-keys` requires explicit test mode. Profiles select full editions with downloaded web packs and bundled mobile packs.
- IAP samples require at least one complete chapter and must leave at least one chapter outside the sample. References into later chapters are rejected even inside locks.
- The sample has its own chapter order, block index and [pack scope](../formats/pack.md#bundled-preview). It carries no portrait.
- Books with locks require `--lock-iterations=<n>` in 1..5,000,000. The author supplies the count measured on the target device.
- Manifest order is one `chapter:<id>` IR and `deck:<id>` metadata pair per chapter followed by all `lock:<lockId>` packs.
- Only regular pairs have keyring entries. Only decks with protected content include [lock records](../formats/locks.md).
- The signed assets include the keyring and channel configuration. The app pins the public JWK locally before accepting downloads.
- A rebuild verifies the previous manifest, preserves web activation files and removes only obsolete packs from that manifest.
- `book codes --count=2 --test-keys` checks the existing web signature, content version, digests, profile and edition key before issuing 1–1000 test codes.
- The author keeps one grouped code per line and an encrypted copy under ignored local keys. Only wrapped keys go to the web activation directory.
- `buildSnapshot` reads card/law indices from `deck.yaml`/`laws.yaml` (1-based laws); `renderChapterText` concatenates runs verbatim with blank-line breaks and trailing LF.
- Linter reads sidecar `ChapterSourceMap` without changing `IR_FORMAT = 1`, never edits punctuation, reuses one `ResolvedChapter`, caps matrix at `4096`, and warns on pairwise fallback.

## Hot paths
None.
