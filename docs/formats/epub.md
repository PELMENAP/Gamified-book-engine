# EPUB 3 and Typst exports

Both renderers consume the selected paragraphs in `StaticEdition`. These files contain readable text.
Keep them separate from encrypted channels, activation files and reader storage.

## EPUB package

The archive uses the EPUB 3 package format and ZIP32 with stored members. Paths are generated ASCII names.
Text is UTF-8. The first member is `mimetype`, containing the exact ASCII bytes of `application/epub+zip` with no BOM or newline.

All members except the first two are in the `EPUB` folder of the archive.

| Member | Role |
|---|---|
| `META-INF/container.xml` | Points to the OPF package document |
| `package.opf` | Title, optional author, language, identifier, modification date, accessibility metadata, manifest and spine |
| `nav.xhtml` | Title, optional author and linked table of contents at the start of the spine |
| `chapter-N.xhtml` | Numbered heading and escaped paragraphs of one chapter, starting at 1 |
| `book.css` | Reflowable text and relative spacing |

Set `SOURCE_DATE_EPOCH` to the publication revision time in whole Unix seconds before an edition release.
The draft default is `1980-01-01T00:00:00Z`. The package identifier is `gbe-` followed by a lowercase SHA-256 digest.
Hash the UTF-8 JSON array of book ID, content version, locale, title and author, followed by each chapter's JSON array of ID and paragraphs in order.
The identifier distinguishes content variants. The modification date is independent of it.

## ZIP32 layout

All numbers are unsigned little-endian. Byte offsets are relative to the start of each record.
The layout constants and writer are in `packages/compiler/src/archive.ts`.
All local records precede the central directory. Its entries follow the same member order.

| Field | Local offset | Central offset | Bytes | Value |
|---|---:|---:|---:|---|
| Signature | 0 | 0 | 4 | Local `0x04034b50`, central `0x02014b50` |
| Creator version | — | 4 | 2 | 20 |
| Required version | 4 | 6 | 2 | 20 |
| Flags | 6 | 8 | 2 | 0 |
| Compression | 8 | 10 | 2 | 0 |
| DOS time | 10 | 12 | 2 | 0 |
| DOS date | 12 | 14 | 2 | `0x0021` |
| CRC-32 | 14 | 16 | 4 | Checksum of the member bytes |
| Stored size | 18 | 20 | 4 | Byte length |
| Original size | 22 | 24 | 4 | Same byte length |
| Filename length | 26 | 28 | 2 | ASCII length |
| Extra field length | 28 | 30 | 2 | 0 |
| Comment length | — | 32 | 2 | 0 |
| Disk | — | 34 | 2 | 0 |
| Internal attributes | — | 36 | 2 | 0 |
| External attributes | — | 38 | 4 | 0 |
| Local header offset | — | 42 | 4 | From archive start |
| Filename | 30 | 46 | variable | Member path |

Each local filename is immediately followed by the stored body. Each central entry ends after its filename.
The end-of-central-directory record occupies the final 22 bytes.

| Offset | Bytes | Value |
|---:|---:|---|
| 0 | 4 | `0x06054b50` |
| 4 | 2 | Disk 0 |
| 6 | 2 | Central directory starts on disk 0 |
| 8 | 2 | Number of members on this disk |
| 10 | 2 | Total number of members |
| 12 | 4 | Central directory size in bytes |
| 16 | 4 | Central directory offset from archive start |
| 20 | 2 | Zero comment length |

## Typst source

The source sets the document title, author, base language, A5 paper, binding margins, body type and paragraph spacing.
Page numbering begins with the first chapter. Each subsequent chapter starts a new page.
Title, author, headings and paragraphs enter as quoted Typst string arguments. Markup in author text remains literal.
Russian locales use Russian navigation labels and chapter headings. Other locales currently use English labels.
