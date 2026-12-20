# Crypto: packs and locks
Root: `packages/crypto/src`. Package: `@gbe/crypto`. Tests: `packages/crypto/test/`. Vectors: `packages/crypto/vectors/`.
Rules and threat model: `docs/SECURITY.md`. Byte tables: `docs/formats/pack.md`, `docs/formats/keyring.md`.

## Entry points

| Name | File | Role |
|---|---|---|
| `PACK_*` constants | `packages/crypto/src/pack-layout.ts` | The only place that knows pack offsets and sizes |
| `KEYRING_*` constants | `packages/crypto/src/keyring-layout.ts` | The only place that knows `keyring.bin` offsets and sizes |
| `encodePackHeader` | `packages/crypto/src/pack-header.ts` | Header fields → 38 bytes |
| `decodePackHeader` | `packages/crypto/src/pack-header.ts` | Bytes → `PackHeaderResult`; rejects short packs, bad magic, unknown version |
| `packHeaderBytes` | `packages/crypto/src/pack-header.ts` | The header view passed to AES-GCM as additional data |
| `deriveCek`, `derivePreviewKey`, `deriveWrapKey`, `deriveChunkIdHash`, `derivePackFilename` | `packages/crypto/src/keys.ts` | WebCrypto HKDF-SHA256, SHA-256, HMAC-SHA256 opaque `.bin` names |
| `deflateRaw`, `inflateRaw` | `packages/crypto/src/compression.ts` | `deflate-raw` streams with `DEFAULT_MAX_DECOMPRESSED_BYTES` (4 MiB) bomb cap |
| `encryptPack`, `decryptPack` | `packages/crypto/src/pack.ts` | Compress-then-encrypt AES-256-GCM with full 38-byte header as AAD |
| `encodeKeyring`, `decodeKeyring` | `packages/crypto/src/keyring.ts` | Authenticated `keyring.bin` (`BKR1`) wrapping CEKs and preview key under EK |
| `normalizeAnswer` | `packages/crypto/src/normalize.ts` | NFKC, lowercase, ё → е, punctuation → space, spaces collapsed |
| `base32Encode` | `packages/crypto/src/base32.ts` | RFC 4648 lowercase without padding, for opaque file names |
| `toHex`, `fromHex` | `packages/crypto/src/hex.ts` | Vectors and digests |

## Invariants

- No literal offset outside `packages/crypto/src/pack-layout.ts` and `packages/crypto/src/keyring-layout.ts`.
- `packages/crypto/vectors/pack-header.json` is untouched for `PACK_VERSION = 1`; `packages/crypto/vectors/pack-crypto.json` holds test-only HKDF/pack vectors.
- Normalization is idempotent (property test) and applied identically by the compiler and the runtime.
- WebCrypto only; no own primitives. Real-device WKWebView checks (`task 0.2`) remain open before any fallback decision.

## Hot paths
None.
