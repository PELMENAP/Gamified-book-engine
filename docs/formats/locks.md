# Knowledge locks v1

The codec in `packages/crypto/src/locks.ts` defines `KNOWLEDGE_LOCK_FORMAT = 1`. Fixed answer and save vectors are in `packages/crypto/test/locks.test.ts`.

## Chapter metadata

For a chapter with locks, the encrypted deck metadata contains a nonempty `locks` array. Each reference has five fields.

| Field | Value |
|---|---|
| `lockId` | Book-wide lock ID, 1–256 ASCII letters, digits, dots, underscores or hyphens |
| `hint` | Hint ID with the same alphabet and length limit |
| `blockId` | First protected block ID, used as the location in the chapter |
| `file` | Opaque filename of the [pack](pack.md) with chunk ID `lock:<lockId>` and [manifest](manifest.md) kind `lock` |
| `record` | The `KnowledgeLock` object below |

The protected chapter fragment has its own content encryption key (CEK). Omit that key from [keyring.bin](keyring.md). Verify the signed manifest, pack length, digest, content version and chunk ID hash before opening the pack.

## Lock record

| Field | Value |
|---|---|
| `format` | Integer 1 |
| `iterations` | Integer from 1 to 5,000,000 |
| `copies` | Ordered array of 1–16 sealed CEK strings, one per authored answer |

Reject unknown fields and malformed copies before deriving a key. The iteration range bounds work per attempt. Test builds specify the count explicitly. Choose the release count using the target Android device and the 500 ms budget in SPEC section 9.

`LockContext` supplies the exact book ID, lock ID and integer content version (1–4294967295). Both IDs must contain a non-whitespace character, fit in 256 UTF-16 code units and contain no unpaired surrogates.

1. Require a nonblank answer of at most 256 UTF-16 code units with no unpaired surrogates. Apply `normalizeAnswer` identically at build time and on the reader. Use NFKC, lowercase, replace `ё` with `е`, replace punctuation and symbols with spaces, collapse whitespace and trim. Reject empty results or results over 256 units.
2. Derive a non-extractable AES-256-GCM key using PBKDF2-HMAC-SHA256 with UTF-8 of the normalized answer, the record's iteration count and UTF-8 of `bookId + "|" + lockId` as salt.
3. During compilation, encrypt the same 32-byte CEK for each variant under its derived key. On the reader, derive once per attempt and try the copies in order. A valid GCM tag verifies the answer. Return `null` if no copy authenticates.

Only the encrypted copies, format and iteration count appear in the record. Answers and answer hashes stay out of distributed data, saves and logs. A short answer remains guessable offline.

## Sealed CEK

Both answer copies and opened locks use the 123-character ASCII string `1.<nonce>.<ciphertext-and-tag>`. Each encryption draws a fresh random nonce.

| Component | Encoding |
|---|---|
| Version | ASCII `1` |
| Nonce | 12 bytes as 24 lowercase hexadecimal digits |
| Ciphertext and tag | 32 bytes of ciphertext followed by the 16-byte AES-GCM tag, together as 96 lowercase hexadecimal digits |

Authenticate the UTF-8 bytes of the following arrays serialized with `JSON.stringify` without indentation. Substitute exact context values and numeric fields. The copy index starts at zero.

```text
["gbe:lock",1,"answer",bookId,lockId,contentVersion,iterations,copyCount,copyIndex]
["gbe:lock",1,"opened",bookId,lockId,contentVersion]
```

## Opened locks

After authenticating the protected pack, seal the CEK under the [non-extractable edition key](activation.md) with the `opened` binding. The existing [save](save.md) entry holds `{ lock: lockId, wrappedCek }`. Keep raw CEKs in memory only.

`isWrappedLockCek` checks syntax. `unwrapOpenedLock` authenticates the saved string with the edition key and the same context, without the answer or PBKDF2. A wrong key, changed content version, different ID or modified string fails restoration.
