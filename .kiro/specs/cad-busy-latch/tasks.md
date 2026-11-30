# Implementation Plan

Per the user's instruction, no task in this plan runs tests, builds, lint or Playwright. Tests are written only.

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Detector does not latch busy on steady noise
  - In `tests/modem/channel-activity.test.ts`, add a `describe` block with helpers for silence, seeded hiss and a rate-aware tone generator
  - Property test (fast-check, `numRuns` at least 100), tagged `Feature: cad-busy-latch, Property 1: Detector does not latch busy on steady noise`
  - Case A (silent start): grant the mic, push 20 to 400 ms of zeros, then hiss of amplitude 0.002 to 0.5 in quanta of 64 to 512 samples. Assert `state` is `quiet` once `RMS_TRACK_MS + quietPeriodMs + 1000` ms of hiss have been pushed, and stays `quiet` for a further 1 s
  - Case B (noise step): push 1 s of hiss at amplitude a (0.002 to 0.02), then hiss at a times 3 to 25 (cap 0.5). Same assertion measured from the step
  - Use a shorter `quietPeriodMs` option (for example 500) to keep the streams short
  - Do not run the test. It encodes the expected behaviour, and it fails on the unfixed detector
  - _Requirements: 1.1, 1.2, 2.1, 2.2_

- [x] 2. Write preservation property tests
  - **Property 2: Preservation** - AFSK, speech, quiet period and availability
  - In the same file, tagged `Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability`, at least 100 runs
  - AFSK frame: render a frame from `AfskModulator` (`load`, then `render` in `RENDER_QUANTUM` chunks, as in `tests/modem/modulator.test.ts`) for random bytes (31 to 286) and a rate from 16000, 44100, 48000. After 600 ms of hiss, assert `busy` after every quantum from 40 ms after onset to the end of the frame
  - Long AFSK: five maximum-length frames back to back (about 10 s). Assert `busy` after every quantum from 40 ms after onset to the end
  - AFSK over hiss at 10:1 amplitude stays `busy`. A tone during warm-up reports `busy`
  - Speech-like bursts (0.2 to 0.6 amplitude noise bursts of 100 to 500 ms with 300 ms to 1.5 s pauses of hiss) report `busy` at the end of each burst
  - Quiet period: keep the existing hysteresis and restart tests, using the updated `ready()` helper
  - `unavailable` without microphone and while emitting, and API shape (`push`, `state`, `quietForMs`, `noiseFloor`, `setMicrophoneGranted`, `setEmitting`) as in the existing tests
  - Do not run the tests
  - _Requirements: 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

- [ ] 3. Fix the busy latch in `ChannelActivityDetector`

  - [x] 3.1 Implement the fix in `src/modem/channel-activity.ts`
    - Add and export `WARMUP_MS` (500), `RMS_TRACK_MS` (3000) and `TONE_FRACTION_BUSY` (0.25)
    - Add the warm-up: tone fraction only decides busy, quiet time is not counted, floor is seeded from the 25th percentile of the window RMS values, restarted on microphone grant
    - Replace the exponential floor with the ring minimum of the last 150 window RMS values, updated on every window, clamped to `MIN_RMS_FLOOR`
    - Decide loud as `rms > floor * RMS_BUSY_FACTOR` or (`tone / rms²` at least `TONE_FRACTION_BUSY` and `rms > MIN_RMS_FLOOR`). Report `noiseFloor.tone` as the ring minimum of tone energy
    - Keep `floorAlpha` in the options type, remove `TONE_BUSY_FACTOR` only if a search shows no importers
    - Leave the quiet period, `available`, `setEmitting`, `quietForMs` and sample-count timing as they are
    - _Bug_Condition: isBugCondition(input) from design_
    - _Expected_Behavior: Property 1 from design_
    - _Preservation: Property 2 from design_
    - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

  - [x] 3.2 Update the existing tests for the new design
    - In `ready()` push 600 ms of hiss instead of 200 ms so warm-up has finished
    - Rename "does not raise the floor during busy windows" to "does not raise the floor within the tracking span" and keep it at 500 ms of tone
    - Add "raises the floor after the tracking span under steady noise" and warm-up unit tests (tone during warm-up is `busy`; hiss during warm-up is `quiet` with `quietForMs` 0)
    - _Requirements: 2.2, 3.4, 3.6_

  - [x] 3.3 Update the specification text
    - Update the Channel Activity Detector paragraph in `.kiro/specs/radio-kiro/design.md` and the wording of task 5.3 in `.kiro/specs/radio-kiro/tasks.md` to describe the warm-up, the minimum-statistics floor and the tone fraction criterion
    - _Requirements: 2.1, 2.2, 2.3_
