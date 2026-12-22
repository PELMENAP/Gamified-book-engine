# Keyring file (`keyring.bin`)

Constants: `packages/crypto/src/keyring-layout.ts`. Codec: `packages/crypto/src/keyring.ts`.

## Header (AES-256-GCM AAD)

| Field | Offset | Size, bytes | Constant |
|---|---|---|---|
| `magic` = `BKR1` (ASCII) | 0 | 4 | `KEYRING_MAGIC_OFFSET`, `KEYRING_MAGIC_SIZE` |
| `version` u8 = 1 | 4 | 1 | `KEYRING_VERSION_OFFSET`, `KEYRING_VERSION_SIZE` |
| `entryCount` u16 little-endian | 5 | 2 | `KEYRING_ENTRY_COUNT_OFFSET`, `KEYRING_ENTRY_COUNT_SIZE` |
| `nonce` | 7 | 12 | `KEYRING_NONCE_OFFSET`, `KEYRING_NONCE_SIZE` |
| `ciphertext` + 16-byte GCM tag | 19 | rest | `KEYRING_CIPHERTEXT_OFFSET`, `KEYRING_GCM_TAG_SIZE` |

- Header size: `KEYRING_HEADER_SIZE` = 19. Minimum size: `KEYRING_MIN_SIZE` = 35.
- Maximum entries: `KEYRING_MAX_ENTRIES` = 1024.
- The entire 19-byte header is authenticated as AES-256-GCM `additionalData`.

## Decrypted entry layout (`KEYRING_ENTRY_SIZE` = 53 bytes)

| Field | Entry offset | Size, bytes | Constant |
|---|---|---|---|
| `chunkIdHash` (SHA-256 prefix) | 0 | 16 | `KEYRING_ENTRY_HASH_OFFSET`, `KEYRING_ENTRY_HASH_SIZE` |
| `contentVersion` u32 little-endian | 16 | 4 | `KEYRING_ENTRY_VERSION_OFFSET`, `KEYRING_ENTRY_VERSION_SIZE` |
| `flags` u8 (`1` = preview key) | 20 | 1 | `KEYRING_ENTRY_FLAGS_OFFSET`, `KEYRING_ENTRY_FLAGS_SIZE` |
| `key` (raw 32-byte CEK or PK) | 21 | 32 | `KEYRING_ENTRY_KEY_OFFSET`, `KEYRING_ENTRY_KEY_SIZE` |

- Decrypted payload length must equal `entryCount * KEYRING_ENTRY_SIZE`.
- Duplicate `(chunkIdHash, contentVersion)` pairs are rejected on both encode and decode.
- The [bundled preview](pack.md#bundled-preview) keyring is protected by PK. All its entries carry preview CEKs and set the preview flag.
- Full keyrings are protected by EK and have no flagged entries. Both keyrings follow manifest pair order and exclude locks.
