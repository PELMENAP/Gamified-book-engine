# Web activation v1

`ACTIVATION_VERSION = 1` in `packages/crypto/src/activation.ts`. Fixed test records and a lookup digest are in `packages/crypto/test/activation.test.ts`.

## Code and lookup

1. Generate 16 random bytes with WebCrypto. Encode in unpadded RFC 4648 base32 and print uppercase groups of 5, 5, 5, 5 and 6 symbols joined by ASCII hyphens.
2. Limit input to 64 UTF-16 code units before cleanup. Accept ASCII letters, digits 2 through 7, hyphen, space, tab, CR and LF only. Strip those separators anywhere and lowercase the letters.
3. Require exactly 26 symbols. Decode to 16 bytes, rejecting nonzero low two bits in the last symbol. Re-encode as lowercase unpadded base32 without separators to obtain the canonical code.
4. Compute SHA-256 over UTF-8 of the literal `lookup` immediately followed by the canonical code. Request `/v/<digest>.bin` with all 64 lowercase hexadecimal digits. The code stays out of URLs and logs.

## Activation file

Derive a 32-byte wrapping key with HKDF-SHA256. The input key material is the 16 **decoded** bytes. The salt is the exact UTF-8 book ID, which must contain a non-whitespace character. The info is UTF-8 of `gbe:wrap:v1|wrap`.

Each file is one [keyring v1](keyring.md) record under this wrapping key. The keyring layout constants define all offsets. Require exactly `ACTIVATION_FILE_BYTES` = 88 bytes.

| Region | Bytes | Contents |
|---|---:|---|
| Authenticated header | 19 | `BKR1`, keyring version 1, entry count 1, fresh random 12-byte nonce |
| Ciphertext | 53 | AES-256-GCM encryption of the entry below with the entire header as additional data |
| Tag | 16 | AES-GCM authentication tag |

| Decrypted entry field | Bytes | Required value |
|---|---:|---|
| `chunkIdHash` | 16 | First 16 bytes of SHA-256 of UTF-8 `gbe:activation:v1` |
| `contentVersion` | 4 | `ACTIVATION_VERSION` as a little-endian unsigned integer, independent of book updates |
| `flags` | 1 | Zero |
| `key` | 32 | Raw edition key (EK) |

## Reader

`unwrapActivationKey` checks length, authenticates the file and validates all entry fields before importing the EK. It returns a non-extractable AES-256-GCM secret `CryptoKey` with exactly `encrypt` and `decrypt` usages. Invalid codes, wrong book IDs and malformed records return `null`.

The [web adapters](../map/platform.md) store the key in IndexedDB under the book ID and edition. `isEditionKey` checks the key on write and read. After verifying the signed manifest and keyring digest, pass the stored key directly to `decodeKeyringWithKey` to decrypt `keyring.bin`. The EK needs no export. Keep the recovered content keys in memory.

Removing the hosted file prevents new activations once the deletion reaches the host. Existing devices can keep using their saved key. Anyone with a valid code can share it.

## Author files

`book codes` issues test batches of 1–1000 codes. Each batch has a UUID and two private files.

- `<uuid>.test.sales.txt` contains one grouped code per line in UTF-8 with a final LF. Treat this plaintext export as a secret.
- `<uuid>.test.ledger.bin` is a [pack v1](pack.md) containing the same bytes. Its chunk ID is `activation-ledger:<uuid>` and its version is the book content version. Derive the pack key from the test master using HKDF-SHA256 with UTF-8 book ID as salt and UTF-8 `gbe:wrap:v1|activation-ledger` as info, producing 32 bytes.

The [test store](../map/store.md) uses `createTestAccess` instead. It returns one new code with its activation file in memory and writes neither batch file.

Only the encrypted activation files belong under `/v/`. Both batch files stay outside the web build.
