# Store

Constants and types: `packages/format/src/store.ts`. The store works with test money only.

## Store source

`book/store.yaml`, version `STORE_CATALOG_FORMAT = 1`, validated by `validateStore` in `packages/compiler/src/store-catalog.ts`. Unknown fields are errors.

| Field | Constraints |
|---|---|
| `format` | `SOURCE_FORMAT` |
| `name`, `currency` | Non-empty strings |
| `opening`, `topUp`, `limit` | Integers: the first balance, one top-up, the highest balance |
| `books[]` | At least one book |
| `books[].slug` | `STORE_SLUG_PATTERN`, unique; part of the address |
| `books[].source` | `demo` or a book directory from the repository root |
| `books[].title` | Must equal the Russian title in `book.yaml` |
| `books[].subtitle`, `books[].annotation` | Storefront text without spoilers |
| `books[].price` | Integer, at least 0 |
| `books[].cloth`, `books[].binding` | `STORE_CLOTHS`, `STORE_BINDINGS` |
| `series[]` | `id`, `title`, `note`, `discount` in percent from 0 to 90, `books` as known slugs |

The build writes the catalog as JSON. It drops `source` and adds `bookId`, `author`, `publicKey` and the number of parts, chapters and cards.

## Reader account

`StoreAccount`, version `STORE_ACCOUNT_VERSION = 1`, IndexedDB database `gbe-store`, store `account`, key `reader`. Validated by `readStoreAccount`.

| Field | Constraints |
|---|---|
| `name` | At most `MAX_READER_NAME` characters after `cleanReaderName` |
| `plate` | Integer, selects the ex libris drawing |
| `shelf[]` | `bookId` (unique), `paid`, `boughtAt`, `openedAt` or `null` |
| `ledger[]` | 1 to `MAX_STORE_LEDGER` entries: `kind`, `bookId` or `null`, signed `amount`, `at` |

- The balance is the sum of the ledger and is stored nowhere else. A record whose running balance goes below zero is rejected.
- A damaged or newer record is never overwritten silently. The reader sees the problem and may start again.
- The account is separate from [saves](save.md). Resetting it keeps every reading place.
