# Crypto: packs, manifests, activation and locks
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
| `decodeKeyringWithKey` | `packages/crypto/src/keyring.ts` | Decrypt a keyring directly with a non-extractable edition key |
| `isEditionKey`, `deriveActivationWrapKey` | `packages/crypto/src/keys.ts` | Validate stored EK handles and derive the internal wrapping key from decoded code bytes |
| `generateActivationCode`, `normalizeActivationCode`, `activationFilename` | `packages/crypto/src/activation.ts` | Grouping, canonical base32 and hashed lookup filename |
| `wrapActivationKey`, `unwrapActivationKey` | `packages/crypto/src/activation.ts` | Single-entry [activation file](../formats/activation.md) with an authenticated EK |
| Activation tests | `packages/crypto/test/activation.test.ts` | Fixed vectors, input bounds, tampering, key usages and keyring decryption |
| `signManifest`, `verifySignedManifest` | `packages/crypto/src/manifest.ts` | Canonical signer and signature-first verifier for [manifest v1](../formats/manifest.md) |
| `exportSigningPublicKeyJwk`, `importSigningPublicKeyJwk` | `packages/crypto/src/manifest.ts` | Public ECDSA P-256 keys for the local trust map |
| `sha256Bytes`, `sha256Hex`, `constantTimeEqual`, `verifyPackDigest` | `packages/crypto/src/manifest.ts` | Pack and asset size and SHA-256 verification |
| Manifest tests | `packages/crypto/test/manifest.test.ts` | Ephemeral keys, tampering, malformed signed data, path rules, downgrade and digest checks |
| `normalizeAnswer` | `packages/crypto/src/normalize.ts` | NFKC, lowercase, ё → е, punctuation → space, spaces collapsed |
| `LockContext`, `KnowledgeLock`, `KNOWLEDGE_LOCK_FORMAT` | `packages/crypto/src/locks.ts` | [Knowledge lock v1](../formats/locks.md) types and version |
| `isLockContext`, `normalizeLockAnswer`, `isKnowledgeLock`, `isWrappedLockCek` | `packages/crypto/src/locks.ts` | Validate context, answers, records and sealed key strings |
| `MAX_LOCK_ANSWERS`, `MAX_LOCK_ANSWER_LENGTH`, `MAX_LOCK_ITERATIONS` | `packages/crypto/src/locks.ts` | Bounds shared by authoring and reader code |
| `createKnowledgeLock`, `unlockKnowledgeLock` | `packages/crypto/src/locks.ts` | Wrap the CEK per answer and try all copies with one PBKDF2 derivation per reader attempt |
| `wrapOpenedLock`, `unwrapOpenedLock` | `packages/crypto/src/locks.ts` | Save and restore a CEK under the edition key bound to book, lock and content version |
| Lock tests | `packages/crypto/test/locks.test.ts` | Fixed vectors, normalization, input bounds, context binding, tampering and restoration |
| `base32Encode`, `base32Decode` | `packages/crypto/src/base32.ts` | RFC 4648 lowercase without padding, for opaque file names and codes |
| `toHex`, `fromHex` | `packages/crypto/src/hex.ts` | Vectors and digests |

## Invariants

- Check envelope bounds and select a trusted key locally. Verify the exact UTF-8 bytes before parsing the inner JSON or reading any manifest field.
- Validate the authenticated schema and caller constraints before using entries. Check length and SHA-256 before decryption or asset use.
- Hash the canonical code text for lookup. Use its decoded bytes for HKDF. Return the EK to the reader only as a non-extractable WebCrypto key.
- Keep lock CEKs out of the keyring. Answer copies and saved CEKs use distinct AES-GCM additional data. Neither stores an answer or answer hash.
- No literal offset outside `packages/crypto/src/pack-layout.ts` and `packages/crypto/src/keyring-layout.ts`.
- `packages/crypto/vectors/pack-header.json` is untouched for `PACK_VERSION = 1`; `packages/crypto/vectors/pack-crypto.json` holds test-only HKDF/pack vectors.
- Normalization is idempotent (property test) and applied identically by the compiler and the runtime.
- WebCrypto only; no own primitives. Real-device WKWebView checks (`task 0.2`) remain open before any fallback decision.

## Hot paths
None.
