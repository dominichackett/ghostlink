// Shared builders for the haul volume ingest tests (haul-cubic-yards Req 2.5, 4, 5, 12). Not a test file.
// Frames go through `IngestService` so the Haul Review and Unrouted Dump alerts are raised the way production raises them.
import { validateConfig, type ResolvedConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

const validated = validateConfig(structuredClone(testConfig) as SystemConfig);
if (!validated.valid) throw new Error("fixture configuration is invalid");
/** The fixture configuration, resolved, with no Haul Unit Cutover Time. */
export const baseConfig: ResolvedConfig = validated.config;

export const T0 = 1_700_000_000;

export interface HaulFrameSpec {
  callSign?: string;
  status: StatusCodeValue;
  ts: number;
  seq: number;
  source?: number;
  dest?: number;
  /** `LOADED` payload tenths. Omitted: an empty payload. */
  volumeTenths?: number;
  loadTicket?: string;
}

export function haulFrame(s: HaulFrameSpec): Uint8Array {
  const payload = s.status === StatusCode.LOADED && s.volumeTenths !== undefined
    ? encodeLoadedPayload({ volumeTenths: s.volumeTenths, loadTicket: s.loadTicket ?? "LT-1" })
    : undefined;
  return encodeFrame({
    callSign: s.callSign ?? "TD-01", source: s.source ?? SourceCode.TAPANA_QTZ,
    destination: s.dest ?? DestinationCode.CONCRETE_PLANT_1, status: s.status, lat: 10.6, lon: -61.5,
    timestamp: s.ts, seq: s.seq,
  }, payload);
}

export const frameIdOf = (callSign: string, seq: number, ts: number): string =>
  `${callSign}:${String(seq).padStart(5, "0")}:${ts}`;

export function harness(cfg: ResolvedConfig = baseConfig) {
  const repo = new InMemoryRepo();
  const published: AgentEvent[][] = [];
  const svc = new IngestService({
    repo, config: { get: () => cfg }, publish: (e) => { published.push([...e]); }, sleep: async () => {},
    backoff: { initialDelayMs: 1, maxDelayMs: 1, maxAttempts: 2 },
  });
  return { repo, svc, published };
}

/** Receive time after the frame time, so a frame is never "from the future". */
export const receivedAfter = (ts: number): Date => new Date((ts + 5) * 1000);

export const allLog = (repo: InMemoryRepo) => repo.listTonnageLog(new Date(0), new Date(T0 * 4000));

/** Inventory rows as `plant/aggregate -> level`, for comparing two runs. */
export async function stockpiles(repo: InMemoryRepo): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const r of await repo.listInventory()) out[`${r.plantCode}/${r.aggregate}`] = r.levelTenths;
  return out;
}
