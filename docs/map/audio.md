# Audio: ambience, music, fades and visual pulse
Root: `packages/audio/src`. Package: `@gbe/audio`. Tests: `packages/audio/test/`. Requirements: `docs/SPEC.md` sections 4, 8, and 11.

## Entry points

| File | Defines |
|---|---|
| `packages/audio/src/envelope-frame.ts` | `BUS_AMBIENCE`, `BUS_MUSIC`, `BUS_PULSE`, `configureEnvelope`, `resetEnvelopes`, `getEnvelopeGain`, `isEnvelopeActive`, `stepEnvelopes` |
| `packages/audio/src/engine.ts` | `createAudioEngine`, `AudioEngine`, `AudioEngineOptions`, `AudioBusName`: lazy Web Audio engine with click-free crossfades |
| `packages/audio/src/pulse.ts` | `createPulseController`, `PulseController`: haptics trigger with universal visual pulse fallback |
| `packages/audio/src/index.ts` | The only public surface of the package |
| `packages/audio/test/audio.test.ts` | Envelope continuity, user-gesture unlock, lazy buffer cache, interrupt/resume, visual pulse fallback |

## Data flow

1. Host app creates `createAudioEngine` and `createPulseController` with `HapticsPort` and `AudioSessionPort` from `@gbe/platform`.
2. Audio context is created and resumed only inside `unlock()` triggered by an explicit user gesture.
3. Cues (`ambience`, `mood`, `pulse`) route to their bus; tracks fetch and decode lazily and cache in memory by track key.
4. `AudioSessionPort` interrupts ramp all bus gains down smoothly over `120 ms`; resume ramps back up only if unlocked and enabled.
5. `stepEnvelopes(dtMs)` advances all active gains using module-level typed arrays with zero per-frame allocations.

## Invariants

- Zero allocations, closures, arrays, objects, or template strings inside `stepEnvelopes`.
- Mid-fade retargeting always starts from current gain and clamps strictly to `[0, 1]`.
- Zero hardcoded book track names or card IDs; bus enablement reads `CardSource.audioBus` and `ReaderSettings.sound`.
- No storage or Capacitor imports (`tools/boundaries.json`).
- A missing optional track clears its bus and permits retry on a subsequent scene transition.
- Requested and playing tracks are tracked separately. A disabled or interrupted bus remembers cue changes, checks eligibility again after loading and starts the latest request on return.
- `invalidateTrack` removes a replaced or deleted recording from the decoded cache and ignores obsolete in-flight reads.
- The decoded cache holds at most one entry per bus in total, evicting the least recently used entry first.
- A new track starts on a separate gain node as the previous source fades to zero. The audio context schedules its stop and the ended event disconnects it.
- Turning sound off or lacking headphones/vibration never drops plot information; `pulse` always provides a visual indicator.

## Hot paths
Listed in [docs/map/HOT_PATHS.md](HOT_PATHS.md): `packages/audio/src/envelope-frame.ts` (`stepEnvelopes`).
