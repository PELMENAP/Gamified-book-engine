# Platform: ports and web adapters
Root: `packages/platform/src`. Package: `@gbe/platform`. Tests: `packages/platform/test/`. Requirements: `docs/SPEC.md` sections 4, 10, 11.

## Entry points

| File | Defines |
|---|---|
| `packages/platform/src/ports.ts` | `StoragePort`, `PackPort`, `LicensePort`, `KeyPort`, `CryptoPort`, `SharePort`, `HapticsPort`, `AudioSessionPort`, `ClockPort` |
| `packages/platform/src/web-storage.ts` | `createIndexedDbStorage`: `StoragePort` over IndexedDB with `persist()` and atomic `deleteLog` |
| `packages/platform/src/web-clock.ts` | `createWebClock`: `ClockPort` mapping local hour and month to `TimeState` |
| `packages/platform/src/web-share.ts` | `createWebShare`: `SharePort` over Web Share API and `navigator.clipboard.writeText` |
| `packages/platform/src/save-file.ts` | `exportSaveJson`, `importSaveJson`, `buildSaveExport`, `createSaveExportFilename`, `shouldPromptSaveExport`, `downloadSaveFile` |
| `packages/platform/src/index.ts` | The only public surface of the package |
| `packages/platform/test/web-adapters.test.ts` | `fake-indexeddb` storage tests, clock night/season tests, share tests, save import/export tests |

## Data flow

1. `shell` wires platform adapters to `StoragePort`, `ClockPort`, `SharePort` (and future pack/license/key/crypto/haptics/audio adapters).
2. `createIndexedDbStorage` serializes writes into database `gbe-reader` (store `saves`, schema version `1`).
3. `importSaveJson` checks size via UTF-8 byte length before `JSON.parse`, then runs the caller's validator callback.

## Invariants

- `@gbe/platform` does not import `@gbe/core`; save validation/migration enters `importSaveJson` as a callback.
- No plaintext book text is stored in IndexedDB or exported save JSON; `deleteLog` clears `chapters`, `highlights`, and `lastOpenedAt` atomically.
- `importSaveJson` caps input at `DEFAULT_SAVE_IMPORT_MAX_BYTES` (1 MiB) and fails closed without throwing.
- `createWebClock` treats local hours `< 6 || >= 22` as `night: true` and maps months `12,1,2` → winter, `3,4,5` → spring, `6,7,8` → summer, `9,10,11` → autumn.
- `createWebShare` never registers a `copy` handler or calls `preventDefault`; `AbortError` maps to `'cancelled'`.
- `shouldPromptSaveExport` defaults to a 7-day interval (`DEFAULT_EXPORT_INTERVAL_MS`).

## Hot paths
None.
