---
name: golden-update
description: Regenerate golden files, update compiler goldens, golden test mismatch, snapshot refresh
disable-model-invocation: true
---
# Golden update

A golden file records the expected output of a deterministic step. Update it only when the behaviour it checks changed on purpose.

1. Find the mechanism: `grep -rn "GOLDEN_UPDATE" packages tools`. When nothing matches, stop and report that the repository has no regeneration switch yet. Do not invent one and do not hand-edit goldens.
2. Run `pnpm test` first and read the failing diff. Decide whether the new output is the intended behaviour. When it is a bug, fix the code and stop here.
3. Regenerate only the compiler goldens: `GOLDEN_UPDATE=1 pnpm test`, limited to the failing test files when possible.
4. Review `git diff` of the golden directories line by line. Every changed line must follow from the change under review. Unrelated churn means a nondeterministic step: fix it, do not accept it.
5. Run `pnpm test` without `GOLDEN_UPDATE` and require green. Run `pnpm check`.
6. Report in Russian which goldens changed and why.

Do not regenerate `packages/crypto/vectors/pack-header.json`. It is an independent reference: change it only together with `PACK_VERSION`, a migration and `docs/formats/pack.md`.
Never delete, skip or weaken a test to get green.
