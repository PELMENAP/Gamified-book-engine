# Capacitor reader

Root `apps/mobile`. Package `@gbe/mobile`. The app imports the [shared reader](pwa.md), with native services implementing the [platform](platform.md) ports.

## Entry points

| File | Role |
|---|---|
| `apps/mobile/capacitor.config.ts` | Development app identifier, platform schemes and selected web resources |
| `apps/mobile/build.ts` | Builds the matching iOS or Android test channel and embeds its public signing pin |
| `apps/mobile/native.ts` | Starts a development build or selects an existing release, creates the project if absent and installs the native services before Capacitor sync |
| `apps/mobile/probe.ts` | `probe:ios` and `probe:android` prepare dedicated native [probe](probe.md) projects apart from reader outputs |
| `apps/mobile/index.html` | Local entry with a restrictive CSP and a separate region for optional assets |
| `apps/mobile/src/main.ts` | Mounts the reader on a matching native platform and provides save sharing |
| `apps/mobile/src/navigation.ts` | `subscribeMobileBack` handles Android back navigation while a reader is mounted |
| `apps/mobile/src/storage.ts` | `createMobileStorage` serializes save operations under private application data |
| `apps/mobile/src/license.ts` | `createPaidAccess` and `createPurchaseAccess` bind the edition vault to the book and signing identity |
| `apps/mobile/src/purchases.ts`, `apps/mobile/src/purchases.css` | `mountPurchases` offers native store purchase, restoration and preview through an injected provider |
| `apps/mobile/src/store.ts` | `mountStoreReader` binds the native purchase provider, memory-only preview and lifetime of the reader |
| `apps/mobile/src/device.ts` | `createMobileHaptics` and `createMobileAudioSession` supply native events to the shared reader |
| `apps/mobile/src/downloads.ts` | `mountAudioDownloads` manages explicit downloads and verified reads by digest |
| `apps/mobile/src/downloads.css`, `apps/mobile/src/safe-area.css`, `apps/mobile/src/styles.d.ts` | Controls, safe insets and CSS declarations |
| `apps/mobile/src/interruptions.ts` | `nativeAudioEvents` and `setMobilePlaybackActive` handle focus and playback state |
| `apps/mobile/prepare-native.ts` | Installs the [native audio bridge](../mobile-audio.md) and optional purchase provider in generated projects |
| `apps/mobile/native/android/GbeStorePlugin.java` | [Google Play](../mobile-android-store.md) one-time purchase provider |
| `apps/mobile/native/ios/GbeStorePlugin.swift` | [StoreKit](../mobile-ios-store.md) non-consumable purchase provider |
| `apps/mobile/native/android/GbeAudioSessionPlugin.java` | Android audio focus and output route changes |
| `apps/mobile/native/ios/GbeAudioSessionPlugin.swift` | iOS interruption and output route notifications |

## Commands

- `pnpm mobile:android` and `pnpm mobile:ios` write platform-specific resources under the mobile workspace. Both default to the neutral compiler fixture.
- Set `GBE_BOOK_DIR` to a book root. Books with locks require an explicit `GBE_LOCK_ITERATIONS` value.
- Use [release](../release.md) for separate output directories and [mobile licensing](../mobile-license.md) for store integration.
- The optional `GBE_AUDIO_CATALOG` points at a JSON array with one public HTTPS URL, integer byte size and SHA-256 per track.
- Fields are `track`, `url`, `size`, `sha256`. Use opaque names and no credentials. Only the catalog origins join the app's connection policy.
- The user sees the file size before starting a transfer. Playback reads only verified local bytes when the matching scene becomes active.

## Boundaries

1. The native entry checks the actual platform and loads the edition through its license port. A missing entitlement cannot trigger web activation.
2. The reader opens signed bundled files without any service worker, remote update check or browser Cache Storage.
3. Save export uses the native share sheet only on request. The temporary file lives in the cache directory.
4. Production signing and store submission are separate author actions. No production identity or store account is required to build the fixture resources.
