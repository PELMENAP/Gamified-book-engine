# Core: expression evaluator and resolver
Root: `packages/core/src`. Package: `@gbe/core`. Tests: `packages/core/test/`. Bytecode and IR: `docs/formats/expr.md`, `docs/formats/ir.md`.

## Entry points

| File | Defines |
|---|---|
| `packages/core/src/expr-eval.ts` | `evaluate(program, snapshot, strings)`: postfix `Int16Array` boolean evaluator |
| `packages/core/src/resolve.ts` | `resolve(chapter, snapshot, out, glossary?)`, `createResolvedChapter`, `ResolvedGlossaryTable` |
| `packages/core/src/index.ts` | The only public surface of the package |
| `packages/core/test/expr-eval.test.ts` | Per-opcode unit tests and fail-closed checks on malformed bytecode |
| `packages/core/test/resolve.test.ts` | Layer ordering, priority, whitespace, `core` invariants, decay clamping, `fast-check` properties |

## Data flow

1. `evaluate` runs `Int16Array` opcodes against `ReaderSnapshot` and `strings` using the module-level `Uint8Array(EXPR_MAX_STACK)`.
2. `resolve` copies `chapter.blocks`, filters active `chapter.mods` via `evaluate`, sorts by `LAYER_ORDER`, `priority`, and source order.
3. Active mods apply to matching `block.id` or `originId` (preserved across `replace`), enforcing `core` defense-in-depth invariants.
4. Surviving blocks filter runs by `when` and clamped `decayStage`, apply step 8 `glossary` display stage when provided, normalize whitespace (3 spec rules), drop empty blocks, and reuse `out`.

## Invariants

- Pure runtime: no DOM, storage, audio, clock, randomness or Capacitor (`tools/boundaries.json`).
- Zero per-call allocation in `evaluate`: `EVAL_STACK` is a reusable module-level `Uint8Array(EXPR_MAX_STACK)`.
- Fail closed in `evaluate`: empty/oversize (`> EXPR_MAX_LENGTH`), unknown opcodes, truncated operands, stack errors and final depth `!== 1` return `false`.
- `OP_LAW_EQ` uses 1-based value indices; `LAW_UNSET` (`0`) never matches any law value.
- `resolve` never modifies punctuation: only collapses repeated ASCII spaces, trims block edge spaces/tabs, and drops empty blocks.
- `core` blocks are never removed, never replaced by non-`core` blocks, and never modified by the `time` layer.
- `decayStage` clamps `snapshot.decayStages[block.index] ?? 0` to `[0, maxStage]` present among a block's `when`-matching runs.
- When `glossary` is passed, step 8 substitutes `stages[clamp(snapshot.glossaryStage, 0, stages.length - 1)]` and preserves `ResolvedRun.word`; omitting it keeps `IR_FORMAT = 1` output unchanged.

## Hot paths
None yet; `evaluate` allocates nothing and `resolve` reuses `out.blocks`, `out.runs`, and module-level scratch arrays.
