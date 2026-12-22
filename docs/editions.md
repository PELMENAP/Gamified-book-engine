# Static editions

The compiler uses the book's declared part and chapter order. Each edition selects one path through the same scene text, layers, laws and glossary as the reader.
Keep the two profiles, `print.yaml` and `epub.yaml`, in the `editions` folder of the book directory. Set `edition` to match the filename.

```yaml
edition: print
cards: [thoughts, facts]
laws: { mind: goal }
decay: 0
time: { night: false }
glossaryStage: final
replaceInteractive: print
```

Use the book's card and law IDs. Choose a non-negative glossary stage or `final` for the last authored form.

## Authoring a replacement

Give each `::interrogation`, `::lock` and `::portrait` exactly one `::print` block.
Place it directly inside the interactive block or immediately after its closing `::end` in the same container and source file.
Use the inside form for a standalone portrait file shared with an encrypted edition.

```text
::interrogation{id=route with=guide}
Q Какой дорогой пойдём?
A river Вдоль берега. => law.route=river
A hill Через холм. => law.route=hill
::print
{if law.route == river: Они пошли вдоль берега.}
{if law.route == hill: Они поднялись на холм.}
::end
::end
```

This example assumes a book declaring a `route` law with `river` and `hill` values. Choose one in the edition profile.
Run `pnpm book ids` for permanent paragraph IDs. Keep the replacement's own IDs separate from the interactive paragraphs.

The static compiler replaces the entire interactive subtree before lowering it into the chapter. Only the replacement occupies that position.
It retains the enclosing scene and ordinary markup, including inline conditions. At least one replacement paragraph must survive resolution with the selected cards and laws.
An unrelated layer insertion beside a hidden replacement does not count. Keep interactive blocks and their replacements out of layer files.
Nested interactive blocks, orphan replacements, missing replacements and multiple replacements are errors.

## Commands

Run from the repository root. Add `--book=<dir>` for another book.

| Target | Lint | Build | Output |
|---|---|---|---|
| Print | `pnpm book lint --target=print` | `pnpm book build --target=print` | `editions-out/print/book.typ` |
| EPUB | `pnpm book lint --target=epub` | `pnpm book build --target=epub` | `editions-out/epub/book.epub` |

These are plaintext outputs. Keep them separate from the encrypted web and mobile channels.
For a print proof run `typst compile editions-out/print/book.typ editions-out/print/book.pdf` and review the layout.
For EPUB set `SOURCE_DATE_EPOCH` to the release timestamp in Unix seconds and run `epubcheck editions-out/epub/book.epub` after building.

## Select another language

Use the exact language tag from `book.yaml`. The chosen locale controls the title, the snapshot for conditions such as `locale == en`, translated paragraph runs and publication metadata. EPUB stores the full tag. Typst uses its two or three letter primary language. The compiler rejects malformed tags, undeclared languages and ambiguous declarations that differ only by case.

```sh
pnpm book lint --target=epub --locale=en
pnpm book build --target=epub --locale=en
pnpm book build --target=print --locale=en
```

An explicit `--locale=en` writes `editions-out/locale-en/epub/book.epub` and `editions-out/locale-en/print/book.typ`. This separation also applies when explicitly naming the original language. Omitting the flag keeps the default locale and paths in the table.

The [translation loader](formats/translations.md) uses the source runs for missing and stale translations. A warning counts blocks without a current translation across the compiled static chapter sources, including alternatives hidden by the selected cards. The count excludes protected interactive subtrees and can include their print replacements. Use `pnpm book lint --target=print --locale=en` for individual block diagnostics, including updated source hashes. `--strict` retains the full pipeline's warning policy across declared locales.

The last section of each new template groups the `::print` paragraphs in the same `blocks` mapping as ordinary paragraphs. Use a distinct permanent ID for every replacement. The final chapter also receives print replacements from standalone portrait files. Private passages, answers and interactive prompts stay outside the template. The translated replacement runs appear only in static editions.

The [local release command](release.md) accepts the same locale for both static editions. Release outputs stay inside the unique release directory. Web and mobile builds retain their full locale lists.
