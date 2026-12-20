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

## Data

| File | Holds |
|---|---|
| `tools/boundaries.json` | Global groups and the per-package import allowlist |
| `tools/guard.json` | Forbidden patterns for code, CSS and HTML |
| `tools/docmap.json` | Doc budgets, checked files, external platform names |
| `tools/budgets.json` | Size budgets |

## Shared code

- `tools/lib/repo.ts`: repository root, walking, `codeFiles`, `report`.
- `tools/lib/lex.ts`: `lex` splits TypeScript into code without strings, code with strings, comments; lines are preserved.
- `lex` handles strings, nested template literals, regex literals and a shebang; `tools/test/lex.test.ts` covers them.
- `tools/lib/static-server.ts` provides `startServer` and `stopServer` for the PWA benchmark, accessibility checks and reader storage check on loopback.

## Encrypted web fixture

1. Install the headless browser with `pnpm exec playwright install chromium`.
2. Build the unencrypted reader with `pnpm --filter @gbe/pwa build`.
3. Build the channel with `pnpm book build --target=encrypt --book=packages/compiler/test/fixtures --channel=web --test-keys`.
4. Run `pnpm check:leaks dist/web --fixture --reader` to check only the public compiler fixture, without reading private book paths.

- `--fixture` uses `.bmd` fragments from `packages/compiler/test/fixtures/parts` and requires a nonempty manifest and pack.
- `--reader` runs `readFixtureStorage` in `tools/lib/reader-storage.ts` against `dist/pwa` in a fresh Chromium session.
- Returning from the chapter must produce a save with a position. `collectStorage` reads IndexedDB and Cache Storage in memory. An empty cache is valid.
- CI adds `--include-book` to check the same outputs and storage against the private sources available in the checkout.
- The unencrypted fixture in `dist/pwa` exercises saving. Only `dist/web` is checked for fixture plaintext in build files.
- `tools/test/leakcheck.test.ts` covers missing inputs, plaintext in files, gzip, mobile channels, database records and cached responses.

## Invariants

- Rules are data: a new forbidden pattern goes into a JSON file, not into a script.
- `tools/guard.ts` and `tools/boundaries.ts` match on code with strings blanked, so text in strings never triggers them.
- CI runs `node tools/leakcheck.ts dist --require` after builds. It scans every channel for book text and fails on missing or empty output.
- Diagnostics report counts and storage categories without paths, excerpts or stored values.
