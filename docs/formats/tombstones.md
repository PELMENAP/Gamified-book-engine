# Tombstones format (`tombstones.yaml`)

Version constant: `SOURCE_FORMAT` (`packages/format/src/book.ts`). Type: `TombstonesFile`.
Validator and serializer: `packages/compiler/src/tombstones.ts`. Spec: `docs/SPEC.md` section 5 (Block IDs).
Lives at `tombstones.yaml` inside the root directory of its book, such as `book/` or `book/demo/`.

| Field | Type | Rules |
|---|---|---|
| `format` | integer | Must equal `SOURCE_FORMAT` (`1`) |
| `ids` | `string[]` | Each entry matches `BLOCK_ID_PATTERN` (`/^[0-9a-z]{4}$/`); no duplicates |

Unknown keys are rejected.

## Canonical serialization

`serializeTombstones` outputs `format: 1`, deduplicates and sorts `ids` in ascending lexicographic order,
double-quotes every ID (because 4-character base36 values such as `0000`, `1e23`, `true`, and `null` are
non-string YAML scalars when unquoted), and ends with a single LF newline.

```yaml
format: 1
ids:
  - "0001"
  - "a7f3"
```

When the set is empty:

```yaml
format: 1
ids: []
```

## Rules

- Deleting a paragraph moves its ID into `tombstones.yaml`.
- An ID in `tombstones.yaml` must never be reassigned or accepted in a `.bmd` file.
- When `tombstones.yaml` does not exist in the book root, loaders treat the tombstone set as empty.
