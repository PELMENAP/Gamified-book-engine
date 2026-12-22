# Encrypted reader metadata v3

The deck pack carries UTF-8 JSON. Its chunk ID binds it to a chapter and its signed content version.
The metadata carries the book ID, title, default locale, part and chapter IDs, deck, laws, block order and optional [locks](locks.md).

Version 2 adds `metaFormat: 2` and `chapterOrder`, a list of unique chapter IDs in manifest pair order.
The first deck also carries `chapterBlocks`, an array of arrays of permanent block IDs parallel to that list.
The reader locates a saved position without opening each chapter. The index contains no passage text.

The reader migrates an absent version or version 1 into a one-chapter index using `chapterId` and `blockOrder`.
It rejects future versions, repeated IDs and a first chapter whose block order differs from the index.

## Card hints

Version 3 adds `cardHints`, one item per card in deck order. The deck keeps the source path in `preview`. The reader uses only the validated text from the hint and never fetches this path.
Items identify their card by `cardId`. The decoder rejects unknown, repeated and out-of-order cards. At most 32 cards are allowed.

The optional `preview` is a nonempty string of up to 4096 UTF-16 code units. Literal braces are forbidden.
The compiler reads neutral examples from regular, unlinked `previews/*.bmd` files, extracts paragraph text and joins paragraphs with blank lines.
Source trees without a previews directory still produce costs. If the directory exists each card must supply a valid example.

For each text-affecting card the `cost` object records nonnegative integer counts `addedWords` and `removedWords`, their signed difference `netWords` and a boolean `covered`.
The linter compares each block against the default reading with just this card active. Coverage is true when either count is positive.
Other cards omit the cost. The report covers only the regular content of this chapter and excludes protected passages.

`decodeReaderCardHints` maps versions 1 and 2, including an absent version, to empty preview and cost maps. Navigation and other version 2 fields remain available in version 3.
Both full editions and [bundled preview](pack.md#bundled-preview) editions keep hints in the encrypted deck alone.

## Interrogations

The optional `interrogations` array follows block order. Legacy and absent data give no questions.
Each item has an `id`, interlocutor `with`, permanent `blockId`, `question` and `answers`.
Each answer has an `id`, `text`, `witness` flag, string-valued `facts`, optional `reaction` and optional `law` with `id` and `value`.
Only the encrypted deck contains this material. Chapter IR keeps a single empty interrogation block.

```text
::interrogation{id=direction with=guide}
Q Что привело вас сюда?
A chance Случай. => law.path=chance
A plan У меня была цель. => law.path=plan
R plan Он задумчиво кивнул.
W quiet Промолчу. => law.path=chance, fact.quiet=true ^a123
::end
```

Place a question directly in its scene. Run `book ids` for the permanent ID of the paragraph.
Plain-text lines start with Q for the question, A for a choice, R for a preceding choice's reaction and W for one extra choice.
The witness presentation class enables R and W. The two or more ordinary choices cover every value of the assigned law without a card.
An interrogation can assign facts alone. A law or fact has one assigning interrogation in the book.
Limits are four interrogations, two laws, 32 choices per question, 16 facts per answer and 4096 characters per line of dialogue.

The full encrypted build compares whitespace-normalized resolved text for each law value with no cards, default locale and other laws unset.
The next chapter and the final chapter must each give distinct readings.
On scene exit the chosen answer ID goes to `facts["interrogation.<id>"]`, together with the selected assignments in `facts` and `laws`.
Reading uses the existing frozen snapshot until reopening. Unselected questions leave the law unset.

## Portrait

The optional `portrait` field belongs only to the last deck. Without it, including in legacy decks, there is no portrait.
Use dedicated `portrait/*.bmd` files in filename order or place portrait blocks at the scene or file level. The encrypted build removes their content from normal reading.

```text
::portrait{id=returns requires="stat.notes.revisits >= 3" reject="Возможно, я неверно понял эти возвращения."}
К скольким заметкам вы вернулись? К {stat.notes.revisits}. ^bc31
::end

::portrait{id=quiet neutral=true}
Здесь заканчиваются мои записи. ^bc32
::end
```

One neutral passage is required. Each claim supplies an ID, one theme, one statistic, an operator, a nonnegative integer threshold, text and a rejection response.
Operators are `==`, `>=`, `<=`, `>` and `<`. Only the statistic in the condition may appear in the text or response.
Mark reproaches with `reproach=true`. The compiler rejects marked reproaches and known reproach phrases in both fields for a sensitive theme.

The theme index groups permanent IDs by theme and chapter, including layer blocks. It contains no passages.
The reader counts distinct seen blocks for `seen` and counts blocks with a return, highlight, copy or opened-note flag for `revisits`, `highlights`, `copies` and `notes`.
The live final chapter log takes precedence over its saved record. A claim needs at least 20 seen blocks in that theme, even when comparing a statistic with zero.
With logging off or no eligible claims the reader shows the neutral passage. The response button reveals only the associated authored reply.

## Glossary

The optional `glossary` array introduced in version 2 contains only terms referenced by regular chapter runs or conditional layers.
The compiler omits unused words and words referenced solely by protected passages. A missing or empty array disables definitions.
Version 1 has no dictionary. The reader keeps the literal text stored in each run when no dictionary is available.

Each item stores a unique `index` from 0 to 65535 matching the compiled run's `word`, a short `meaning`, a nullable `origin` and 1 to 256 `forms`.
Each form stores its inflected `word`, its `gloss` and the selected chapter-specific `display`, in the compiler's sorted form order.
The reader maps the form to a single display stage at the corresponding `wordForm` index.
Readers can open the meaning from the word in the passage. The decoder card also shows an available origin.
Hidden inscriptions are ordinary conditional card runs.
