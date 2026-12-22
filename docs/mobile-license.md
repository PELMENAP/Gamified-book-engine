# Mobile access

The paid app uses `createPaidAccess(bookId, parts, keyId)`. Its caller invokes `license.unlock()` on native startup, then opens bundled packs with the returned key port only on success. A previously saved full key works offline. A new installation imports the paid edition key from the two build inputs. The interface accepts no reader-entered activation code.

The app binary contains both parts. Splitting a key slows extraction and cannot protect it from a determined person who has the binary. Never include the publisher's master or signing key in a mobile app.

## Device storage

The native adapter uses [Capacitor Secure Storage](https://github.com/aparajita/capacitor-secure-storage) with synchronization disabled. It requests a device-only, unlocked Keychain entry on iOS. Android uses the plugin's Keystore-backed storage. The entry name includes a digest of the license model, book ID, pinned signing key ID, product ID and edition. A different signing pin or product uses a separate entry.

The native bridge handles key material during provisioning and reads. The reader receives only a non-extractable AES-GCM handle. Temporary byte buffers are cleared after import. JavaScript strings and native bridge copies cannot be reliably erased. Native storage errors never redirect the reader to browser storage. Save exports contain no edition keys.

## Optional purchase flow

The default test build selects `store-paid`. For `store-iap`, set both `GBE_STORE_PRODUCT` and `GBE_PREVIEW_CHAPTERS` before building. Choose a book with more chapters than the preview count. The first chapters must be self-contained. Preview resources under `preview/` have a separate key and omit the final portrait. The complete edition uses `packs/`. Preview progress lives only in the current app session and is separate from the full save and its lock wrappers.

Run `pnpm --filter @gbe/mobile sync:android` with the [Play public key](mobile-android-store.md) in `GBE_PLAY_PUBLIC_KEY`, or `pnpm --filter @gbe/mobile sync:ios` on macOS with the [StoreKit setup](mobile-ios-store.md). These commands create missing projects, prepare the bridges and sync. Add `--open` for the IDE. Generated purchase projects use `dist/native-store/` inside `apps/mobile`. Keep the test app identity separate from any production identity. The paid and IAP fixtures share an app ID and should use separate test installations.

The device probe has independent commands and a different app ID. Clear product and release variables before using `pnpm --filter @gbe/mobile probe:android` or `pnpm --filter @gbe/mobile probe:ios`.

`createPurchaseAccess` binds one product and a separate preview key to a `StoreProvider`. The provider must verify the store transaction, its product and its entitlement status through the native store SDK. A user claim, an unverified receipt or a local preference cannot establish ownership.

| Action | Caller | Effect |
|---|---|---|
| `isUnlocked()` | Offline start | Reads the local full-edition key without starting a transaction |
| `loadPreviewKey()` | Preview reader | Imports an independent, non-extractable preview key with AES-GCM encrypt and decrypt usages. It can wrap preview locks only. |
| `refresh()` | Store entitlement synchronization | Queries current verified ownership without a purchase |
| `unlock()` | Explicit purchase button only | Uses the stored key if available or requests one purchase |
| `restore()` | Restore purchases button | Requests restoration from the store without purchasing |

Only verified ownership of the bound product installs a full key. Verified revocation or loss of ownership blocks access and removes the key. Cancellation, pending transactions and store outages grant no new access. The caller must close the full reader when the entitlement is revoked and require a successful refresh or restoration before reopening. A purchase build requires a native store provider and a distinct preview package.
