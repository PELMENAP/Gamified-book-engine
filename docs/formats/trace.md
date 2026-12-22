# Trace and scene codes v1

The two records in `packages/format/src/trace.ts` share `TRACE_FORMAT`. The PWA accepts an HTTP(S) link or a fragment. It never requests the link. Fragments start with `#trace=` or `#scene=` followed by unpadded base64url of gzip-compressed UTF-8 compact JSON. The encoder uses `JSON.stringify`. The decoded text must round-trip exactly, including property order, to reject duplicate object keys and ambiguous spellings.

`TRACE_MAX_BYTES` limits the ASCII fragment, compressed bytes and uncompressed bytes separately to 65,536. The input field and pasted URL also have a length limit of 65,536. Stream processing cancels when output exceeds the cap. A transport failure returns null. A successful decode still returns untrusted data.

## Shared fields

| Field | Rule |
|---|---|
| `format` | Integer 1 |
| `bookId` | Exact local book identifier |
| `contentVersion` | Positive integer matching the local signed edition |

Both validators reject unknown fields and return a fresh value without arbitrary strings. Identifiers and law values are nonempty, contain no whitespace, control characters or unpaired surrogates, and fit in 256 UTF-16 code units. Reserved prototype keys are excluded. The format is public and carries no authentication.

## Trace

`entries` contains 1–4096 records with unique four-character lowercase base36 `block` IDs and nonzero integer `flags` assembled from these bits. The byte limit can lower the effective entry count.

| Bit | Meaning |
|---|---|
| 1 | Highlight |
| 2 | Notable pause |
| 4 | Closing point, at most once per trace |

The PWA previews highlights from visible blocks of the current chapter. Optional pauses use average logged dwell per visit of at least three seconds and twice the expected reading time. Optional closing shares only the saved block. No offsets, actual dwell times, free text, card effects or answer data travel in these entries.

The reader explicitly applies the imported trace. The PWA shows notes through the current reading position. An absent variant gets an empty mark at a nearby anchor. Unmapped IDs stay hidden until the last block of the final chapter. The first deck index excludes known blocks from other chapters at that point. The accepted code stays in reader memory across settings and chapter changes. Clearing marks, deleting the log, replacing the save, changing edition, restarting the story or closing the reader discards it.

## Scene

| Field | Rule |
|---|---|
| `scene` | Locally seen scene ID in the requested chapter, following `SCENE_ID_PATTERN` |
| `cards` | At most four unique, mutually compatible IDs from the local deck |
| `laws` | At most two local law IDs mapped to declared values, allowing partial choices |

The caller supplies the set of locally seen scenes and the current chapter, deck and laws. The recipient reconstructs the scene locally. Importing a code does not grant access to text or supply reading history.
