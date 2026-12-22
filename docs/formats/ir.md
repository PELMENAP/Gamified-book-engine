# Compiled chapter IR format

Version constant: `IR_FORMAT` (`1`, `packages/format/src/ir.ts`).
Codec: `encodeCompiledChapter` and `decodeCompiledChapter` in `packages/compiler/src/ir-codec.ts`.
Requirements: `docs/SPEC.md` section 6.

Serialized form is deterministic UTF-8 JSON with fixed top-level key order so output stays reproducible and inspectable before pack compression/encryption (stage 4).

## Top-level fields

| Field | Type | Constraints |
|---|---|---|
| `format` | integer | Must equal `IR_FORMAT` (`1`) |
| `chapterId` | string | Chapter identifier (`chNN`) |
| `contentVersion` | integer | `>= 1` |
| `strings` | `string[]` | Deduplicated interned string table shared by runs, cues, scenes, and expression operands |
| `exprs` | `number[][]` | Postfix expression programs (`Int16Array` cells in `-32768..32767`, length `1..EXPR_MAX_LENGTH`) |
| `scenes` | `Scene[]` | Scene metadata in chapter order |
| `blocks` | `Block[]` | Base chapter blocks in reading order |
| `mods` | `Mod[]` | Lowered layer operations (`before`, `after`, `replace`, `remove`) |
| `cues` | `Cue[]` | Presentation cues (`ambience`, `mood`, `pulse`) keyed by block index |

## Nested records

- `Run`: `text` (`strings` index), optional `when` (`exprs` index), `decayStage` (`>= 0`), `word`, `wordForm`, `tempo` (`'word'`).
- `Block`: `id`, `index` (`>= 0`), `kind` (`p | line | heading | recap | portrait | interrogation | lock`), `core`, `optional`, optional `speaker`, `themes` (32-bit mask), `wordCount`, `runs`.
- `Scene`: `id`, `firstBlock`, `blockCount`, optional `pov`, `mood` (`strings` index), `pace` (`flow | para | word`), optional `ambience` (`strings` index), `themes`, `decay` (`none | visits | chapter`).
- `Mod`: `layer` (`LAYER_ORDER`), `priority` (int16), `when` (`exprs` index), `op` (`before | after | replace | remove`), `target` (block id), optional `blocks`.
- `Cue`: `kind` (`ambience | mood | pulse`), `block` (`>= 0`), `value` (`strings` index).

For a nonempty scene with `pulse=true`, the compiler appends one `pulse` cue after its audio cues. Its `block` equals `scene.firstBlock` and its `value` references the string `true`. With `pulse=false` or no parameter the compiler omits this cue. Pulse uses the existing version 1 cue record and adds no fields to `Scene`.

`exprs[0]` is always the constant `OP_TRUE` program.
`decodeCompiledChapter` validates `format`, types, enum sets, integer bounds, `EXPR_MAX_LENGTH`, and every `strings`/`exprs` index.
