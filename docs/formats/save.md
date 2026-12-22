# Save file

Constants and types: `packages/format/src/save.ts`. JSON, exported by the reader as a file.
Validation, migrations, log codec and snapshot assembly: `packages/core/src/save.ts`, `save-log.ts`, `snapshot.ts`.

Current version: `SAVE_SCHEMA_VERSION = 3`.

## Fields

| Field | Type | Constraints |
|---|---|---|
| `schemaVersion` | integer | Must be `1..SAVE_SCHEMA_VERSION`; newer versions are rejected |
| `bookId` | string | Non-empty book identifier |
| `contentVersion` | integer | `>= 1` |
| `runN` | integer | `>= 1` |
| `cardsByPart` | `Record<PartId, CardId[]>` | Active card ids per part |
| `laws` | `Record<LawId, LawValue>` | Selected law values |
| `facts` | `Record<string, string>` | Stored plot facts (ids/values only, no book text) |
| `position` | `ReadingPosition \| null` | `{ block: BlockId, offset >= 0 }`; missing block falls back to nearest following visible block |
| `highlights` | `Highlight[]` | `{ block: BlockId, start, end }` with `0 <= start <= end` |
| `locks` | `OpenedLock[]` | Lock CEKs wrapped under the edition key, never answers |
| `chapters` | `ChapterLogRecord[]` | Per-chapter telemetry arrays encoded as base64 |
| `settings` | `ReaderSettings` | Reader preferences including `locale` |
| `lastOpenedAt` | number | Finite non-negative timestamp |

## `ReaderSettings`

| Field | Type | Constraints |
|---|---|---|
| `pacing` | `'authored' \| 'flow' \| 'para'` | Required |
| `layout` | `'pages' \| 'scroll'` | Required (added in v3) |
| `fontScale` | number | Finite number in `0.5..3` |
| `lineHeight` | number | Finite number in `1..3` |
| `font` | `'default' \| 'simple'` | Required |
| `theme` | `'light' \| 'dark' \| 'sepia' \| 'system'` | Required |
| `contrast` | `'normal' \| 'high'` | Required |
| `sound` | boolean | Required |
| `log` | boolean | Required |
| `locale` | `Locale` | Non-empty locale code (added in v2) |

## Base64 log encoding

For each `ChapterLogRecord` with `N = record.blocks.length` (each id matching `BLOCK_ID_PATTERN`):

- `dwellMs`: RFC 4648 base64 of `4 * N` bytes, little-endian `Uint32Array`.
- `visits`: RFC 4648 base64 of `N` bytes, `Uint8Array`.
- `flags`: RFC 4648 base64 of `N` bytes, `Uint8Array` (`LOG_FLAG_*`).
- `decayStage`: RFC 4648 base64 of `N` bytes, `Uint8Array`.

## Migrations

- `v1 → v2`: sets `settings.locale = book.defaultLocale` when `settings.locale` is absent or empty.
- `v2 → v3`: sets `settings.layout = 'pages'`.
- Newer `schemaVersion` values (`> SAVE_SCHEMA_VERSION`) are rejected without throwing.
- No field holds book text.
