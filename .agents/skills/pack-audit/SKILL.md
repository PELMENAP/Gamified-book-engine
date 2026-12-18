---
name: pack-audit
description: Audit encrypted packs, plaintext leak scan, security review of build output, keys, manifest, activation
disable-model-invocation: true
---
# Pack audit

Checks that a build ships no plaintext and that pack code follows `docs/SECURITY.md`.

1. Read `docs/SECURITY.md` sections 1, 3, 5 and 7, and `docs/map/crypto.md`.
2. Build the target of the current stage; for stage 0 that is `pnpm --filter @gbe/probe build`.
3. Run `node tools/leakcheck.ts dist --require`. It scans `dist/`, `.gz` included, for fragments of `book/notes/` and of the book sources. Any hit is a failure: report the file, never print the matching text.
4. List `dist/` file names: they must be opaque, with no chapter titles or ids that spoil the plot.
5. Review the diff of `packages/crypto/` and `packages/platform/`:
   - no literal offsets outside `packages/crypto/src/pack-layout.ts`;
   - the header is passed to AES-GCM as additional data;
   - no key, `MASTER` or signing key in source, logs or tests except files marked as test keys;
   - untrusted input is validated at the boundary and rejected, never repaired.
6. Confirm each changed input has a negative test: garbage, truncation, tampering, oversize.
7. Run `pnpm check`.
8. Report in Russian: threats touched, how each was tested, what was not tested.

Creating production keys, publishing and store submission are irreversible: stop and ask the author.
