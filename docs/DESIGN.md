# Visual style

The rules for every screen of the reader and the store. Code: `apps/pwa/src/styles.css` holds the tokens and shared parts, feature stylesheets hold the rest, `apps/store/src/store.css` holds the store.
The method follows [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (@heydamir), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The direction, tokens and code are our own.

## Direction

| Line | Answer |
|---|---|
| Product | A bookshop and a reader for books that remember how they were read |
| Character | Quiet, tactile, attentive |
| World | Bookbinding: cloth boards, stamped ornament, endpapers, ex libris, a ribbon marker |
| Moments | A cover opens around its spine. Cards are dealt and taken into the hand |
| Signature | One red ribbon marks what belongs to the reader |

## Colour

- Red `--gbe-accent` marks the reader's own things: the place in the chapter, cards in the hand, owned books, highlights, the ex libris. It also marks keyboard focus and a pressed primary button.
- Primary buttons use the text colour. Secondary buttons use `--gbe-raised`. Quiet buttons have no background.
- One grey-green ramp carries every surface. Light, dark and sepia themes define the same tokens. High contrast replaces borders and muted text with the text colour.
- Cloth colours belong to covers only. No gradients or glows.

## Type

- Literata sets book text and titles. Golos Text sets the interface. Both are self-hosted in `apps/pwa/src/fonts/` under OFL 1.1.
- Weights are 400 and 500. No italics, no capitals for decoration. Amounts and page numbers use tabular figures.
- The simple font setting sets book text in Golos Text.

## Shapes drawn in code

- `Ornament` in `packages/shell/src/ornament.tsx` draws a symmetric stamp from an id. The same id always gives the same stamp, so a new card or book needs no picture.
- `Cover` in `apps/store/src/cover.tsx` combines a cloth, a binding and a stamp. The catalog chooses them.

## Motion

| Token | Value | Use |
|---|---|---|
| `--gbe-quick` | 140 ms | Press and hover |
| `--gbe-calm` | 260 ms | A card taken, a paragraph shown |
| `--gbe-slow` | 420 ms | A screen or a dealt card arriving |
| `--gbe-ease` | `cubic-bezier(0.22, 1, 0.36, 1)` | Everything |

- Motion answers an action of the reader. Nothing loops and nothing moves text on a timer.
- Only transforms, opacity and colours change. A dealt hand is staggered by 50 ms for the first six cards.
- With reduced motion every change is immediate.

## Words

Buttons name the action and its price. Notices say what happened and what to do. No exclamation marks, invented reviews or ratings.
