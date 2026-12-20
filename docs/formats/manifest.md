# Signed manifest v1

The JSON envelope follows `SignedManifest` in [manifest.ts](../../packages/format/src/manifest.ts).
Only the following three fields are allowed.

| Field | Wire value |
|---|---|
| `manifest` | String containing the complete JSON document, at most 512 KiB in UTF-8 by default |
| `signature` | 128 lowercase hex digits encoding the 64-byte IEEE P1363 signature |
| `keyId` | Nonblank string selecting a public key from the application's trusted map |

## Signing

Validate the document and emit compact ECMAScript `JSON.stringify` output with fields in the order below.
Keep array order and string contents unchanged. Reject extra or missing fields at every object level.

| Object | Ordered fields |
|---|---|
| Manifest | `format`, `bookId`, `contentVersion`, `minRuntime`, `packs`, `assets` |
| Pack | `file`, `kind`, `size`, `sha256` |
| Asset | `file`, `size`, `sha256` |

- `format` equals `MANIFEST_FORMAT` (1). Both `bookId` and `minRuntime` are nonblank strings.
- `contentVersion` is a positive safe integer. Each array holds at most 2048 entries.
- `kind` is one of `chapter`, `preview`, `portrait`, `lock`, `glossary`, `deck`.
- `file` is a single basename unique across both arrays by exact string comparison.
  Allow ASCII letters, digits, underscores, hyphens and interior dots. Reject consecutive dots.
  This excludes directory separators, drive prefixes, percent escapes, query strings and fragments.
- `size` is the complete byte length as a nonnegative safe integer.
  `sha256` is the SHA-256 of those same bytes in 64 lowercase hex digits.
  Pack bytes include the header, ciphertext and authentication tag.

Sign exactly the UTF-8 bytes of the inner string with ECDSA P-256 and SHA-256.
The outer JSON quoting and key selector are outside the signature.
[WebCrypto ECDSA](https://www.w3.org/TR/webcrypto/#ecdsa-operations) emits two 32-byte big-endian integers, r followed by s.
Only public P-256 JWKs belong in the application's trust configuration. The signing key stays with the signer.

## Verification order

1. Check the envelope, enforce `maxBytes` on UTF-8 and validate the signature encoding.
   Look up `keyId` locally. An unknown selector returns `unknown-key`.
2. Verify the signature over the exact received string bytes. Return `bad-signature` on failure.
   Never parse, normalize or serialize the inner document before verification.
3. Reject unpaired raw surrogates and malformed JSON as `invalid-json`. Validate the parsed schema.
   Enforce optional `expectedBookId` and inclusive `minContentVersion` against trusted caller values.
   The caller handles runtime compatibility using `minRuntime`.
4. Check the downloaded file length, decode the expected digest and compare all 32 SHA-256 bytes with an XOR accumulator.
   A size mismatch, invalid digest or hash mismatch stops loading. Only then may a pack enter [AES-GCM decryption](pack.md) or an asset be used.
