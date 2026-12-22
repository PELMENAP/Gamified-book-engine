# Book store on test money
Root: `apps/store`. Package: `@gbe/store`. Tests: `apps/store/test/`, `tools/check-store.ts`. Output: `dist/store`. Format: [store.md](../formats/store.md).

## Entry points

| File | Defines |
|---|---|
| `apps/store/src/main.tsx` | Loads the catalog, then opens the reader for `?read=<slug>` or the store |
| `apps/store/src/desk.ts` | `createDesk`: account, access to books, purchase, return, reset, reading facts |
| `apps/store/src/store-app.tsx` | `StoreApp`: header, notices, confirmation dialog, routes |
| `apps/store/src/views.tsx` | `Showcase`, `BookPage`, `Shelf`, `Profile` |
| `apps/store/src/cover.tsx` | `Cover`: a cloth cover drawn from catalog data |
| `apps/store/src/route.ts`, `apps/store/src/link.tsx` | `parseRoute`, `routeHref`, `Link`, `navigate` |
| `apps/store/src/format.ts` | Russian amounts, dates and plurals |
| `apps/store/src/store.css` | Store styles on the tokens of the [visual style](../DESIGN.md) |
| `packages/core/src/store.ts` | Pure account rules |
| `tools/store-build.ts`, `tools/lib/store-site.ts` | Development server and static build |

## Data flow

1. The build encrypts every book of `book/store.yaml` separately and puts it under `b/<slug>/`. `createTestAccess` adds one test code per book.
2. A purchase checks the account, unlocks the edition key with the code, then writes the shelf and the ledger in one transaction.
   A failure before the last step takes no money, and access without a purchase is removed again.
3. `?read=<slug>` requires the book on the shelf, marks it as opened and mounts `mountReaderApp` from `@gbe/pwa/reader`. An unpaid book leads to its page.
4. A book can be returned until it is opened. The return removes the edition key and the cached packs.
5. A series sells the missing books with its discount. The shelf shows empty places for them.
6. The profile reads saves for facts such as opened chapters. It draws the ex libris from the name and `plate`.

## Invariants

- No real payments, no server, no analytics. The account stays in the browser and can be edited there by its owner.
- Test codes are public files of the test build and protect nothing. A real store needs codes issued after payment.
- The sales export of `book codes` never enters the store build.
- The hash part of the address belongs to trace and scene links, so routes use the query.
- Leaving the reader loads the page again, which drops chapter keys and reader classes.
- No scores, streaks or ratings. Reset empties the shelf and keeps saves.
