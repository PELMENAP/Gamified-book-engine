# Chapter translations

The source file for each language and chapter lives in `locales/<locale>/<chapterId>.yaml` under the book directory.
It uses `SOURCE_FORMAT = 1`. The reader uses the locale in the snapshot taken when opening the chapter.

## Author workflow

1. Add the target language to `locales` in `book.yaml`. Keep the original language as `defaultLocale`.
2. Give every paragraph a permanent ID, including paragraphs in layers. Finish the book structure so the encrypted chapter compiler can read all declared chapters.
3. Run `pnpm book translations --book=book --locale=en`. Add `--chapter=ch01` to create only that chapter's file.
4. Open `ch01.yaml` in the new folder `locales/en` of the book directory. Each source paragraph occupies four lines starting with a `#`. Replace the strings in `runs` and remove the initial `#` on all four lines of that entry. Leave the trailing comma between entries.
5. Run `pnpm book lint --book=book --chapter=ch01`. Use `pnpm book build --target=text --book=book --chapter=ch01 --locale=en` for a local preview.

The command writes only missing files. Each template is a private author source with the original wording, so keep it outside public build directories.
All rows start disabled to keep missing translations visible in the lint report. The command uses the encrypted chapter compiler to separate protected passages before extracting source runs. It creates no encryption keys.

## Source fields

| Field | Meaning |
|---|---|
| `format` | Numeric version of the book source schema |
| `blocks` | Mapping of quoted permanent block IDs to translated entries |
| `sourceHash` | Lowercase SHA-256 of UTF-8 `JSON.stringify` of the ordered array of original run strings |
| `runs` | Translated strings in the same order as the compiled text runs |

Preserve the run count and the difference between whitespace-only runs and visible runs. Keep spaces that join adjacent phrases.
The array includes conditional variants and mutation stages. Inline markup stays in the compiled chapter, so translated strings contain only text.
Translations cover normal chapter and layer paragraphs. A separate section of the same template includes authored `::print` replacements for locks, interrogations and portraits, including replacements from separate portrait files in the last chapter. Print paragraphs have distinct permanent IDs and are selected only for static editions. The template excludes protected lock passages, interactive choices and interactive portrait statements.

## Source changes

Missing or stale translations produce a warning and fall back to the original block. Extra entries for absent or protected IDs are ignored with a warning.
To update an existing file after an edit, compare the affected source paragraph with the translation, update the run strings and use the new hash from the lint warning.
Invalid fields, run counts and whitespace mismatches are errors. Strict compilation also rejects warnings. The loader accepts at most 64 locales and 8 MiB per chapter file.

## Runtime

The encrypted [reader metadata](reader-meta.md) carries the locale list and optional `translations` array. Each entry contains a locale and a block map of translated run arrays.
Hashes and source comments stay in the authoring workspace. Legacy metadata without translations uses the original language.
The resolver indexes translations by locale, block ID and original run position after evaluating the authored conditions. A translated run replaces its displayed text, including any glossary display form. The glossary definition keeps its own authored data.
