# Writing a book

Start with the practice book, add one chapter and open it in the local studio. The second half of this guide covers optional features. Every path through the book should tell a complete story, even with no cards, no sound and no reading log.

## 1. Make a private working copy

Install Node.js 22.18 or later and pnpm 10. Run commands from the repository root in PowerShell. Use a new folder for the copy. If `../gbe-draft` already exists, choose another name and substitute it throughout this guide.

```powershell
pnpm install
Copy-Item -LiteralPath 'packages/compiler/test/fixtures' -Destination '../gbe-draft' -Recurse
$env:GBE_BOOK_DIR = (Resolve-Path -LiteralPath '../gbe-draft').Path
pnpm studio
```

Open the local address the terminal prints. Choose `ch01` under **Глава**. Turn the card **Подробности** on and off. Look at the sentence about the notebook. Try **Ночь** and change **Стадия decay**. Leave this terminal running and use a second terminal at the repository root for the other commands. Stop the studio with Ctrl+C.

The studio reads the folder selected by `GBE_BOOK_DIR`. Set it again in each new studio terminal. Without that setting the studio opens the practice book in the repository. The command-line compiler takes its own directory argument. In the examples below, paths to source files are relative to your copy.

Open `book.yaml` in a UTF-8 text editor. Give the book its own stable `id`, title and author before creating any encrypted editions. Keep `parts: ["01"]` for now. Quote numbers with leading zeroes. Use spaces for YAML indentation. Keep your own backup of this folder.

To see the two-part demo from `book/demo`, run `pnpm studio:demo` for the studio or `pnpm pwa:demo` for the reader. The reader prints the path of a file with a test activation code. Restart it after an edit.

To see the books in a store, run `pnpm shop`. It sells the demo and two practice books for test money and needs no activation code. Texts, prices, covers and series are in `book/store.yaml`; the fields are described in [the store format](formats/store.md).

## 2. Add a chapter

In the folder `parts/01` open `part.yaml` and change the chapter list to `chapters: [ch01, ch02]`. The lists in `book.yaml` and `part.yaml` determine reading order. Make a new folder `parts/01/ch02` and save this text as `s01.bmd` inside it.

```text
::scene{id=ch02.s01 mood=calm pace=para decay=visits:2}

::core
Вера нашла ключ и открыла дверь.
::end

За дверью был двор.{+detail: На скамье блестели капли.}{if time.night: Над калиткой горел фонарь.}

::optional
У крыльца лежала {alt detail: аккуратно свёрнутая газета | газета}.
::end

{decay: На газете стояла среда. | Кажется, это была среда. | Дата стёрлась.}
```

A blank line separates paragraphs. A scene starts with `::scene` and ends at the next scene or the end of the file. Close each inner container with `::end`. Put indispensable events in `::core`. The reader must be able to skip `::optional` without losing the plot. A speaker line starts with a character ID such as `@reader — Я здесь.`. Character profiles go in `characters/<id>.yaml`.

To give a scene a single pulse on entry, add `pulse=true` to its existing header.

```text
::scene{id=ch02.s01 mood=calm pace=para decay=visits:2 pulse=true}
```

In the reader the pulse depends on the active presentation settings. Keep the event that prompted it in the prose so readers can follow the scene with effects off. Omit the parameter or use `pulse=false` to skip the pulse. Use the parameter once at most. The compiler rejects other values such as `pulse=1`. In the studio, look for the pulse cue at the first paragraph of the scene.

Assign permanent paragraph IDs and inspect two readings.

```powershell
pnpm book ids ../gbe-draft
pnpm book lint --book=../gbe-draft --chapter=ch02
pnpm book build --target=text --book=../gbe-draft --chapter=ch02
pnpm book build --target=text --book=../gbe-draft --chapter=ch02 --cards=detail --night --decay=1
```

The first reading should still explain how Vera entered the yard. The second adds the raindrops and lamp and changes the date. In the studio select `ch02`, then vary one control at a time. Saving a scene or YAML file triggers a rebuild. If the new chapter is missing, reopen the studio page and check the folder and chapter list.

The studio previews resolved text, layers, cards, laws, time, run number, glossary stages and mutation stages. Read the lint panel for locations, card costs and coverage. Interactive controls, saving, activation and offline use belong to the reader. A text preview can expose private source material. Keep it local.

### Inspect a variant

1. In the center panel choose **Запомнить для сравнения**. Open **Механики главы** and choose a category under **Механика**. **Сцены** lists the scene identifiers and pace. **Слои** lists the original target and any paragraphs supplied by a layer. **Условия** lists the inputs a passage uses, including cards, time, language and memory.
2. Select **К тексту** beside a scene to jump to its first visible paragraph. On a block row the same button focuses that exact block. **Скрыто** means the anchor has no visible destination in this preview. **Только скрытые** narrows the list to those places. A visible paragraph can still contain an inactive phrase.
3. Change one control. For a memory condition, find the matching identifier in **Память читателя** and toggle **Прочитано**, **Выделено** or **Скопировано**, or select a value under **Факт**. These settings simulate a reading history locally. **Сбросить условия** clears those overrides without editing the chapter or a reader save.
4. Compare **Было** and **Стало** by paragraph ID. The comparison tracks text changes, additions and removals. Inspect purely visual differences in the preview itself. **Запомнить текущий вариант** replaces the baseline. **Закрыть сравнение** discards it. Changing chapters also resets the baseline.

The list describes the compiled chapter. Conditions name their inputs, including inputs under negation. Read the source expression for the exact logic. Theme and glossary numbers are zero-based positions in the compiled tables. A cue marks its source paragraph. A lock, interrogation or portrait appears only if the chapter carries that marker. Use the reader to exercise the interaction. The list cannot determine whether a passage conveys the intended motif or whether two scenes tell a coherent story.

## 3. Edit without breaking saved positions

`pnpm book ids` writes four-character IDs such as `^a7f3` at paragraph ends. Keep the assigned ID through edits and moves. For new text let the tool assign a fresh one. For a permanent deletion add the retired ID to [tombstones.yaml](formats/tombstones.md). Never reuse an ID. The IDs in the examples below stand for IDs in your own book.

The ID command scans single-dot scene files such as `s01.bmd`. For a new layer paragraph, draft it in a scene, assign an ID and **move** the complete paragraph to the layer, keeping its ID. Never leave a second copy of that ID. A separate ID check reads the scene files without writing them.

```powershell
pnpm book ids ../gbe-draft --check
```

### Small changes inside a sentence

| Markup | Effect |
|---|---|
| `{+detail: Над крышей кружили птицы.}` | Adds a sentence for one card |
| `{-brief: Вода стекала с листьев.}` | Hides a sentence for one card |
| `{alt detail: серый камень \| камень}` | Chooses the first phrase with the card, the second without it |
| `{if law.axis == alpha: Сработал таймер.}` | Adds an explanation for a law value |
| `{if run.n == 2: Двор показался знакомым.}` | Adds a detail on the second reading |
| `{tempo word: Ещё один шаг.}` | Marks a short passage for word pacing |

In a simple span the space after the colon belongs to the text. Place it deliberately. For `alt` and `decay` put the space that joins the preceding word outside the braces. Inspect punctuation with each optional phrase removed.

Each stage of a mutation is your wording. With `decay=visits:2` a block seen on two openings can advance when the chapter next opens. With `decay=chapter:ch03` a return after reading chapter 3 can advance a previously seen block. Time and progress are captured on opening. Use time for atmosphere only.

### Larger changes in a layer

Save this as `s01.notes.bmd` in the folder `parts/01/ch02`. Here `^a7f3` represents the existing yard paragraph. Replace it with that paragraph's actual ID. The second ID belongs to the new paragraph.

```text
::layer{when=card.notes}

::after ^a7f3
На полях газеты кто-то написал номер дома. ^k21a
```

Use `::before`, `::after`, `::replace` or `::remove` followed by a target ID. A removal has no replacement text. Never remove a core block. Only another core block can replace it. A time layer cannot target core. Avoid competing replacements or removals of the same block in a layer. Conditions can combine `not`, `and`, `or` and `==`. Start with a single condition, then inspect each combination in the studio.

## 4. Cards, words and memory

In `deck.yaml`, copy a similar card record, give it a unique ID and set its localized title, explanation, preview path and availability. Keep exclusions mutual. For a new part add its quoted ID to `availableByPart` and keep limits nondecreasing. Readers select up to four cards. Provide a short, spoiler-free sample in the named preview file.

The card ID controls inline expressions and layer conditions. The optional `presentationClass` controls how a reader feature appears. For example, assign `card-facts` to a notes card and put its note in a separate paragraph. See [memory controls](memory.md) for documents, edits, summaries and highlights. The rule classes `card-recall`, `card-decoder` and `card-witness` enable the previous wording, word origins and additional dialogue respectively.

Add `veter.yaml` in the folder `glossary` to define a word.

```yaml
word: хиус
meaning: холодный пронизывающий ветер
origin: сибирский говор
forms:
  nom: { word: хиус, gloss: ледяной ветер }
  gen: { word: хиуса, gloss: ледяного ветра }
stages:
  - { from: ch01, show: "{gloss} ({word})" }
  - { from: ch02, show: "{word}" }
```

Write `Поднялся {w хиус}.` or `Она укрылась от {w хиус.gen}.`. Define each grammatical form you use. Any reader can open the short meaning. Use ordinary card conditions for inscriptions that only a decoder reveals.

A recap may appear at the beginning of a part or after a break of at least three days. Keep it skippable. Use the actual ID of an earlier block for a highlight or prior encounter.

```text
::recap
{if marked.a7f3: Вы отметили страницу с номером дома.}{if not marked.a7f3: На странице был номер дома.}
::end
```

The same pattern works with `seen.a7f3`. Give the reader an alternative if the reading log is off.

## 5. Optional interactive passages

These examples are independent additions. Run the ID command again after adding them. Each lock, interrogation or portrait needs its own nonempty `::print` alternative for static editions. Place it inside the interactive block for compatibility with standalone portrait files.

### A knowledge lock

Place a lock directly in a scene or under `::optional`. Use a book-wide unique ID, a hint ID and quoted answer variants separated by a vertical bar.

```text
::lock{id=tree answers="клён|кленовое дерево" hint=tree-hint}
В конверте лежало крылатое семечко.
::print
Она нашла семечко в конверте.
::end
::end
```

The hint ID identifies a resource. Write the clue into the ordinary story so the reader has enough context. Keep required plot information outside the lock. Avoid nesting locks or editing a locked paragraph from a layer. See [lock format and calibration](formats/locks.md).

### A choice that changes the explanation

For the practice book, place this question in chapter 1. Its existing `laws.yaml` declares the two values of `axis`. Keep the dialogue lines together without blank lines.

```text
::interrogation{id=arrival with=reader}
Q Почему открылась калитка?
A wind Подул ветер. => law.axis=alpha
A hand Кто-то потянул за ручку. => law.axis=beta
R hand Вера посмотрела на ручку.
W quiet Я не видел. => law.axis=alpha, fact.quiet=true
::print
Калитка открылась.
::end
::end
```

The ordinary answers cover all values. The witness card can show a reaction and one extra option. An answer can change until scene exit. In the following chapter and again in the final chapter, make each law value produce a visibly different passage with no cards selected. Keep the same underlying event. A reader who skips the question must still understand the scene.

```text
Калитка качнулась.{if law.axis == alpha: Её толкнул ветер.}{if law.axis == beta: За ней мелькнула рука.}
```

A book supports at most four interrogations and two laws. [Reader metadata](formats/reader-meta.md#interrogations) describes answer and fact limits.

### A portrait grounded in reading history

Declare a theme such as `letters` in `themes.yaml`, then add `themes=letters` to relevant scene headers. In `letters.bmd` in the folder `portrait` supply one neutral passage for the entire portrait and a response for each claim.

```text
::portrait{id=quiet neutral=true}
На этом записи заканчиваются.
::print
На этом записи заканчиваются.
::end
::end

::portrait{id=returns requires="stat.letters.revisits >= 3" reject="Возможно, я неверно понял эти возвращения."}
Вы вернулись к письмам несколько раз.
::print
Письма остались на столе.
::end
::end
```

A claim needs at least 20 distinct seen blocks in that theme. With the log off, or without enough evidence, the reader gets the neutral text. Mark reproaches with `reproach=true` and keep them away from sensitive themes. See [portrait conditions](formats/reader-meta.md#portrait).

## 6. Translate and make editions

For a translation add the target language to `locales` in `book.yaml`. Keep the original language as `defaultLocale`. Generate the private template after all declared chapters compile.

```powershell
pnpm book translations --book=../gbe-draft --locale=en --chapter=ch02
```

In `ch02.yaml` in the folder `locales/en` translate the strings in each entry and uncomment its four lines. Preserve their order, whitespace and source hash. A missing or stale translation falls back to the original. Follow the [translation workflow](formats/translations.md) when the source changes.

For print create `print.yaml` in the folder `editions`. For EPUB copy the same profile to `epub.yaml` in that folder and change the first line to `edition: epub`.

```yaml
edition: print
cards: [detail]
laws: { axis: alpha }
decay: 0
time: { night: false }
glossaryStage: final
replaceInteractive: print
```

```powershell
pnpm book lint --target=print --book=../gbe-draft
pnpm book build --target=print --book=../gbe-draft
pnpm book lint --target=epub --book=../gbe-draft
pnpm book build --target=epub --book=../gbe-draft
```

The print source is `editions-out/print/book.typ`. The e-book is `editions-out/epub/book.epub`. Both contain readable text for the selected path. Keep them separate from encrypted channels. Follow [static editions](editions.md) for the EPUB release timestamp, validation and PDF proof.

For an English edition, add `en` to `book.yaml` and provide an English value for each localized field, including the book title. Complete the [chapter translations](formats/translations.md). Then build the two files with the same language tag.

```powershell
pnpm book build --target=print --book=../gbe-draft --locale=en
pnpm book build --target=epub --book=../gbe-draft --locale=en
```

The files appear under `editions-out/locale-en/` in their respective `print` and `epub` subdirectories. A warning about untranslated blocks means some paragraphs still use the original wording. Find the `Print and EPUB replacements` section at the end of each new template with print-only alternatives. Translate these paragraphs just like ordinary entries. The [static edition guide](editions.md#select-another-language) explains how the compiler selects them.

Templates already on disk stay intact. If a replacement was added later, run the template command in a separate private copy of the updated source tree with the target chapter's translation file omitted. Transfer just the new entries into the existing `blocks` mapping. Use `pnpm book lint --target=print --book=../gbe-draft --locale=en` to locate missing and stale entries.

For an encrypted development build use a separate test book and test keys. The following example assumes a book without locks.

```powershell
pnpm book build --target=encrypt --channel=web --book=../gbe-draft --test-keys
```

For a book with locks append `--lock-iterations=N`, replacing `N` with the iteration count measured on the target Android device. The result is a channel of encrypted files in `dist/web`. It needs a reader built with the corresponding signing key pinned. Keep the private keys and source files outside public output. Losing `MASTER` makes compatible updates impossible. Increase `contentVersion` for a new reader-facing edition and preserve permanent IDs across releases.
