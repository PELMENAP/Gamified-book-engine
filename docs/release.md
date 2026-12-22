# Local release and preservation

## Prepare one source tree

Use the repository root, Node 22.18 or later and pnpm 10. Install the pinned workspace dependencies. The source directory needs a book and deck, declared parts and chapters, and the two canonical edition files described in [Static editions](editions.md). Keep permanent block IDs stable across edits.

Run the following command for a book without knowledge locks.

```sh
pnpm book release --book=book --test-keys
```

For locks, append `--lock-iterations=N` using the integer calibrated with the Android probe. A desktop timing does not establish that value. To date an EPUB, set `SOURCE_DATE_EPOCH` to the publication timestamp in whole Unix seconds before the command. The default is a fixed draft timestamp. The optional `GBE_AUDIO_CATALOG` points to the native audio catalog.

The CLI accepts only test builds. It passes the selected source and a fresh release ID to each resource builder. The builders require `GBE_RELEASE_TEST=1` for the release output override. The orchestrator sets this flag itself. A bare environment variable cannot substitute for the explicit `--test-keys` flag. The command creates no production key, makes no purchase, signs no native binary and publishes nothing.

For a translated static edition, add `--locale=en` to the release command, substituting a locale declared in the book. This selects the publication language for EPUB and Typst. Interactive channels keep their language selector. The release directory names remain unchanged. Review source-language fallbacks before handing a translation to a publisher.

## Collect the outputs

Each invocation creates a distinct ID such as `release-ABC123`. Keep the printed ID with the build record. The example paths below use that illustrative ID.

| Output | Location | Intended use |
|---|---|---|
| Web | `dist/release-ABC123/web/` | Local HTTPS origin or loopback server with the shell, worker, encrypted packs and test activation files |
| iOS | `dist/release-ABC123/ios/` | Web resources for the iOS Capacitor project |
| Android | `dist/release-ABC123/android/` | Web resources for the Android Capacitor project |
| Print | `editions-out/release-ABC123/print/book.typ` | Plaintext source for Typst layout and proofreading |
| EPUB | `editions-out/release-ABC123/epub/book.epub` | Plaintext canonical edition for EPUBCheck and reader review |

Use the five outputs together only after exit status zero. A failed stage leaves partial files in that run's directories. Correct the reported stage and run the command again for a new ID. Retain the last accepted output until its replacement has passed the release gates. Never serve the repository, `dist/`, `editions-out/` or any key directory as a public web root. An individual test web build is suitable for local testing only.

For native handoff, set `GBE_RELEASE_TEST=1`, `GBE_RELEASE_ID` to the printed ID and `GBE_RELEASE_CHANNEL` to the matching platform in a shell local to the handoff. Run `pnpm --filter @gbe/mobile sync:ios` on macOS or `pnpm --filter @gbe/mobile sync:android`. The launcher uses the matching `<channel>.profile.json` beside the resources to select the product, skips resource compilation and installs the native bridges before sync. Supply the original product configuration for an IAP release. Clear the three release variables after syncing. Without them the same commands rebuild development resources. Build and sign applications separately in the appropriate platform toolchain. See [reviewer materials](store-review.md).

Optional web sound uses `GBE_WEB_AUDIO_DIR` with public MP3 loops matching the authored track IDs. Supply up to 64 tracks of at most 8 MiB each and 64 MiB total. Keep dialogue, spoilers and private recordings out of the directory. Audio is public and separate from the encrypted chapters. The app downloads a track when its enabled bus requests playback. Native downloads use the separate catalog.

Raise `contentVersion` when shipping v3 card hints or v4 character and theme labels to readers of older editions. The browser selects updates by the signed content version.

## Handoff gates

Record the source revision, app and content versions, public signing key ID, release ID, dependency lockfile, lock calibration and artifact checksums. Before any public release, run the repository and leak gates on the encrypted channels, exercise offline updates, run EPUBCheck, compile and proofread the Typst PDF, and verify device budgets, accessibility and store behavior. Keep the intentionally readable editions outside encrypted build scans. A test credential, fixture app ID or test signing pin is unsuitable for production distribution.

Check the current store rules before submission. The author authorizes production keys separately, owns backups and submits the native builds. Mobile paid builds contain enough material to reconstruct their edition key. Splitting it only slows extraction. See [Mobile access](mobile-license.md) for purchase restoration and the native entitlement provider.

## Protect continuity

Losing `MASTER` makes compatible updates impossible. The local web and mobile test scopes are `keys/gbe-release-test/` and `keys/gbe-mobile-test/`. Each further book gets its own folder under `books/` inside that scope. They are private and separate from any production archive. Keep the original edition key, manifest signing private key, master, public pin, book identifier, encrypted sales ledger and issued activation files together by edition. Keep sales exports under restricted access. Never put secrets, private source notes or a sales export into a public package, ticket, log or source-control commit.

Keep two independently encrypted backups in separate locations. Store recovery credentials separately and designate a recovery owner. Before releasing an update, restore a copy in an isolated workspace and confirm that a previously activated device can open a newer signed edition. Keep old static activation files available to purchasers. Stage each full set in a new directory and switch the served tree atomically because pack filenames can recur across versions. Increase the content version for every content change. A corrective release restoring earlier text also needs a higher version.

## End of support

1. Preserve the source tree, canonical edition settings, build tools, dependency lockfile, rights records and recovery instructions in a private archive.
2. Obtain the author's permission for the final distribution terms and any third-party audio or font redistribution. Export a complete canonical EPUB and a proofread PDF from the selected authorial replacements. Both can be read locally without activation.
3. Give purchasers an archival download with the readable editions, public checksums and offline reading instructions. Verify on a fresh machine with no network or activation files. Retain a second independent distribution copy.
4. For interactive preservation, prepare a final signed reader with an explicitly licensed offline entitlement and all required packs bundled. Keep the original book ID and permanent block IDs. Verify import of existing saves and preserve the reader and its source together. Never publish the master, signing key, sales ledger or a customer's activation code.
5. Announce the transition in advance and keep the original activation host available during the migration period. Retire it only after confirming that the archival edition works independently.

The local release command generates the canonical editions. A final interactive entitlement requires an author-approved reader release and a separate distribution decision.
