// TX queue (Req 23.5-23.7, 33.19). Serialises audio output. Priority STATUS > TICKET_ACK > BEACON, first in first out
// inside a priority. Only a status can abort a beacon in flight. The modem is behind `AudioEmitter` so Node tests use fakes.

import { StatusCode } from "../protocol/types";

export type TxPriority = "STATUS" | "TICKET_ACK" | "BEACON";

/** Lower rank goes first. */
export const TX_PRIORITY_RANK: Record<TxPriority, number> = { STATUS: 0, TICKET_ACK: 1, BEACON: 2 };

/**
 * STATUS covers confirmed `LOADED`, every `0xD0`-`0xD3` frame and the other status frames. TICKET_ACK is `0xC1`.
 * BEACON is `0xB0` only.
 */
export function txPriorityOf(frame: { status: number; isBeacon?: boolean }): TxPriority {
  if (frame.isBeacon || frame.status === StatusCode.POSITION_BEACON) return "BEACON";
  if (frame.status === StatusCode.TICKET_ACK) return "TICKET_ACK";
  return "STATUS";
}

/** Only a status aborts a beacon in flight (Req 23.7). */
export function shouldAbortActive(active: TxPriority | null, incoming: TxPriority): boolean {
  return active === "BEACON" && incoming === "STATUS";
}

export interface TxOrderable {
  priority: TxPriority;
  /** Arrival order. */
  order: number;
}

/** Priority, then arrival order. */
export function compareTx(a: TxOrderable, b: TxOrderable): number {
  return TX_PRIORITY_RANK[a.priority] - TX_PRIORITY_RANK[b.priority] || a.order - b.order;
}

/** The next entry to transmit, or undefined for an empty queue. */
export function pickNext<T extends TxOrderable>(items: readonly T[]): T | undefined {
  return [...items].sort(compareTx)[0];
}

/** The part of `ModemHost` the queue uses. */
export interface AudioEmitter {
  tx(bytes: Uint8Array): Promise<"done" | "aborted">;
  abort(): void;
}

export type TxResult = "done" | "aborted" | "failed";

interface Entry extends TxOrderable {
  bytes: Uint8Array;
  settled: boolean;
  resolve: (r: TxResult) => void;
}

export class TxQueue {
  private queue: Entry[] = [];
  private active: Entry | null = null;
  private counter = 0;
  private readonly listeners = new Set<(active: boolean) => void>();

  constructor(private readonly emitter: AudioEmitter) {}

  get activePriority(): TxPriority | null {
    return this.active?.priority ?? null;
  }

  get busy(): boolean {
    return this.active !== null;
  }

  get length(): number {
    return this.queue.length;
  }

  /** Called with `true` when audio starts and `false` when the queue goes idle. The RxController uses it (Req 33.2, 33.24). */
  onActivity(listener: (active: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Queues audio. A status aborts a beacon that is playing and starts in the same turn (Req 23.7). */
  enqueue(bytes: Uint8Array, priority: TxPriority): Promise<TxResult> {
    return new Promise<TxResult>((resolve) => {
      this.queue.push({ bytes, priority, order: this.counter++, settled: false, resolve });
      if (shouldAbortActive(this.activePriority, priority)) this.abortActive();
      this.pump();
    });
  }

  /** Stops a beacon that is playing. Does nothing for any other audio (Req 23.7). */
  abortBeacon(): boolean {
    if (this.active?.priority !== "BEACON") return false;
    this.abortActive();
    this.pump();
    return true;
  }

  private abortActive(): void {
    const entry = this.active;
    if (!entry) return;
    this.active = null;
    this.emitter.abort();
    this.settle(entry, "aborted");
  }

  private settle(entry: Entry, result: TxResult): void {
    if (entry.settled) return;
    entry.settled = true;
    entry.resolve(result);
  }

  private pump(): void {
    if (this.active) return;
    const next = pickNext(this.queue);
    if (!next) {
      this.notify(false);
      return;
    }
    this.queue.splice(this.queue.indexOf(next), 1);
    this.active = next;
    this.notify(true);
    this.emitter.tx(next.bytes).then(
      (outcome) => this.finish(next, outcome === "done" ? "done" : "aborted"),
      () => this.finish(next, "failed"),
    );
  }

  private finish(entry: Entry, result: TxResult): void {
    // A late completion of audio that was already aborted is ignored.
    if (entry.settled) return;
    if (this.active === entry) this.active = null;
    this.settle(entry, result);
    this.pump();
  }

  private lastNotified = false;
  private notify(active: boolean): void {
    if (active === this.lastNotified) return;
    this.lastNotified = active;
    for (const l of this.listeners) l(active);
  }
}
