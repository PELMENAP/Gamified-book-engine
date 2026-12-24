# Tools and CI
Root: `tools/`. Run with Node ≥ 22.18, which executes `.ts` directly. Tests: `tools/test/`. CI: `.github/workflows/ci.yml`.

## Commands

| Command | Script | Fails when |
|---|---|---|
| `pnpm check` | all below plus `tsc -b` and `vitest run` | any step fails |
| `pnpm check:docs` | `tools/docmap.ts check --strict` | missing path, link or name in docs; over budget; stale generated map |
| `pnpm docs:gen` | `tools/docmap.ts gen` | — writes `docs/map/INDEX.md` |
| `pnpm check:boundaries` | `tools/boundaries.ts` | import outside the allowlist; forbidden global; relative import into another package |
| `pnpm check:guard` | `tools/guard.ts` | comment in code; HTML sink; `eval`; `any`; clipboard write; `preventDefault` in a copy handler |
| `pnpm check:leaks` | `tools/leakcheck.ts` | a fragment of `book/notes/` or book text found in `dist/`, `.gz` included |
| `pnpm check:leaks dist/web --fixture --reader` | `tools/leakcheck.ts` | missing fixture text, outputs or reading position, or plaintext in encrypted output or reader storage |
| `pnpm check:budget` | `tools/budget.ts` | gzip JS of `dist/pwa` over `tools/budgets.json` |
| `pnpm bench:pwa` | `tools/bench-pwa.ts` | Playwright Chromium errors, CSP violations, position reload check, or missing `dist/pwa` |
| `pnpm check:a11y` | `tools/check-a11y.ts` | axe violations, missing landmarks/live region, targets < 44 px, keyboard, CSP or console errors |
| `pnpm check:offline` | `tools/check-offline.ts` | activation, offline reload, fallback, update or privacy failure |
| `pnpm check:mechanics` | `tools/check-mechanics.ts` | a reading mechanic of the mechanics book fails in Chromium; `GBE_DEBUG=1` adds the reason |
| `pnpm check:shop` | `tools/check-store.ts` | the [store](store.md) fails in Chromium: purchase, return, series, profile, cards, wheel, pages, offline, axe or leaks |
| `pnpm shop`, `pnpm shop:build` | `tools/store-build.ts` | — serves the store or writes `dist/store` |
| `pnpm mobile:demo:android` | `tools/mobile-demo.ts` | Android demo sync, encrypted asset check or debug APK build fails |
| `pnpm check:android <serial>` | `tools/check-android.ts` | The [offline emulator](mobile.md) loses progress, fails native controls or cannot finish the two-part demo |

## Data

| File | Holds |
|---|---|
| `tools/boundaries.json` | Global groups and the per-package import allowlist |
| `tools/guard.json` | Forbidden patterns for code, CSS and HTML |
| `tools/docmap.json` | Doc budgets, checked files, external platform names |
| `tools/budgets.json` | Size budgets |

## Mechanics scenario

- `tools/check-mechanics.ts` builds `packages/compiler/test/book-mechanics` into `dist/pwa-mechanics` and reads it twice from activation to the finale.
- It covers cards, glossary, interrogation, lock, highlights, copying, traces, mutation, night, locales, recap, portrait, scene codes and log removal.
- The page clock is fixed. `GBE_PWA_OUT` selects the output folder: `pwa` or `pwa-` with 1–32 lowercase letters.
- CI also checks the same book with EpubCheck, compiles its Typst source and runs `pnpm book release` on it.
- The store scenario also reads both parts of the demo in page mode, checks a single chapter advance, reaches the portrait, starts over and scans storage for plaintext.

## Shared code

- `tools/lib/repo.ts`: repository root, walking, `codeFiles`, `report`.
- `tools/lib/lex.ts`: `lex` splits TypeScript into code without strings, code with strings, comments; lines are preserved.
- `lex` handles strings, nested template literals, regex literals and a shebang; `tools/test/lex.test.ts` covers them.
- `tools/lib/site.ts` serves or builds a Vite site with extra files and its service worker. The reader and the store use it.
- `tools/lib/store-site.ts` prepares the books and the catalog. `tools/lib/reading.ts` fills the hand and checks large page controls in Chromium and Android WebView.
- `tools/lib/browser.ts` exports `launchBrowser`. `GBE_CHROMIUM` selects an installed Chromium when the pinned Playwright build is absent.
- `tools/lib/static-server.ts` provides `startServer` and `stopServer` for the PWA benchmark, accessibility checks and reader storage check on loopback.

## Encrypted web fixture

1. Install the headless browser with `pnpm exec playwright install chromium`.
2. Build the encrypted reader with `pnpm --filter @gbe/pwa build`.
3. Build the channel with `pnpm book build --target=encrypt --book=packages/compiler/test/fixtures --channel=web --test-keys`.
4. Run `pnpm check:offline` with the isolated fixture and a new signed content version.
5. Run `pnpm check:leaks dist/web dist/pwa --fixture --reader` for the public fixture without reading private book paths.

- `--fixture` uses `.bmd` fragments from `packages/compiler/test/fixtures/parts` and requires a nonempty manifest and pack.
- `--reader` runs `readFixtureStorage` in `tools/lib/reader-storage.ts` against `dist/pwa` in a fresh Chromium session.
- Returning from the chapter must produce a save with a position. `collectStorage` reads IndexedDB and Cache Storage in memory. `waitForStorage` polls it. An empty cache is valid.
- CI adds `--include-book` to check the same outputs and storage against the private sources available in the checkout.
- `tools/pwa-build.ts` builds the Vite shell and generates the Workbox worker. The worker precaches HTML, CSS, JS, fonts and the explicit list of installation files from [the PWA](pwa.md).
- The dev server and shell build share the same five installation files.
- On static hosting serve `install/reader.webmanifest` as `application/manifest+json` and the four icons as `image/png`.
- Installation launches the origin root without a chapter, trace or activation code.
- Optional `GBE_WEB_AUDIO_DIR` points to a dedicated directory, absolute or relative to the repository. Accept 1–64 regular MP3 files, each up to 8 MiB and 120 s, up to 64 MiB total.
- Files use the scene track ID plus `.mp3`. The ID is 1–128 ASCII letters, digits, underscores, hyphens or dots, without a leading dot. Links, extra files and malformed frames fail the build.
- `tools/pwa-build.ts` strips [ID3](https://id3.org/id3v2.4.0-structure) tags and checks [MPEG-1 Layer III frames](https://www.datavoyage.com/mpgscript/mpeghdr.htm) at 32, 44.1 or 48 kHz.
- Only the SHA-256 of each track ID, the MP3 content hash and size enter the Vite catalog. The worker skips `audio/`. The activated reader requests an individual file by hash on demand.
- `tools/lib/pwa-fixture.ts` provides `preparePwaFixture`, `pwaFixtureRoot` and `pwaSalesPath`. The PWA uses separate local test keys and one reusable test code.
- `pnpm pwa:demo` runs `tools/pwa-build.ts demo`. `tools/lib/demo-book.ts` exports `assembleDemoBook` and `prepareDemoFixture`.
- `withDemoBook` in the same file scopes plaintext to a synchronous build. `tools/test/demo-book.test.ts` checks cleanup on failure.
- The demo book is assembled in a private temporary directory, encrypted with its own test keys and removed before the server starts. It never enters `dist/`.
- The dev server links feature stylesheets from the page, because the CSP blocks the inline styles that Vite injects.
- `tools/lib/activate-fixture.ts` uses `activateFixture` to submit the test code without printing it. The benchmark times a page load after activation.
- The scanner checks each build tree, accepting a manifest and opaque pack together at its root or in its packs directory.
- `tools/test/leakcheck.test.ts` covers missing inputs, plaintext in files, gzip, mobile channels, database records and cached responses.

## Invariants

- Rules are data: a new forbidden pattern goes into a JSON file, not into a script.
- `tools/guard.ts` and `tools/boundaries.ts` match on code with strings blanked, so text in strings never triggers them.
- CI runs `node tools/leakcheck.ts dist --require` after builds. It scans every channel for book text and fails on missing or empty output.
- Diagnostics report counts and storage categories without paths, excerpts or stored values.
