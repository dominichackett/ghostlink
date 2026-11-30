# CAD Busy Latch Bugfix Design

## Overview

`ChannelActivityDetector` decides "busy" by comparing each 20 ms window with noise floors that are seeded once from the first window and then updated only by windows that are not busy. Once the floor is too low, no window is ever quiet, so the floor can never rise. The fix replaces the seed-and-freeze floor with (a) a warm-up that seeds the floor from about 500 ms of audio and (b) a floor that tracks the 20th percentile of window RMS over the last 3 seconds, and it decides AFSK from the window alone, by tone fraction or by a constant-envelope carrier test, so the decision does not depend on the floor. The public API is unchanged.

## Glossary

- **Bug_Condition (C)**: Steady broadband noise above 3 times the detector's RMS floor, with the floor unable to rise (silent start, or a lasting step up in noise).
- **Property (P)**: The detector returns to `quiet` within a bounded time, and still reports `busy` for AFSK.
- **Preservation**: Behaviour for AFSK, speech-like audio, the quiet period, `unavailable` cases and the API.
- **Tone fraction**: `tone / rms²` for a window. `tone` is the summed 1200 Hz and 2200 Hz Goertzel energy already computed (normalised so a pure tone of amplitude A gives A²/2). A pure AFSK tone gives about 1. White noise gives about `4/windowSize` (about 0.004 at 48 kHz).
- **Carrier test**: a window looks like a constant-envelope carrier when its crest factor (peak over RMS) is at most `CARRIER_MAX_CREST` (1.6) and its zero-crossing rate lies between `CARRIER_MIN_HZ` (1100) and `CARRIER_MAX_HZ` (2300). A sine has crest factor 1.41, uniform noise 1.73 and Gaussian hiss 3 or more.
- **Warm-up**: The first `WARMUP_MS` (500 ms) of windows after the microphone is granted.
- **Tracking span**: `RMS_TRACK_MS` (3000 ms) of recent window RMS values kept in a ring.

## Bug Details

### Bug Condition

`processWindow` seeds `rmsFloor` and `toneFloor` from the first window (clamped below by `MIN_RMS_FLOOR` 1e-4) and updates them only when `loud` is false. When the seed is lower than the later noise divided by 3, `loud` is true for every window.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type { audio: Float32Array stream, micGrantedAt: time }
  OUTPUT: boolean

  RETURN noToneEnergy(input.audio)            // no AFSK present
         AND steadyRms(input.audio, after t0) > 3 * seededFloor(input)
         // seededFloor = RMS of the first 20 ms window (silent start),
         // or the RMS floor before a lasting step up in noise
         AND detector.state remains "busy" for longer than
             RMS_TRACK_MS + quietPeriodMs + 1000
END FUNCTION
```

### Examples

- Mic grant, 20 ms of digital zeros, then uniform hiss of amplitude 0.01: floor stays 1e-4, state is `busy` forever. Expected: `quiet` after about 5 s.
- 1 s of hiss at 0.01, then hiss at 0.05 for 30 s: `busy` forever. Expected: `quiet` after about 5 s.
- 10 s of AFSK: `busy` throughout. Must stay so after the floor adapts.
- Hiss at 0.01 followed by a 0.3 amplitude burst of 500 ms: `busy`, then `quiet` after the quiet period. Unchanged.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- A real AFSK frame from `AfskModulator` keeps the state `busy` for its full length, including 10 s of back-to-back frames.
- A tone over hiss is busy.
- Speech-like intermittent audio is busy while present.
- Busy to quiet takes `quietPeriodMs` of quiet windows; activity restarts the run.
- `unavailable` without microphone permission or while emitting.
- Time is derived from the sample count. No clock.

**Scope:** Inputs that are not "steady noise with a floor that cannot rise" are unaffected, including everything containing AFSK tone energy.

## Hypothesized Root Cause

1. **Seed from one window**: the first 20 ms window may be a warm-up artifact (zeros, a click), so the floor is not representative.
2. **Floor updated only on quiet windows**: a floor that is too low never gets a quiet window, so there is no path back. This is the latch.
3. **Tone floor has the same flaw**: `tone > toneFloor * 6` latches on any lasting tone-band energy increase.

## Correctness Properties

Property 1: Bug Condition - Detector does not latch busy on steady noise

_For any_ stream that starts with silence (or a lower noise level) and then carries steady hiss of amplitude 0.002 to 0.5 with no AFSK, the fixed detector SHALL report `quiet` within `RMS_TRACK_MS + quietPeriodMs + 1000` ms of the noise onset and stay `quiet` afterwards.

**Validates: Requirements 2.1, 2.2**

Property 2: Preservation - AFSK, speech, quiet period and availability

_For any_ AFSK transmission (including a 10 s one, and one over hiss), speech-like intermittent audio, quiet-period sequence, or `unavailable` condition, the fixed detector SHALL produce the same state as the original detector: `busy` for AFSK and speech while present, `quiet` only after `quietPeriodMs` of quiet windows, and `unavailable` without a microphone or while emitting.

**Validates: Requirements 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6**

## Fix Implementation

### Changes Required

**File**: `src/modem/channel-activity.ts`

**Function**: `ChannelActivityDetector.processWindow` and the floor state.

**Specific Changes**:
1. **Warm-up**: add `WARMUP_MS = 500`. During warm-up, collect window RMS and tone values. A warm-up window is `busy` only if it counts as AFSK (see item 3); otherwise the state is `quiet` and quiet time is not counted (`quietForMs` stays 0), so schedulers still wait out `quietPeriodMs` after warm-up. At the end of warm-up seed both the RMS ring and the tone ring from the 25th percentile of the collected values (robust to a few leading zero windows). Restart warm-up when the microphone is granted again. `setEmitting` keeps the floor.
2. **Floor tracking**: keep a ring of the last `RMS_TRACK_MS / CAD_WINDOW_MS` (150) window RMS values, updated on every window (busy or not). `rmsFloor` is the ring value at `RMS_FLOOR_PERCENTILE` (0.2), clamped to `MIN_RMS_FLOOR`, computed in a preallocated scratch buffer. The floor rises when most of the span is louder. A percentile is used instead of the minimum because one quiet window (a dropout, a trough of slow level wander, a lull in low-frequency noise) otherwise sets a floor that ordinary windows exceed by 3 times, and each such window restarts the quiet period. In Node, pink noise with a +/-3 dB level wander was busy 40 to 95 % of the time with the minimum. `floorAlpha` is kept in the options type for compatibility but is unused. The constants `TONE_BUSY_FACTOR`, `DEFAULT_FLOOR_ALPHA` and `MIN_TONE_FLOOR` are removed.
3. **Busy decision**: a window counts as AFSK when `rms > MIN_RMS_FLOOR` and either its tone fraction is at least `TONE_FRACTION_BUSY` (0.25), or it passes the carrier test (crest factor at most `CARRIER_MAX_CREST` and zero-crossing rate between `CARRIER_MIN_HZ` and `CARRIER_MAX_HZ`). A window is loud when it counts as AFSK, or when `rms > rmsFloor * RMS_BUSY_FACTOR` in two consecutive windows (an isolated over-threshold window is ignored). Neither AFSK test depends on any floor, so a risen floor cannot hide AFSK. The carrier test was added because random-data AFSK spreads its power over roughly 1 to 2.5 kHz and puts only about 4% of it in the two 20 ms Goertzel bins, so the tone fraction alone falls below 0.25 for most real frames. `noiseFloor.tone` reports the same percentile of tone energy for diagnostics only.
4. **Quiet period**: unchanged. Loud resets `quietMs`; a quiet window adds `CAD_WINDOW_MS`; busy clears at `quietPeriodMs`.
5. **Trade-off**: a non-AFSK sound that is continuously loud for more than 3 s with no pause is treated as a new noise floor and stops counting as busy. Speech has pauses that keep the 20th percentile low (sound must fill more than 80 % of the span to raise it), so it stays busy. Radio squelch noise on a VHF channel is exactly this case and should not block transmission forever. The carrier test has the opposite cost: a steady single tone between 1100 Hz and 2300 Hz is indistinguishable from an AFSK carrier by crest factor and zero-crossing rate, so it holds the channel busy for as long as it lasts.
6. **Docs**: update the Channel Activity Detector paragraph in `.kiro/specs/radio-kiro/design.md` (about line 368) and task 5.3 wording to describe the new floor.

## Testing Strategy

### Validation Approach

Tests are written in this change. They are not run as part of this spec (user instruction); the user runs `npm test` themselves.

### Exploratory Bug Condition Checking

**Goal**: Encode the expected behaviour for the buggy inputs so the test fails on the unfixed detector.

**Test Cases**:
1. **Silent start**: 20 ms zeros, then hiss; expect `quiet` within the bound.
2. **Noise step**: 1 s hiss at a low level, then hiss at 3x to 25x that level; expect `quiet` within the bound.

**Expected Counterexamples**: state `busy` for the whole stream (silent start with hiss 0.01, or step from 0.01 to 0.05).

### Fix Checking

```
FOR ALL input WHERE isBugCondition(input) DO
  states := push in 128-sample quanta
  ASSERT state after (noiseOnset + RMS_TRACK_MS + quietPeriodMs + 1000) = "quiet"
END FOR
```

### Preservation Checking

```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT fixedDetector.state = expectedStateFromOriginalBehaviour(input)
END FOR
```

**Test Cases**:
1. AFSK frame from `AfskModulator` stays `busy` from 40 ms after onset to the end, in 128-sample quanta.
2. 10 s of back-to-back AFSK frames stays `busy` throughout, after the floor would have adapted.
3. AFSK over hiss at amplitude ratio 10:1 stays `busy`.
4. Speech-like bursts with 300 ms to 1.5 s pauses stay `busy` while present.
5. Quiet period hysteresis cases from the existing tests, and the `unavailable` cases.

### Unit Tests

- Warm-up: tone in warm-up is `busy`; hiss in warm-up is `quiet` with `quietForMs` 0.
- Floor does not rise within the tracking span (existing "does not raise the floor" test, shortened to 500 ms of tone and renamed), and rises after the span under steady noise.
- The existing helper `ready()` pushes 200 ms, which is now inside warm-up. Change it to push 600 ms so the other existing tests keep their meaning.

### Property-Based Tests

- Tag: `Feature: cad-busy-latch, Property 1: Detector does not latch busy on steady noise` and `Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability`. At least 100 runs. Generators: hiss amplitude, leading silence length (20 to 400 ms), step ratio, sample-rate choice from 16000, 44100, 48000, quantum size 64 to 512, frame bytes (`fc.uint8Array({ minLength: 31, maxLength: 286 })`).

### Integration Tests

None needed. The detector has no collaborators in the Vitest environment, and the behaviour of the consumers is covered by their existing tests.
