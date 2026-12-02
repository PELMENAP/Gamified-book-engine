---
name: device-budget
description: Check performance budgets, bundle size, device probe, cold start, chapter open time, scroll frame, stage gate measurement
---
# Device budget check

Budgets are defined in `docs/OPTIMIZATION.md` section 1. Only `pnpm check:budget` can be run without a device; everything else needs a real mid-range Android phone.

1. Read `docs/OPTIMIZATION.md` section 1 and `docs/map/probe.md`.
2. Build what is measured: `pnpm --filter @gbe/probe build` (stage 0) or the app build of the current stage.
3. Run `pnpm check:budget` for the gzip JS size. When `dist/pwa` does not exist, run `node tools/budget.ts dist/probe`. Report the total and the limit from `tools/budgets.json`.
4. Run `pnpm check:leaks` on the same `dist/`; a size result with a plaintext leak is not a pass.
5. For the device metrics (cold start, chapter open, input latency, longest task while scrolling), tell the author to run `pnpm probe`, open the printed address on the phone, tap «Запустить» and send the copied report. Do not run these on the desktop and do not estimate them.
6. When a report is provided, compare each row with the limit and record: value, device model, OS and browser version, build, method.
7. Report in Russian. A metric without a device report is written as "not measured". A desktop or CI number is labelled as a hint and never closes a stage.

Never edit `tools/budgets.json` to make a build pass: raising a limit is a decision for the author and goes to `docs/decisions.md`.
