export type * from './ast.ts'
export type {
  AssignBlockIdsOptions,
  AssignBlockIdsResult,
  AssignedFile,
  BlockIdError,
  BlockIdErrorCode,
  ReleaseCheckResult,
} from './block-ids.ts'
export { assignBlockIds, checkReleaseBlockIds, formatBlockIdError } from './block-ids.ts'
export type { LoadedBook } from './book-loader.ts'
export { loadBook } from './book-loader.ts'
export type { ParseError, ParseErrorCode } from './errors.ts'
export { formatParseError, formatPosition } from './errors.ts'
export type { ExprAst, ExprError, ExprErrorCode, ExprParseResult } from './expr.ts'
export { formatExprError, parseExpr, positionAtOffset, printExprAst } from './expr.ts'
export type { ExprCompileResult, ExprSymbols, LawSymbol } from './expr-compile.ts'
export { compileExpr, compileExprAst, createExprSymbols, evaluateExprAst } from './expr-compile.ts'
export type {
  GlossaryBuildResult,
  GlossaryFormEntry,
  GlossaryRef,
  GlossaryRefResult,
  GlossaryTable,
  GlossaryWordEntry,
} from './glossary.ts'
export {
  createGlossaryTable,
  formatGlossaryDisplay,
  resolveGlossaryRef,
  selectGlossaryStageIndex,
  toResolvedGlossaryTable,
} from './glossary.ts'
export { decodeCompiledChapter, encodeCompiledChapter } from './ir-codec.ts'
export type {
  LayerBlockNode,
  LayerError,
  LayerErrorCode,
  LayerFileNode,
  LayerOpKind,
  LayerOpNode,
  LayerParseResult,
} from './layer-parser.ts'
export { formatLayerError, parseLayerBmd } from './layer-parser.ts'
export type { CompileChapterInput, CompileChapterResult, CompileError, CompileErrorCode } from './merge.ts'
export { compileChapter, formatCompileError } from './merge.ts'
export type { LintBookChapterInput, LintBookInput, LintChapterInput } from './lint.ts'
export { lintBook, lintChapter } from './lint.ts'
export type { DataflowChapterInput, DataflowLintOptions, FactSourceEntry, PortraitCheckEntry } from './lint-dataflow.ts'
export type {
  BookLintReport,
  CardCostEntry,
  ChapterLintReport,
  ChapterSourceMap,
  LintCode,
  LintDiagnostic,
  LintSeverity,
  MatrixStats,
} from './lint-types.ts'
export { formatLintDiagnostic } from './lint-types.ts'
export { MAX_MATRIX_VARIANTS } from './lint-matrix.ts'
export type { PlainToken, PlainTokenKind, SpanKind, SpanOpenToken, Token } from './lexer.ts'
export { lex } from './lexer.ts'
export type { BlockIdRegistry, ChapterParseResult, ParseResult, SourceFile } from './parser.ts'
export { parseBmd, parseChapter } from './parser.ts'
export type { ChapterPipelineOptions, ChapterPipelineResult, PipelineStage, PipelineTarget } from './pipeline.ts'
export { compileEncryptedBook, loadDemo, previewDemo, runChapterPipeline } from './pipeline.ts'
export { loadChapterTranslations, serializeTranslations, translationSourceHash } from './translations.ts'
export type { PreviewError, PreviewErrorCode, PreviewValidationResult } from './previews.ts'
export { formatCardCostReport, formatPreviewError, validateCardPreviews } from './previews.ts'
export type { SnapshotBuildResult, SnapshotOptions } from './text-output.ts'
export { buildSnapshot, renderChapterText } from './text-output.ts'
export type { LoadedTombstones } from './tombstones.ts'
export { loadTombstones, saveTombstones, serializeTombstones, validateTombstones } from './tombstones.ts'
export type { YamlError, YamlErrorCode, YamlValidationResult } from './yaml-errors.ts'
export { formatYamlError } from './yaml-errors.ts'
export type {
  CharacterValidationOptions,
  DeckValidationOptions,
  LawsFile,
  LocaleValidationOptions,
  ThemesFile,
} from './yaml-validate.ts'
export {
  validateBookMeta,
  validateCharacter,
  validateDeck,
  validateEdition,
  validateGlossaryEntry,
  validateLaws,
  validatePart,
  validateThemes,
} from './yaml-validate.ts'
export { bookTestDirectory } from './test-directory.ts'
export { validateStore } from './store-catalog.ts'
export type { TestAccess } from './codes.ts'
export { createTestAccess } from './codes.ts'
