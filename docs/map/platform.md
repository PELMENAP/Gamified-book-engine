# Platform ports and adapters
Root: `packages/platform/src`. Package: `@gbe/platform`. Tests: `packages/platform/test/`. Requirements: `docs/SPEC.md` sections 4, 9, 10, 11.

## Entry points

| File | Defines |
|---|---|
| `packages/platform/src/ports.ts` | `StoragePort`, `PackPort`, `LicensePort`, `KeyPort`, `CryptoPort`, `SharePort`, `HapticsPort`, `AudioSessionPort`, `ClockPort` |
| `packages/platform/src/store-license.ts` | `createStoreKeys`, `createStorePaidLicense`, `createStoreIapLicense` and `StoreProvider` for native editions |
| `packages/platform/src/web-storage.ts` | `createIndexedDbStorage` implements `StoragePort` over IndexedDB: `persist()`, `deleteLog`, optional `exportReminderDue` / `deferExportReminder` pair |
| `packages/platform/src/web-account.ts` | `createIndexedDbAccount` implements `AccountPort`: each change reads and writes the store account in one transaction |
| `packages/platform/src/web-keys.ts` | `createIndexedDbKeyPort` and `IndexedDbKeyPortOptions` provide a `KeyPort` scoped to a book and edition |
| `packages/platform/src/web-license.ts` | `createWebCodeLicense` and `WebCodeLicenseOptions` implement the code variant of `LicensePort` using an injected key port |
| `packages/platform/src/web-library.ts` | `createWebLibrary` takes `WebLibraryOptions` including `WebTrust`. The resulting `WebLibrary` opens authenticated chapter pairs as `WebChapter`. |
| `packages/platform/src/web-packs.ts` | `installedSnapshot`, `fetchSnapshot`, `publishSnapshot` and `readWebFile` manage signed metadata and encrypted files by digest |
| `packages/platform/src/bundled-library.ts` | `createBundledLibrary` takes `BundledLibraryOptions` and opens paid or IAP editions from local iOS or Android assets |
| `packages/platform/src/mobile-audio.ts` | `createAudioDownloads` takes `AudioDownloadsOptions` and uses `AudioFiles` to install a verified `AudioAsset` with an `AudioDownloadResult` |
| `packages/platform/src/load-lock.ts` | `isLockReferences` checks the decrypted deck's `LockReference` array. `loadLock` accepts `LoadLockOptions` and returns a `LoadedLock` or null |
| `packages/platform/src/web-clock.ts` | `createWebClock`: `ClockPort` mapping local hour and month to `TimeState` |
| `packages/platform/src/web-share.ts` | `createWebShare`: `SharePort` over Web Share API and `navigator.clipboard.writeText` |
| `packages/platform/src/code-fragment.ts` | `encodeCodeFragment` and `decodeCodeFragment` transport bounded [trace and scene codes](../formats/trace.md) without sending requests |
| `packages/platform/src/web-haptics.ts` | `createWebHaptics`: `HapticsPort` over `navigator.vibrate`, suppressed under `prefers-reduced-motion` |
| `packages/platform/src/web-audio-session.ts` | `createWebAudioSession`: `AudioSessionPort` over `visibilitychange`, `pagehide`, and optional `devicechange` |
| `packages/platform/src/save-file.ts` | `exportSaveJson`, `importSaveJson`, `buildSaveExport`, `createSaveExportFilename`, `shouldPromptSaveExport`, `downloadSaveFile` |
| `packages/platform/src/index.ts` | The only public surface of the package |
| `packages/platform/test/web-adapters.test.ts` | `fake-indexeddb` storage tests, clock night/season tests, share tests, save import/export tests |
| `packages/platform/test/web-license.test.ts` | Loopback activation, file removal, offline keyring decryption, isolation, aborts and invalid input |
| `packages/platform/test/web-library.test.ts` | Web edition installation, offline reading and content updates |
| `packages/platform/test/load-lock.test.ts` | Reference validation, answer checks, pack substitution, save export and offline recovery |
| `packages/platform/test/code-fragment.test.ts` | Trace link round trip, canonical form, size limit, decompression bomb and fuzzing |
| `packages/platform/test/store-license.test.ts` | Store keys, purchase, refund and restore states, consent and digest of audio downloads |
| `packages/platform/test/web-audio-haptics.test.ts` | `createWebHaptics` and `createWebAudioSession` event and cleanup tests |

## Data flow

1. The host app wires platform adapters to the reader and shell.
2. `createIndexedDbStorage` serializes writes into database `gbe-reader` (store `saves`, schema version `1`).
3. `importSaveJson` checks size via UTF-8 byte length before `JSON.parse`, then runs the caller's validator callback.
4. `createWebCodeLicense` checks the stored key first. Only a new activation fetches the hashed file from the same origin under `/v/` with redirects rejected and caching disabled.
5. The stream must contain exactly `ACTIVATION_FILE_BYTES` bytes. `unwrapActivationKey` authenticates the file with the code and book ID before storage.
6. `createIndexedDbKeyPort` uses IndexedDB database `gbe-edition-keys`, store `keys`, version 1, with the compound key `[bookId, edition]`. Writes resolve on transaction completion.
7. The caller verifies the signed manifest and validates the save and decrypted deck. `loadLock` checks the book, version, lock entry, edition key, pack digest and chunk identity.
8. With an answer, `loadLock` returns an updated save only after authenticated decryption. Without one it reuses the saved key wrapped under the edition key. The caller persists only the save.

## Card picker data

- Each authenticated `WebChapter` provides `cardPreviews` and `cardCosts` keyed by card ID. Opening a sibling rebuilds both maps from that chapter's encrypted deck.
- The maps stay in memory. The web cache stores encrypted deck bytes. Versions before [card hints](../formats/reader-meta.md#card-hints) produce empty maps.

## Bundled editions

- The native loader reads full editions from `/packs/`. The default license is `store-paid`. An explicit `store-iap` license also supports a separately signed preview under `/preview/`.
- The preview uses its own key, preview flags, scoped chunk hashes and `preview` + `deck` pairs. Its chapter order covers just the sample. Portrait metadata is forbidden.
- Both editions share publisher trust. The loader matches the signed license and edition to the requested values before decrypting the keyring.
- The signed channel must match the installed platform, include bundled content and disable service workers. No Cache Storage or online update check is involved.
- Optional audio uses a separate HTTPS path. Present its exact size before transfer. One file is limited to 32 MiB and checked against its trusted digest before installation and playback.

## Web editions

- `openChapter` serializes installation by book and signing key. It checks the stored edition key and the signed manifest before looking up files by digest.
- For a signed web installation, `WebLibraryOptions.onInstallProgress(verified, total)` receives an initial zero and one count per pack after the digest and pack header checks.
- Progress counts include cached packs and locks. They exclude the channel and keyring.
- Progress callback failures cannot interrupt installation. Reaching the total still leaves decryption and publication to complete.
- Two workers cache the remaining packs before the requested chapter and deck. A failed worker stops further assignments. Both workers settle before the caller falls back to the installed edition.
- A newer manifest becomes current only after all referenced files pass integrity checks and the requested chapter and deck decrypt together.
- An unavailable or incompatible update leaves the last verified edition active. An invalid locally installed signature stops the open.
- After publication the adapter removes obsolete ciphertext on a best-effort basis, retaining the current and preceding file sets.
- `openSibling` loads a chapter in the same signed edition for idle prefetch. It loads the edition key again and does not check for updates.
- `refresh` returns null for an unchanged signed manifest after checking the channel and decrypting the keyring again. A new edition returns a new chapter pair.

## Invariants

- `@gbe/platform` does not import `@gbe/core`; save validation/migration enters `importSaveJson` as a callback.
- Only non-extractable AES-256-GCM secret keys with exactly encrypt and decrypt usages pass `isEditionKey` on both write and read.
- Codes stay in memory. Unlock errors are limited to `invalid-code`, `unavailable`, `invalid-file` and `storage-failed`.
- Lock identifiers, placeholder block ids and opaque filenames are unique within the deck's lock list. Lock answers and plaintext IR stay in memory.
- An explicit answer can replace a stale wrapper or one with an invalid authentication tag. Malformed wrapper encodings and duplicate save entries fail before pack access.
- No plaintext book text is stored in IndexedDB or exported save JSON; `deleteLog` clears `chapters`, `highlights`, and `lastOpenedAt` atomically.
- `importSaveJson` caps input at `DEFAULT_SAVE_IMPORT_MAX_BYTES` (1 MiB) and fails closed without throwing.
- Imported URL fragments are untrusted after decompression. The app supplies their values to the corresponding core validator before using them.
- `createWebClock` treats local hours `< 6 || >= 22` as `night: true` and maps months `12,1,2` → winter, `3,4,5` → spring, `6,7,8` → summer, `9,10,11` → autumn.
- `createWebShare` never registers a `copy` handler or calls `preventDefault`; `AbortError` maps to `'cancelled'`.
- `shouldPromptSaveExport` defaults to a 7-day interval (`DEFAULT_EXPORT_INTERVAL_MS`).
- `createWebAudioSession` never requests microphone access and removes every event listener on `dispose()`.

## Hot paths
None.
