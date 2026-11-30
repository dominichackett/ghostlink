# Bugfix Requirements Document

## Introduction

`ChannelActivityDetector` (`src/modem/channel-activity.ts`) can report `busy` forever. It seeds its noise floors from the first 20 ms window after the microphone is granted and updates them only during windows that are not loud. If that first window is near-silent (microphone warm-up, digital zeros) and the steady background noise afterwards is more than 3 times the seeded floor, every window is loud, the floor never rises, and the state never returns to `quiet`. A lasting rise in background noise (for example radio squelch hiss) latches the detector the same way. The Dashboard radio lamp then shows busy permanently, the Transmit Station withholds every Ticket Downlink Frame (Req 32 criteria 10 and 11), and the Driver App holds Position Beacons and Ticket ACK Frames over VHF (Req 23 criteria 3 and 4, Req 13 criteria 17 and 24). The decoder (`AfskDemodulator`) is separate and unaffected.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the first 20 ms window after the microphone is granted is near-silent and the following background noise is steady at more than 3 times the seeded RMS floor THEN the system reports `busy` for as long as that noise continues and never returns to `quiet`.

1.2 WHEN the background noise rises and stays above 3 times the current RMS floor after the detector has been quiet THEN the system reports `busy` for as long as the higher noise continues and never returns to `quiet`.

1.3 WHEN the detector is latched busy THEN the system reports `busy` to the Beacon Scheduler, the Ticket ACK sender and the Transmit Station, so VHF beacons, ACKs and ticket downlinks are withheld indefinitely.

### Expected Behavior (Correct)

2.1 WHEN the first window after the microphone is granted is near-silent and steady background noise follows THEN the system SHALL report `quiet` within a bounded time (the floor tracking span plus the quiet period plus one second).

2.2 WHEN the background noise rises and then stays steady at the higher level THEN the system SHALL adapt its noise floor and report `quiet` within the same bounded time.

2.3 WHEN the noise floor adapts THEN the system SHALL keep reporting `busy` while AFSK tone energy is present on the channel, regardless of how far the broadband floor has risen.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a sustained AFSK transmission at 1200/2200 Hz is present, including one lasting 10 seconds, THEN the system SHALL CONTINUE TO report `busy` for its whole duration.

3.2 WHEN an AFSK tone is present over background hiss THEN the system SHALL CONTINUE TO report `busy`.

3.3 WHEN intermittent audio such as speech is present, with pauses shorter than the floor tracking span, THEN the system SHALL CONTINUE TO report `busy` while the audio is present.

3.4 WHEN the detector is busy and the channel becomes quiet THEN the system SHALL CONTINUE TO return to `quiet` only after `quietPeriodMs` of continuous quiet windows, and SHALL CONTINUE TO restart that period when activity returns.

3.5 WHEN the microphone is not granted or the app is emitting audio THEN the system SHALL CONTINUE TO report `unavailable`.

3.6 WHEN callers use `push`, `state`, `quietForMs`, `noiseFloor`, `setMicrophoneGranted` and `setEmitting` THEN the system SHALL CONTINUE TO honour the existing signatures, derive time from the sample count, and handle render quanta that do not align with 20 ms windows.
