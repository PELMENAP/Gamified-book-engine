# Mobile store review package

Working draft for the author. Device captures, native accessibility results and completed store declarations are separate release evidence. Use the notes for **one** license model followed by the shared walkthrough. Keep the data and media worksheets internal. Remove optional steps absent from the submitted edition.

## Notes for the reviewer

The app is a Russian-language interactive reader. The reader chooses how to experience a chapter through cards that affect authored text, presentation or sensory cues. Card choices can change a later reading. Text remains selectable and the reader controls progression. There is no app account, publisher sign-in or web activation code.

### Paid download (`store-paid`)

The download includes the full edition. Open the installed app on an unlocked device. On a fresh installation tap «Читать» to see the interactive controls. There is no second payment or restoration screen inside this edition. The book can open with network access disabled after installation.

### Free preview with one full-book purchase (`store-iap`)

1. On a device without a saved entitlement, open «Полная книга» and tap «Читать фрагмент». The preview is bundled with the app and is available without checkout. Its progress is temporary and does not become the full edition save.
2. Follow the shared walkthrough below. The offer remains above the preview. If the price is unavailable, connect to the store and tap «Загрузить цену». The preview remains usable.
3. In the store's test purchase environment, tap «Купить книгу за …» with the localized price. This opens the platform purchase sheet for a single permanent unlock. Dismiss it to see «Действие отменено.» Confirming a test transaction instead opens the full edition once ownership is verified and access is saved. There is no subscription.
4. If approval is pending, use «Уточнить статус покупки» or return to the app after approval. Pending access leaves the full edition locked.
5. For restoration use an installation without local access and the same store account that owns the test purchase. Tap «Восстановить покупки» while online. iOS requests a store sync. Android queries existing Play purchases. Neither action starts another checkout. When local access already exists, the app opens the full edition directly and hides the offer.
6. After opening the full edition, close and reopen the app offline. Saved access is available on the unlocked device. A store connection is needed for a new purchase or restoration. Confirmed loss of ownership closes the full reader.

### Shared walkthrough

| Try | What to look for |
| --- | --- |
| On «Карты перед частью 1» focus or select a card with material for this chapter. | A sample appears below the deck if one is available. The bottom panel shows the selected cards and how many are still needed. |
| Fill the four slots and tap «Начать часть». Reopen «Карты» from the reading toolbar, replace one card and tap «Вернуться к тексту». | Compare the passage or presentation when returning to the chapter. The selected set can be changed without a purchase. |
| Open «Выделения», choose «Отмечать абзацы» and mark a paragraph. | Reopen «Выделения» and use «Отрывок 1» on a fresh save to jump back. An individual mark has a delete action. |
| Open «Настройки», choose «Режим темпа» and try «Всегда по абзацам» or «Всегда прокрутка». | After «Закрыть», the reader controls when to reveal more text or scroll. |
| In the full edition, move several paragraphs into the chapter and let the reading position save. Relaunch offline and tap «Продолжить». | Bundled text and local progress work without a chapter download. Preview progress is session-only. |
| In «Настройки» tap «Экспорт сейва». | The native share sheet offers a JSON copy of the current save. On Android dismiss it with Back to see «Экспорт отменён.». Sharing is optional. |

### Accessibility and optional sound

- In «Настройки» try «Размер шрифта», «Межстрочный интервал», «Шрифт», «Тема» and «Контраст». These controls are independent of card slots. «Упростить голоса» simplifies presentation.
- Enable VoiceOver or TalkBack and turn on «Режим скринридера». Return to the chapter for linear reading. Navigate the card controls, the «Текст главы» landmark and the paragraph marking buttons. With a hardware keyboard, use Tab and Shift+Tab between controls and Enter or Space on buttons.
- Sound is optional. For editions with an audio catalog, expand «Аудио для чтения без сети». A byte count appears before each «Скачать» button. Skip this step to keep reading without audio. To try it, select one download, wait for «Доступно без сети.» and enable «Звук» in settings. Playback depends on the selected scene and cards. Disconnecting headphones requires a further user gesture before playback resumes.
- On supported devices a configured pulse can include vibration. System reduced motion suppresses the native vibration pattern. Reading does not require vibration or headphones.

## Privacy and permissions worksheet

These rows describe app behavior at source level. Match them to the shipping native targets, product configuration, third-party SDK disclosures and hosting arrangements before entering App Privacy or Data safety answers. The word “local” describes the app's own data path. Device backups, clipboard sync and destinations chosen by the reader have separate behavior.

| Data or capability | Purpose and handling | What can leave the app |
| --- | --- | --- |
| Reading state and preferences | [Full saves](formats/save.md) contain position, selections, story facts, settings and opened lock records. [Native storage](../apps/mobile/src/storage.ts) writes private JSON files. [Preview storage](../apps/mobile/src/store.ts) uses memory. Lock answers are excluded from saves. | No automatic reader upload or publisher cloud sync. Export can include these fields. |
| Reading activity and highlights | [Local activity](../apps/pwa/src/telemetry.ts) includes time on passages and qualifying copy events. Saved highlights use block identifiers and offsets. Copy detection observes selected ranges during copying. | No telemetry endpoint. «Журнал» toggles recording. «Отключить и очистить журнал» disables logging, clears chapter history and highlights, and resets the last-open timestamp. It preserves position, settings and other progress. Older exported copies are independent. |
| Edition access | [Mobile license](mobile-license.md) stores access in device secure storage. The paid edition provisions locally. | Edition keys stay out of save exports. The reader does not ask for a license code or a publisher account. |
| Purchase activity in the optional IAP build | The active store provider queries prices and ownership, processes checkout and handles restoration. StoreKit and Play Billing handle store account and payment UI. | The platform store participates in these requests. No publisher receipt server. The reader receives price, product and status fields. Review [iOS](mobile-ios-store.md) and [Android](mobile-android-store.md) separately. |
| Optional audio | [Download controls](../apps/mobile/src/downloads.ts) request a selected HTTPS asset and keep verified bytes locally. Listening reads local files. | A configured host or CDN receives the requested path and network metadata such as source IP. Establish operator, logging, retention, access and use of request records before classifying this traffic. Omit this flow for a build without a catalog. |
| Save transfer | [Export](../apps/mobile/src/share-save.ts) writes a temporary JSON file in app cache, opens the system share sheet and attempts cleanup afterwards. Import reads a user-selected file and validates it locally. | The chosen destination may receive the entire save, including activity and highlights. No app-operated transfer service. A save cannot transfer store ownership. |
| Reader-to-reader traces | [Trace preview](../apps/pwa/src/traces.ts) encodes chapter markers. Inclusion of pauses and the stopping point is optional. | The reader manually copies and shares the link. Recipients can read encoded marks. No passage text is included. |
| Diagnostics | «Сообщить об ошибке» can show a [sanitized report](../packages/shell/src/error-report.ts) for a recorded error. It includes runtime, versions, error fields, active card count and settings. | Manual copy after preview. No automatic report transmission. Consider separately any support process that receives pasted reports. |

### Native capabilities by variant

| Scope | Intended use | Release evidence to reconcile |
| --- | --- | --- |
| Both platforms | App-private files, device secure storage, file selection, share sheet, app visibility, [audio focus and route changes](mobile-audio.md) and [haptic output](../apps/mobile/src/device.ts). | Compare the iOS app and SDK privacy manifests, entitlements, usage descriptions and backup settings with the Android merged manifest, providers and backup rules. Audio is playback only. The reader does not request microphone, camera, contacts, location or phone state for these features. |
| Android | Network capability for remote services and vibration for optional pulse. The reader disables Android backup and [excludes app data](../apps/mobile/backup.ts) from cloud backup and device transfer on Android 12 and later. | Inspect `INTERNET`, `VIBRATE`, `allowBackup` and `dataExtractionRules` in the packaged app. Private saves and user-selected import do not require broad shared-storage access. |
| Android IAP | Play Billing and network validation for an empty ownership response. | Account for the billing library and `ACCESS_NETWORK_STATE` added by [native preparation](../apps/mobile/prepare-native.ts). Keep billing declarations specific to the purchase build. |
| iOS IAP | In-App Purchase and StoreKit transaction observation. | Match the configured product and capability to the submitted target. Separate store activity from publisher-operated data flows. |

The reader code has no advertising, cross-app tracking or third-party analytics flow. For each enabled external flow, record the recipient, fields, purpose, retention, whether processing is optional, account linkage and sharing. Reconcile store SDK behavior and any server logs before declaring that nothing is collected. Document the result for each submitted variant.

## Device media plan

Capture on the actual candidate in each submitted device family and locale. Use fresh reviewer-only state and author-approved, spoiler-free passages. Disable notifications and keep account details, receipts, identifiers, save contents, share targets and trace links out of frames. Retain the original device images separately from any localized promotional artwork.

| Order | Frame to prepare | Suggested Russian caption |
| --- | --- | --- |
| 01 | Card selection with the active counter and a visible example | «Выберите, как читать главу» |
| 02 | The selected presentation in a readable chapter, with the toolbar visible | «Вернитесь к тексту с другим набором карт» |
| 03 | A marked paragraph and the expanded highlights menu | «Возвращайтесь к отмеченным отрывкам» |
| 04 | Font, spacing and contrast controls at a readable scale | «Настройте текст под себя» |
| 05 | Full edition resumed offline with a saved position | «Продолжайте чтение без сети» |
| 06 | IAP only, unowned panel with preview, localized price and restore controls, for review context | «Откройте фрагмент до покупки» |
| 07 | Catalog only, expanded optional audio panel showing bytes before transfer | «Скачайте звук по желанию» |

For a short demonstration, record a continuous path from card selection to a marked paragraph, then reopen the full edition offline. Keep checkout, account sheets and external destinations out of public media. Capture private purchase evidence separately if requested by a reviewer.

## Author handoff

| Record per candidate | Value to supply |
| --- | --- |
| Identity | Store, application ID, release version, build number, content version and license model |
| Access | IAP product when applicable, test environment, one covered card and where its effect appears |
| Native evidence | Device model, OS, locale, accessibility run reference, offline run reference and media folder |
| Privacy | Privacy and support URLs, SDK inventory, final permission list, audio operator if enabled and disclosure decisions |
| Submission day | Date and outcome of the author’s store rule review in [decisions](decisions.md), including functionality, digital unlocks and initial downloads |

Use the [mobile map](map/mobile.md) to identify the relevant target. Keep device evidence separate from expected behavior in this draft. The author selects the final material and submits it to the store.
