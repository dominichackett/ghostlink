// Radio Frame Buffer (Req 14.17, 14.18, 28.7).
// Holds RADIO frames while MySQL is unavailable and ingests them in order once it returns.

export const DEFAULT_RADIO_BUFFER_MAX_FRAMES = 5000;
export const RADIO_PROBE_INTERVAL_MS = 5000;

export interface BufferedFrame {
  bytes: Uint8Array;
  receivedAt: Date;
}

/** Ingest function, wired to `IngestService.ingest` in task 9.6. */
export type IngestFn = (bytes: Uint8Array, channel: "RADIO", receivedAt: Date) => Promise<unknown>;

export interface RadioBufferOptions {
  ingest: IngestFn;
  /** Runs `SELECT 1`; resolves when MySQL answers and rejects otherwise. */
  probe: () => Promise<void>;
  maxFrames?: number;
  probeIntervalMs?: number;
  /** Writes an `event_log` line. */
  log?: (message: string) => void;
  /** Called with a non-connection ingest error for a frame that is then discarded. */
  onRejected?: (frame: BufferedFrame, error: unknown) => void;
  isConnectionError?: (error: unknown) => boolean;
}

const CONNECTION_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "PROTOCOL_CONNECTION_LOST",
  "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR",
  "ER_CON_COUNT_ERROR",
  "ER_SERVER_SHUTDOWN",
  "POOL_CLOSED",
  "POOL_ENQUEUELIMIT",
]);

/** mysql2 rejects with a plain `Error('Pool is closed.')` that has no `code` once `pool.end()` has run. */
const POOL_CLOSED_MESSAGE = /^Pool is closed\.?$/i;

/**
 * True for a connection-level MySQL failure (Req 14.15), including one that drizzle wraps in `cause`.
 * The single place connection errors are classified. A closed pool counts: it has no code, so it matches by message.
 */
export function isConnectionFailure(error: unknown): boolean {
  let err: unknown = error;
  for (let i = 0; i < 5 && err && typeof err === "object"; i += 1) {
    const e = err as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof e.code === "string" && CONNECTION_CODES.has(e.code)) return true;
    if (typeof e.message === "string" && POOL_CLOSED_MESSAGE.test(e.message)) return true;
    err = e.cause;
  }
  return false;
}

/** True for MySQL connection failures and for errors that carry HTTP status 503. */
export function defaultIsConnectionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; status?: unknown; fatal?: unknown; cause?: unknown };
  if (isConnectionFailure(error)) return true;
  if (e.status === 503) return true;
  if (e.fatal === true) return true;
  return e.cause !== undefined && e.cause !== error ? defaultIsConnectionError(e.cause) : false;
}

export class RadioFrameBuffer {
  private queue: BufferedFrame[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private flushing: Promise<number> | undefined;
  private droppedCount = 0;
  private readonly maxFrames: number;
  private readonly opts: RadioBufferOptions;
  private readonly isConnErr: (error: unknown) => boolean;

  constructor(opts: RadioBufferOptions) {
    const max = opts.maxFrames ?? DEFAULT_RADIO_BUFFER_MAX_FRAMES;
    if (!Number.isInteger(max) || max < 1) throw new RangeError("maxFrames must be an integer >= 1");
    this.maxFrames = max;
    this.opts = opts;
    this.isConnErr = opts.isConnectionError ?? defaultIsConnectionError;
  }

  get size(): number {
    return this.queue.length;
  }

  /** Total frames dropped on overflow since creation. */
  get dropped(): number {
    return this.droppedCount;
  }

  get degraded(): boolean {
    return this.timer !== undefined;
  }

  /** Snapshot of buffered frames, oldest first. */
  snapshot(): readonly BufferedFrame[] {
    return this.queue.slice();
  }

  /** Adds a frame, dropping the oldest on overflow, and starts probing. */
  push(bytes: Uint8Array, receivedAt: Date = new Date()): void {
    if (this.queue.length >= this.maxFrames) {
      const old = this.queue.shift();
      this.droppedCount++;
      this.opts.log?.(
        `Radio frame buffer is full at ${this.maxFrames} frames. Dropped the oldest frame received at ${old?.receivedAt.toISOString()}.`,
      );
    }
    this.queue.push({ bytes, receivedAt });
    this.startProbing();
  }

  startProbing(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.opts.probeIntervalMs ?? RADIO_PROBE_INTERVAL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One probe cycle: `SELECT 1`, then flush if MySQL answers. Never throws. */
  async tick(): Promise<void> {
    try {
      await this.opts.probe();
    } catch {
      return;
    }
    try {
      await this.flush();
    } catch {
      // flush handles its own errors
    }
  }

  /**
   * Ingests buffered frames in order with their original `receivedAt`. Stops at the first
   * connection error and keeps that frame and the rest. Resolves to the number ingested.
   */
  flush(): Promise<number> {
    this.flushing ??= this.doFlush().finally(() => {
      this.flushing = undefined;
    });
    return this.flushing;
  }

  private async doFlush(): Promise<number> {
    let done = 0;
    while (this.queue.length > 0) {
      const frame = this.queue[0];
      try {
        await this.opts.ingest(frame.bytes, "RADIO", frame.receivedAt);
      } catch (error) {
        if (this.isConnErr(error)) break; // keep this frame and the remainder
        this.opts.onRejected?.(frame, error);
        this.opts.log?.(`Radio frame received at ${frame.receivedAt.toISOString()} was rejected on flush and discarded.`);
      }
      this.queue.shift();
      done++;
    }
    if (this.queue.length === 0) {
      this.stop();
      if (this.droppedCount > 0) {
        this.opts.log?.(`Radio frame buffer dropped ${this.droppedCount} frames while the database was unavailable.`);
        this.droppedCount = 0;
      }
    }
    return done;
  }
}
