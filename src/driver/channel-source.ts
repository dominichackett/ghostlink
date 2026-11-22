// Channel Source adapter (Req 23.3, 23.4, 13.17, 13.24). Wraps a `ChannelActivityDetector` so the Beacon Scheduler
// and the ACK hold rule can read it. The detector must be built with the same `beacon.cadQuietPeriodMs`; it applies
// the quiet period itself, so the argument of `channelState` is not used again here.

import type { ChannelActivityDetector, ChannelState } from "../modem/channel-activity";
import type { ChannelSource } from "./transport-types";

export class DetectorChannelSource implements ChannelSource {
  constructor(private readonly detector: Pick<ChannelActivityDetector, "state">) {}

  channelState(_quietPeriodMs: number): ChannelState {
    return this.detector.state;
  }
}
