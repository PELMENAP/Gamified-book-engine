# iOS non-consumable access

The optional StoreKit 2 bridge sells one non-consumable that unlocks the full edition. The preview works without a transaction. The paid app and web editions do not need this plugin.

## Native setup

Use an iOS 15 or newer deployment target and a target with In-App Purchase enabled. The native preparation step must supply a top-level Swift string constant named `gbeStoreProduct` in the same scope as `GbeStorePlugin` and register the plugin with the Capacitor bridge. Use the same non-consumable identifier in the app configuration, native build and App Store Connect. Keep the product identifier stable across updates. It scopes the stored edition key.

StoreKit supplies the displayed price and currency. If the product is absent, belongs to another type or cannot be loaded, keep the preview available and allow another attempt. The app does not set a fallback price. Restoration and entitlement lookup do not require a successful product lookup.

## Bridge

Every method on `GbeStore` takes `{ productId }`. The native bridge rejects a missing identifier or a value different from the one selected at build time.

| Method | When to call | Result |
| --- | --- | --- |
| `getProduct` | Presenting the offer | `{ productId, displayPrice }` from the localized product |
| `purchase` | Explicit purchase action | Entitlement result from the StoreKit purchase sheet |
| `current` | Passive refresh, including a transaction update | Entitlement result without a payment or account sync prompt |
| `restore` | Explicit restore action | Entitlement result after [AppStore.sync()](https://developer.apple.com/documentation/storekit/appstore/sync()) |
| `finish` | After the full edition key is stored and readable | Empty success for a delivered or already finished transaction |

Entitlement results contain `productId`, `status` and `verified`. A successful status response alone never grants access. The store license must match the product and require `owned` with `verified: true` before provisioning the full edition.

| Status | Meaning | Effect on local access |
| --- | --- | --- |
| `owned` | StoreKit verified the matching non-consumable purchase or current entitlement with no revocation | Provision access and acknowledge delivery |
| `revoked` | A verified matching transaction has a revocation date | Block access and clear the full edition key |
| `unowned` | No current entitlement or matching transaction history | Clear access only for `verified: true` following a successful user-requested sync |
| `pending` | Approval is outstanding | Keep existing access and wait for an update |
| `cancelled` | The user dismissed the purchase or sync | Keep existing access |

For pending and cancelled responses, `verified: true` identifies a StoreKit operation outcome. Neither outcome supplies a transaction for delivery. A passive lookup with empty history sets `verified: false`. A rejected promise, an unverified transaction or an inconsistent history also leaves any previously stored key in place. Offline access can therefore outlast a refund until StoreKit provides a verified revocation.

## Delivery and recovery

The native bridge observes [transaction updates](https://developer.apple.com/documentation/storekit/transaction/updates) and reads [unfinished transactions](https://developer.apple.com/documentation/storekit/transaction/unfinished) at launch. A verified change to this product emits `entitlementChanged` with only the product identifier. Refresh the license through `current` on this event. An event alone grants no access. Serialize refresh, purchase, restore and delivery calls. If an event arrives during provisioning, refresh again after the operation settles.

The plugin remembers the verified transaction identifier in memory. After successful provisioning, `finish` searches the unfinished sequence for that identifier, checks verification, product type and revocation again, then calls [Transaction.finish()](https://developer.apple.com/documentation/storekit/transaction/finish()). A storage failure must leave the transaction unfinished. On relaunch the client can recover through a fresh entitlement lookup and repeat delivery. An acknowledgement failure after successful storage does not invalidate local access.

StoreKit verification runs on the device. Receipt data, signed transactions and customer identifiers stay out of JavaScript. The bridge has no purchase server. This design does not prevent a modified client from bypassing the local license check.
