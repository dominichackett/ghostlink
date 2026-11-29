/**
 * IngestService (task 9.6). One entry point for both channels: the same frame bytes arrive over HTTP (`INTERNET`)
 * and VHF (`RADIO`) and are deduplicated by Frame ID (Req 14.7, 19.2-19.5).
 *
 * Flow: `parseFrame` and provisioning checks, then one transaction (frame or position row, truck update, agent
 * rules, Tonnage Review Alert). Broadcast events are collected during the transaction and handed to `publish`
 * only after commit. A rollback discards them (tech.md).
 *
 * Rejection is for structural or CRC errors, an unprovisioned call sign and status 0xC0 only. Out-of-range but
 * structurally valid data is accepted and flagged with an alert, because a rejected radio frame cannot be resent
 * (Req 3.17, 30.1, 36.6).
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import { parseFrame, type FrameRejectionReason, type ParsedFrame } from "../../protocol/frame";
import { StatusCode } from "../../protocol/types";
import { raiseTonnageReview } from "../agent/alerts";
import { tonnageBoundsTenths } from "../agent/corrections";
import { applyFrame, type AgentChannel, type AgentEvent, type AgentRules } from "../agent/crew-agent";
import { isDumpTruck } from "../agent/inventory";
import type { AgentRepoTransactions } from "../db/agent-repo";
import { withBackoff, type BackoffOptions } from "../db/retry";
import { defaultIsConnectionError, type IngestFn } from "./radio-buffer";

export type IngestChannel = AgentChannel;

export type IngestOutcome = "accepted" | "duplicate";

/** Success: the route returns HTTP 200 for both outcomes (Req 14.7, 19.4). */
export interface IngestAccepted {
  ok: true;
  status: 200;
  outcome: IngestOutcome;
  frameId: string;
  /** Events published after commit. Empty for a duplicate. */
  events: readonly AgentEvent[];
}

/** Failure: the route returns `{ error, field }` with `status` (Req 3.13, 12.30). */
export interface IngestFailure {
  ok: false;
  /** 400 structural, CRC or provisioning error. 503 connection error after retries. 500 anything else. */
  status: 400 | 500 | 503;
  error: string;
  /** Offending field for a 400. */
  field?: string;
}

export type IngestResult = IngestAccepted | IngestFailure;

/** Called once per accepted frame after the transaction commits. SyncHub attaches here (task 12.1). */
export type PublishEvents = (events: readonly AgentEvent[]) => void | Promise<void>;

export interface IngestServiceOptions {
  repo: AgentRepoTransactions;
  config: { get(): ResolvedConfig };
  /** Post-commit publish hook. Errors are logged and never change the ingest result. */
  publish?: PublishEvents;
  rules?: AgentRules;
  /** Connection-error retry budget before a 503. Default: 3 attempts, 200 ms doubling to 1 s (Req 14.12). */
  backoff?: BackoffOptions;
  sleep?: (ms: number) => Promise<void>;
  isConnectionError?: (error: unknown) => boolean;
  /** Receives unexpected errors (500) and publish failures. */
  log?: (message: string, error?: unknown) => void;
}

const DEFAULT_BACKOFF: BackoffOptions = { initialDelayMs: 200, maxDelayMs: 1000, maxAttempts: 3 };

const REJECTION_FIELD: Record<FrameRejectionReason, string> = {
  length: "length",
  version: "version",
  crc: "crc",
  status_not_allowed: "status",
  call_sign: "callSign",
  payload_length: "payload",
  payload_shape: "payload",
};

const REJECTION_MESSAGE: Record<FrameRejectionReason, string> = {
  length: "Frame length is outside 31 to 286 bytes. Send a complete frame.",
  version: "Frame protocol version is not supported. Send a version 0x02 frame.",
  crc: "Frame CRC does not match. Send the frame again.",
  status_not_allowed: "Frame status code is not accepted for ingest. Send a status the server accepts.",
  call_sign: "Frame call sign is not valid. Use 1 to 8 characters of A-Z, 0-9 and hyphen.",
  payload_length: "Frame payload length does not match the frame length. Send a complete frame.",
  payload_shape: "Frame payload does not match the layout for its status. Send a valid payload.",
};

export class IngestService {
  private readonly o: IngestServiceOptions;
  private readonly isConnErr: (e: unknown) => boolean;

  constructor(opts: IngestServiceOptions) {
    this.o = opts;
    this.isConnErr = opts.isConnectionError ?? defaultIsConnectionError;
  }

  /** Validates, stores and applies one frame. Never throws: every failure is a result with an HTTP `status`. */
  async ingest(bytes: Uint8Array, channel: IngestChannel, receivedAt: Date): Promise<IngestResult> {
    const parsed = parseFrame(bytes, { mode: "ingest" }); // CRC, version, status (0xC0 rejected) (Req 3.13, 3.14, 3.26)
    if (!parsed.ok) {
      return {
        ok: false, status: 400, field: REJECTION_FIELD[parsed.reason],
        error: parsed.detail ? `${REJECTION_MESSAGE[parsed.reason]} (${parsed.detail})` : REJECTION_MESSAGE[parsed.reason],
      };
    }

    const cfg = this.o.config.get();
    if (!cfg.callSigns[parsed.header.callSign]) {
      // Unprovisioned call sign (Req 13.1, 14.8)
      return {
        ok: false, status: 400, field: "callSign",
        error: `Call sign ${parsed.header.callSign} is not provisioned. Add it to the system configuration.`,
      };
    }

    const preCutover = this.isPreCutover(parsed, cfg); // before the bounds check (haul-cubic-yards Req 2.5)
    const tonnageInBounds = preCutover ? undefined : this.checkHaulVolume(parsed, cfg); // after parsing (Req 30.1, 4.1)

    let events: AgentEvent[];
    let duplicate: boolean;
    let id: string;
    try {
      const r = await withBackoff(
        () => this.runTransaction(parsed, bytes, channel, receivedAt, tonnageInBounds, preCutover),
        this.o.backoff ?? DEFAULT_BACKOFF,
        {
          sleep: this.o.sleep,
          // Only connection errors are retried. Anything else ends the loop at once.
          onRetry: (e) => { if (!this.isConnErr(e)) throw e; },
        },
      );
      ({ events, duplicate, id } = r);
    } catch (error) {
      if (this.isConnErr(error)) {
        return { ok: false, status: 503, error: "Database is unavailable. Retry the frame shortly." };
      }
      this.o.log?.("Ingest failed", error);
      return { ok: false, status: 500, error: "Frame could not be stored because of a server error. Retry the frame." };
    }

    // Publish only after commit (tech.md). A duplicate changed nothing, so it publishes nothing.
    if (!duplicate && events.length > 0) await this.publish(events);
    return { ok: true, status: 200, outcome: duplicate ? "duplicate" : "accepted", frameId: id, events };
  }

  /** `IngestFn` for the Radio Frame Buffer: connection failures throw so the buffer keeps the frame (Req 14.17). */
  radioIngest(): IngestFn {
    return async (bytes, _channel, receivedAt) => {
      const r = await this.ingest(bytes, "RADIO", receivedAt);
      if (!r.ok && r.status === 503) throw Object.assign(new Error(r.error), { status: 503 });
      return r;
    };
  }

  /** False for a dump-truck `LOADED` frame whose haul volume is outside the Vehicle Class bounds (Req 30.1; haul-cubic-yards Req 4.1). */
  private checkHaulVolume(f: ParsedFrame, cfg: ResolvedConfig): boolean | undefined {
    if (f.body.status !== StatusCode.LOADED || !f.body.payload) return undefined;
    if (!isDumpTruck(cfg, f.header.callSign)) return undefined;
    const { min, max } = tonnageBoundsTenths(cfg, f.header.callSign);
    const t = f.body.payload.volumeTenths;
    return t >= min && t <= max;
  }

  /**
   * True for a dump-truck `LOADED` frame stamped before the Haul Unit Cutover Time. This is the only place that reads
   * the cutover time or compares a frame timestamp with it. The Crew Agent reads the alert raised here instead
   * (haul-cubic-yards Req 2.5). With no cutover configured (`undefined`) no frame is pre-cutover.
   */
  private isPreCutover(f: ParsedFrame, cfg: ResolvedConfig): boolean {
    const cutoverAt = cfg.derived.haulUnitCutoverAt;
    if (cutoverAt === undefined || f.body.status !== StatusCode.LOADED) return false;
    return isDumpTruck(cfg, f.header.callSign) && f.header.timestamp < cutoverAt;
  }

  private runTransaction(
    f: ParsedFrame, raw: Uint8Array, channel: IngestChannel, receivedAt: Date, tonnageInBounds: boolean | undefined,
    preCutover: boolean,
  ): Promise<{ duplicate: boolean; events: AgentEvent[]; id: string }> {
    // Fresh buffer per attempt, so a rolled-back attempt leaves no events behind.
    const events: AgentEvent[] = [];
    return this.o.repo.transaction(async (repo) => {
      const step = await applyFrame(f, {
        repo, config: this.o.config, raw, channel, receivedAt, events, rules: this.o.rules, tonnageInBounds,
      });
      if (step.duplicate) return { duplicate: true, events: [], id: step.frameId };

      if (preCutover) {
        await raiseTonnageReview(repo, {
          callSign: f.header.callSign, frameId: step.frameId, preCutover: true, createdAt: receivedAt,
        }, events); // sent before the cutover: flag it, book nothing (haul-cubic-yards Req 2.5)
      } else if (tonnageInBounds === false && f.body.status === StatusCode.LOADED && f.body.payload) {
        const b = tonnageBoundsTenths(step.config, f.header.callSign);
        await raiseTonnageReview(repo, {
          callSign: f.header.callSign, frameId: step.frameId, reportedTenths: f.body.payload.volumeTenths,
          minTenths: b.min, maxTenths: b.max, createdAt: receivedAt,
        }, events); // one alert in the same transaction (Req 30.2)
      }
      return { duplicate: false, events, id: step.frameId };
    });
  }

  private async publish(events: readonly AgentEvent[]): Promise<void> {
    try {
      await this.o.publish?.(events);
    } catch (error) {
      this.o.log?.("Publishing ingest events failed", error);
    }
  }
}
