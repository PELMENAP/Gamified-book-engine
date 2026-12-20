# Platform: ports and web adapters
Root: `packages/platform/src`. Package: `@gbe/platform`. Tests: `packages/platform/test/`. Requirements: `docs/SPEC.md` sections 4, 9, 10, 11.

## Entry points

| File | Defines |
|---|---|
| `packages/platform/src/ports.ts` | `StoragePort`, `PackPort`, `LicensePort`, `KeyPort`, `CryptoPort`, `SharePort`, `HapticsPort`, `AudioSessionPort`, `ClockPort` |
| `packages/platform/src/web-storage.ts` | `createIndexedDbStorage`: `StoragePort` over IndexedDB with `persist()` and atomic `deleteLog` |
| `packages/platform/src/web-keys.ts` | `createIndexedDbKeyPort` and `IndexedDbKeyPortOptions` provide a `KeyPort` scoped to a book and edition |
| `packages/platform/src/web-license.ts` | `createWebCodeLicense` and `WebCodeLicenseOptions` implement the code variant of `LicensePort` using an injected key port |
| `packages/platform/src/load-lock.ts` | `isLockReferences` checks the decrypted deck's `LockReference` array. `loadLock` accepts `LoadLockOptions` and returns a `LoadedLock` or null |
| `packages/platform/src/web-clock.ts` | `createWebClock`: `ClockPort` mapping local hour and month to `TimeState` |
| `packages/platform/src/web-share.ts` | `createWebShare`: `SharePort` over Web Share API and `navigator.clipboard.writeText` |
| `packages/platform/src/web-haptics.ts` | `createWebHaptics`: `HapticsPort` over `navigator.vibrate`, suppressed under `prefers-reduced-motion` |
| `packages/platform/src/web-audio-session.ts` | `createWebAudioSession`: `AudioSessionPort` over `visibilitychange`, `pagehide`, and optional `devicechange` |
| `packages/platform/src/save-file.ts` | `exportSaveJson`, `importSaveJson`, `buildSaveExport`, `createSaveExportFilename`, `shouldPromptSaveExport`, `downloadSaveFile` |
| `packages/platform/src/index.ts` | The only public surface of the package |
| `packages/platform/test/web-adapters.test.ts` | `fake-indexeddb` storage tests, clock night/season tests, share tests, save import/export tests |
| `packages/platform/test/web-license.test.ts` | Loopback activation, file removal, offline keyring decryption, isolation, aborts and invalid input |
| `packages/platform/test/load-lock.test.ts` | Reference validation, answer checks, pack substitution, save export and offline recovery |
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

## Invariants

- `@gbe/platform` does not import `@gbe/core`; save validation/migration enters `importSaveJson` as a callback.
- Only non-extractable AES-256-GCM secret keys with exactly encrypt and decrypt usages pass `isEditionKey` on both write and read.
- Codes stay in memory. Unlock errors are limited to `invalid-code`, `unavailable`, `invalid-file` and `storage-failed`.
- Lock identifiers, placeholder block ids and opaque filenames are unique within the deck's lock list. Lock answers and plaintext IR stay in memory.
- An explicit answer can replace a stale wrapper or one with an invalid authentication tag. Malformed wrapper encodings and duplicate save entries fail before pack access.
- No plaintext book text is stored in IndexedDB or exported save JSON; `deleteLog` clears `chapters`, `highlights`, and `lastOpenedAt` atomically.
- `importSaveJson` caps input at `DEFAULT_SAVE_IMPORT_MAX_BYTES` (1 MiB) and fails closed without throwing.
- `createWebClock` treats local hours `< 6 || >= 22` as `night: true` and maps months `12,1,2` → winter, `3,4,5` → spring, `6,7,8` → summer, `9,10,11` → autumn.
- `createWebShare` never registers a `copy` handler or calls `preventDefault`; `AbortError` maps to `'cancelled'`.
- `shouldPromptSaveExport` defaults to a 7-day interval (`DEFAULT_EXPORT_INTERVAL_MS`).
- `createWebAudioSession` never requests microphone access and removes every event listener on `dispose()`.

## Hot paths
None.
