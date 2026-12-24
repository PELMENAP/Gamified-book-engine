# Gamified Book Engine

An engine for a book sold as an app and as a print edition, both from one source. The core experience stays reading:
cards change how the story is understood, world laws change causes, and the book quietly remembers how it was read —
on the reader's device only.

- **One source:** plain-text `.bmd` scenes and YAML in `book/` build into a PWA, iOS and Android apps (Capacitor), EPUB and Typst print source.
- **The author writes every word:** cards, laws, mutations, time of day and second playthroughs are conditional operations on blocks; the resolver is pure.
- **No required server:** static hosting, offline after activation, encrypted chapter packs, knowledge locks keyed by the answer.
- **Engine without a book:** names, cards and rules come from data.

Requirements: [docs/SPEC.md](docs/SPEC.md). Principles: [PHILOSOPHY.md](PHILOSOPHY.md).

## Status

The two-part draft runs in the author studio, the encrypted web reader and the test store.
The compiler also produces EPUB and Typst editions. Native builds, device measurements and
store testing are tracked in [the roadmap](docs/ROADMAP.md).

## Getting started

Node ≥ 22.18 and pnpm 10.

```bash
pnpm install
```

```bash
pnpm check
```

| Command | Opens |
|---|---|
| `pnpm shop` | Store with a local test balance and the shared reader |
| `pnpm studio:demo` | Author preview, variant comparison and lint results |
| `pnpm pwa:demo` | Standalone demo reader. The terminal prints the location of the test code |
| `pnpm probe` | Device measurement page |

`pnpm probe` serves the stage 0 probe on the local network; open it on the phone, tap «Запустить», copy the report.

## Android demo

Set `JAVA_HOME` to JDK 21 and `ANDROID_HOME` to the Android SDK with platform 36 installed.
Run `pnpm mobile:demo:android` for the two-part demo. The command prints the local debug APK path.
It uses test keys and the fixture application ID. Keep the APK for local testing.
Install it on a fresh offline Android 16 emulator and run [`pnpm check:android <serial>`](docs/map/mobile.md#android-emulator-scenario) to test the full reader.
The separate [device probe](docs/map/probe.md) uses its own application ID.

## Repository

| Path | Content |
|---|---|
| `packages/` | Engine packages: format, crypto, core, compiler, reader-dom, audio, platform, shell |
| `apps/` | Device probe, web reader, store, mobile shell and author studio |
| `book/` | Book data; `book/notes/` is excluded from every build |
| `tools/` | Repository checks, run by Node directly |
| `docs/` | Specification, guides, maps, formats, decision log |

## Documentation

| Document | Content |
|---|---|
| [PHILOSOPHY.md](PHILOSOPHY.md) | What the book is and what it must not become |
| [AGENTS.md](AGENTS.md) | Rules for AI contributors, routing table, search rules; `CLAUDE.md` imports it |
| [docs/SPEC.md](docs/SPEC.md) | Full requirements and stages |
| [docs/map/README.md](docs/map/README.md) | Architecture maps, one per subsystem; generated index |
| [docs/OPTIMIZATION.md](docs/OPTIMIZATION.md) | Budgets, the per-frame rule, DOM and layout |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, cryptography, reader data, secrets |
| [docs/DESIGN.md](docs/DESIGN.md) | Visual style: direction, colour, type, motion |
| [docs/formats/README.md](docs/formats/README.md) | Byte and opcode tables of every data format |
| [docs/decisions.md](docs/decisions.md) | Decision log |
| [docs/PROMPT_TEMPLATE.md](docs/PROMPT_TEMPLATE.md) | Template of a task prompt |

The architecture is described only in `docs/map`. This file does not repeat it.

## Checks

`pnpm check` runs, in order: the documentation check, the boundary linter, the code guard, the TypeScript build and the tests.
Each step is described in [docs/map/tools.md](docs/map/tools.md).

## License

[LICENSE](LICENSE)
