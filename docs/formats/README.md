# Data formats

Every format has a version constant in `packages/format/src` or `packages/crypto/src`. A change bumps it and adds a migration.

| Format | Version constant | Types | Table |
|---|---|---|---|
| Pack file | `PACK_VERSION` | `PackHeader` | [pack.md](pack.md) |
| Keyring file | `KEYRING_VERSION` | `KeyringEntry` | [keyring.md](keyring.md) |
| Web activation | `ACTIVATION_VERSION` | `KeyringEntry` | [activation.md](activation.md) |
| Knowledge locks | `KNOWLEDGE_LOCK_FORMAT` | `KnowledgeLock`, `LockContext` | [locks.md](locks.md) |
| Expression program | `EXPR_FORMAT` | `OP_*` | [expr.md](expr.md) |
| Compiled chapter | `IR_FORMAT` | `CompiledChapter` | [ir.md](ir.md) |
| Encrypted reader metadata | `READER_META_FORMAT` | `PwaMeta`, `ReaderCardHint`, `ReaderCardCost` | [reader-meta.md](reader-meta.md) |
| Reading log | `LOG_FORMAT` | `ChapterLog` | [log.md](log.md) |
| Save file | `SAVE_SCHEMA_VERSION` | `SaveFile` | [save.md](save.md) |
| Manifest | `MANIFEST_FORMAT` | `Manifest`, `SignedManifest` | [manifest.md](manifest.md) |
| Store source and account | `STORE_CATALOG_FORMAT`, `STORE_ACCOUNT_VERSION` | `StoreSource`, `StoreCatalog`, `StoreAccount` | [store.md](store.md) |
| Trace and scene codes | `TRACE_FORMAT` | `TraceCode`, `SceneCode` | [trace.md](trace.md) |
| Book source YAML | `SOURCE_FORMAT` | `BookMeta`, `DeckSource`, `LawSource` | `packages/format/src/book.ts` |
| Translation YAML | `SOURCE_FORMAT` | Chapter files and `ChapterTranslations` | [translations.md](translations.md) |
| Tombstones YAML | `SOURCE_FORMAT` | `TombstonesFile` | [tombstones.md](tombstones.md) |

The source grammar is described in `docs/SPEC.md` section 5.

See the [authoring guide](../authoring.md) and [static editions](../editions.md) for export commands. [EPUB packaging](epub.md) documents the archive layout.
