# Reader highlights and authored memory

The web reader adds memory controls to each chapter. Selecting text within a single paragraph offers a save action. The paragraph mode inside the highlights menu adds keyboard-accessible controls for marking whole paragraphs. The same menu jumps to a paragraph or removes an individual mark.

The existing [save format](formats/save.md) stores the permanent block ID and two UTF-16 offsets. The end offset is exclusive. Neither copies of the selected text nor DOM fragments enter the save. Decorative labels, earlier versions and controls do not contribute to offsets. Locked fragments and recaps are outside the highlightable chapter. Out-of-bounds intervals stay unpainted when the available wording changes. A highlight can be removed from its chapter even if its offsets no longer fit.

The next chapter snapshot supplies `marked` to expressions. Write a complete alternative for readers without a highlight. The following lines use example IDs in place of IDs assigned by the compiler.

```text
{if marked.a7f3: Вариант с пометкой.}{if not marked.a7f3: Вариант без пометки.} ^b4c7
```

## Recap

Use an ordinary scene with a `::recap` container for author-written reminders. Each paragraph needs its own permanent ID. Keep mandatory plot information in the main chapter because readers may skip the entire recap.

```text
::recap
{if seen.a7f3: Пересказ для знакомого фрагмента.}{if not seen.a7f3: Самостоятельный пересказ.} ^v8t1

{if marked.a7f3: Напоминание с учётом пометки.}{if not marked.a7f3: Напоминание без пометки.} ^d2e7
::end
```

The PWA presents the chapter's resolved recap before reading at a part boundary or after at least 72 hours since the previous opening. Author recaps in every chapter where a returning reader should see one. The skip and continue actions lead back to the saved paragraph. The recap stays closed when the reader returns from the settings. Keep recap blocks separate from `::core`, layer replacements and locks.

## Text card presentation

Set `presentationClass` on a text card in the deck. Card IDs remain author-defined. Put each addition in its own paragraph guarded by the matching positive card condition. A layer with a single `when=card.<id>` condition can supply several such paragraphs. The resolver still determines inclusion and handles compound expressions. Mixed inline conditions have no dedicated paragraph styling.

| Class | Authored material | Web treatment |
|---|---|---|
| `card-facts` | Notes or references to earlier chapters | Inset margin note |
| `card-documents` | Letters and records | Separate document panel |
| `card-edits` | A narrator's discarded wording | Struck-through paragraph |
| `card-distill` | A summary at the end of the chapter | Emphasised summary and omission of optional non-core paragraphs |

## End-of-chapter summary

Give the summary card the class `card-distill`. Put its closing summary in a separate `::recap` paragraph with a direct positive card condition on all of its text. For example, a card with the ID `brevity` can use these passages.

```text
::optional
Подробное описание. ^v1p9
::end

::recap
{+brevity: К вечеру письма уже не было в ящике.} ^v1p8
::end
```

The reader reserves these paragraphs for **Сводка главы**, even when a part starts or a reader returns after a long pause. Ordinary reminders can appear at the beginning of the same chapter. The summary starts collapsed and can be skipped entirely. Opening it renders the authored paragraphs in source order using the frozen chapter snapshot.

An ordinary card-conditioned paragraph outside `::recap` stays in the chapter at its authored position. When there is no dedicated summary or inline summary, the card can use ordinary recap paragraphs at the end if the opening recap did not appear. Use separate card-conditioned recap paragraphs whenever the opening reminder concerns an earlier chapter. Keep summaries outside `::optional` and all required plot facts available without the card.
