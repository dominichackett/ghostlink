/**
 * Frame ID: `callSign:seq(5 digits):timestamp`, derived from header fields only
 * (Req 3.9, 3.27, 3.34). The call sign must already have trailing 0x00 removed.
 */
export function frameId(callSign: string, seq: number, timestamp: number): string {
  return `${callSign}:${String(seq).padStart(5, "0")}:${timestamp}`;
}
