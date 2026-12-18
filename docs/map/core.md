# Core: expression evaluator
Root: `packages/core/src`. Package: `@gbe/core`. Tests: `packages/core/test/`. Bytecode table: `docs/formats/expr.md`.

## Entry points

| File | Defines |
|---|---|
| `packages/core/src/expr-eval.ts` | `evaluate(program, snapshot, strings)`: postfix `Int16Array` boolean evaluator |
| `packages/core/src/index.ts` | The only public surface of the package |
| `packages/core/test/expr-eval.test.ts` | Per-opcode unit tests and fail-closed checks on malformed bytecode |

## Data flow

1. `evaluate` reads opcodes and operands from `Int16Array` using `OP_*`, `OP_OPERANDS` and `OP_POPS` from `@gbe/format`.
2. Leaf opcodes read `ReaderSnapshot` fields and `strings` (interned IDs/values from `CompiledChapter`).
3. Logical opcodes (`OP_NOT`, `OP_AND`, `OP_OR`) combine values on the module-level `Uint8Array(EXPR_MAX_STACK)`.
4. Returns `true` only when execution completes with stack depth `1` and top value non-zero.

## Invariants

- Pure runtime: no DOM, storage, audio, clock, randomness or Capacitor (`tools/boundaries.json`).
- Zero per-call allocation: `EVAL_STACK` is a reusable module-level `Uint8Array(EXPR_MAX_STACK)`.
- Fail closed: empty or oversize (`> EXPR_MAX_LENGTH`) programs, unknown opcodes, truncated operands, stack underflow/overflow and final depth `!== 1` all return `false` without throwing.
- `OP_LAW_EQ` uses 1-based value indices; `LAW_UNSET` (`0`) never matches any law value.
- Out-of-range `OP_CARD`, `OP_LAW_EQ` or string table indices push `false` (`0`).

## Hot paths
None yet; `evaluate` is written with zero per-call allocations for future use by the resolver (1.5).
