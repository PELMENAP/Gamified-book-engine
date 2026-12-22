# Book data
Root: `book/`. Owner: the author. Format reference: `docs/SPEC.md` section 5. Layout: `book/README.md`.

## Files present

| Path | Holds |
|---|---|
| `book/book.yaml` | Book id, title, locales, parts, content version (`BookMeta`) |
| `book/deck.yaml` | The 16 cards and availability per part (`DeckSource`) |
| `book/laws.yaml` | Ontology flags (`LawSource`) |
| `book/previews/` | 16 neutral spoiler-free Russian `.bmd` card previews referenced by `book/deck.yaml` |
| `book/demo/` | A complete two-part demo book for `pnpm studio:demo`, `pnpm pwa:demo` and `pnpm shop`; it takes the deck, laws and previews from `book/` |
| `book/store.yaml` | Storefront texts, test prices, covers and series for `pnpm shop` ([store.md](../formats/store.md)) |
| `book/tombstones.yaml`, `book/demo/tombstones.yaml` | Retired block ids of the book and of the demo |
| `book/notes/README.md` | Why `book/notes/` is excluded and where the concept file goes |

## Invariants

- `book/notes/` never reaches a build; `tools/leakcheck.ts` searches `dist/` for its fragments.
- Everything written for the demo is a placeholder, not canon; the author replaces it.
- Block ids are assigned by `book ids`, never by hand; deleted ids go to `tombstones.yaml` of the same book; for the demo run `pnpm book ids book/demo`.
- Rule cards select reader features with the presentation classes `card-recall`, `card-decoder` and `card-witness`.
