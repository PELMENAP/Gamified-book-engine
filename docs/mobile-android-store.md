# Android one-time unlock

[GbeStorePlugin.java](../apps/mobile/native/android/GbeStorePlugin.java) supplies the optional Google Play provider for the [mobile license](mobile-license.md). The default paid download does not require this plugin. The provider supports one permanent, single-quantity in-app product with one eligible buy offer. It rejects ambiguous offers, rentals and preorders. It never consumes the purchase.

## Android integration

Use the generated Android app module for the optional in-app purchase variant only.

- Use the application ID associated with the product and its Play Console licensing public key. The plugin belongs in the Java namespace `org.gbe.reader.fixture`, alongside the generated `BuildConfig`.
- Enable `android.buildFeatures.buildConfig`. Define `GBE_STORE_PRODUCT` and `GBE_PLAY_PUBLIC_KEY` as quoted Java string literals with `buildConfigField`. Supply the exact product ID and the app's Base64-encoded RSA public key in X.509 SubjectPublicKeyInfo format. The app signing certificate and service account credentials have no role here.
- Add `implementation 'com.android.billingclient:billing:9.2.1'` to the app module. See the [Play Billing release notes](https://developer.android.com/google/play/billing/release-notes).
- Declare `android.permission.ACCESS_NETWORK_STATE` in the app manifest. Register `GbeStorePlugin.class` in `MainActivity` before `super.onCreate(savedInstanceState)`.

## Bridge

Every method takes `{ productId }` and rejects a different ID. Only one call runs at a time. The WebView never receives the raw receipt, purchase token, signature or order ID.

| Method | Result |
|---|---|
| `getProduct` | `{ productId, displayPrice }` from a fresh Play product query |
| `purchase` | Opens Play checkout from a resumed activity after an explicit user action. Returns `{ productId, status, verified }`. An already-owned response triggers an ownership query. |
| `current` | Queries current in-app purchases without launching checkout. Returns the same status object. |
| `restore` | Repeats the ownership query and can finish acknowledgement of an earlier purchase. |

Only `owned` grants access. For a matching [Play purchase](https://developer.android.com/reference/com/android/billingclient/api/Purchase), the plugin checks the package, product, quantity, token and RSA signature of the original UTF-8 purchase JSON using Android's `SHA1withRSA` verifier. A pending transaction returns `pending` without acknowledgement. A purchased transaction must already be acknowledged or complete [acknowledgement](https://developer.android.com/google/play/billing/integrate#process) before the call returns `owned`. Cancellation returns `cancelled`. Retry ownership on resume to recover pending transactions and interrupted checkout.

For `unowned`, the provider requires a successful explicit ownership query with no matching product and a validated internet connection. Play's local purchase list cannot distinguish a refund from other reasons for absence. The provider never invents a `revoked` event. A missing purchase during checkout, unavailable connection on an empty query, invalid receipt, timeout, disconnection or failed acknowledgement rejects the call. Preserve cached access on rejection, cancellation and pending status.

The bridge sets `verified` to true for accepted results. For cancellation and absence this records the Play response. Only a matching receipt carries a purchase signature. Network validation cannot guarantee that Play refreshed its cache. Local checks cannot establish receipt freshness or prevent tampering on a compromised device. Google recommends [server-side purchase verification](https://developer.android.com/google/play/billing/security). This offline reader uses device-local evidence and sends no receipt to an application server.
