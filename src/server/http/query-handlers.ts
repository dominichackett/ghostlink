// Handlers behind the read routes and the alert acknowledgement (Req 8.5, 13.13, 15.14, 21.1, 21.4-21.9, 28.10-28.12, 45.4, 48.3).
// Route files stay thin and call these. Times are ISO 8601 UTC and quantities are integer tenths.
import { ALERT_TYPES } from "../db/schema";
import type { AlertRow } from "../db/agent-repo";
import { acknowledgeAlert } from "../agent/alerts";
import { noContact, type AgentEvent } from "../agent/crew-agent";
import type { ResolvedConfig } from "../../../config/config-schema";
import {
  badRequest, getServices, notFound, optionalParam, parseDateRange, parseIdParam, parsePaging,
  publishAfterCommit, requiredCallSign, unavailable,
} from "./route-helpers";

function requireRepo() {
  const { repo } = getServices();
  if (!repo) throw unavailable();
  return repo;
}

const AGGREGATES = ["QUARTZITE", "LIMESTONE"] as const;

/** `GET /api/fleet`: one entry per truck with last-seen and the `noContact` flag (Req 21.1, 28.8, 28.11). */
export async function handleFleet(): Promise<Response> {
  const services = getServices();
  const repo = requireRepo();
  const config = services.config.get();
  const now = new Date();
  const rows = await repo.listTrucks();
  const fleet = rows
    .sort((a, b) => (a.callSign < b.callSign ? -1 : a.callSign > b.callSign ? 1 : 0))
    .map((t) => ({
      callSign: t.callSign,
      vehicleClass: t.vehicleClass,
      kind: config.vehicleClasses[t.vehicleClass]?.kind ?? null,
      lastStatus: t.lastStatus,
      lastStatusTs: t.lastStatusTs,
      lastFrameTs: t.lastFrameTs,
      lastSeenAt: t.lastSeenAt,
      lastLat: t.lastLat,
      lastLon: t.lastLon,
      lastPositionTs: t.lastPositionTs,
      loadedAt: t.loadedAt,
      loadingSite: t.loadingSite,
      noContact: noContact(t.lastSeenAt, now, config.beacon.noContactTimeoutSec),
    }));
  return Response.json({ fleet, generatedAt: now });
}

/**
 * `GET /api/reports?from&to`: records inside the inclusive range, both bounds required (Req 21.4, 21.9).
 * Demurrage is matched on its creation time, tonnage on its dump time, Pour Records on the pour complete time
 * and Returned Concrete on the return time.
 */
export async function handleReports(request: Request): Promise<Response> {
  const { from, to } = parseDateRange(new URL(request.url).searchParams, { required: true });
  const repo = requireRepo();
  const f = from!;
  const t = to!;
  const [demurrageAll, tonnage, pours, returnedConcrete] = await Promise.all([
    repo.listDemurrage(),
    repo.listTonnageLog(f, new Date(t.getTime() + 1)), // the repo range is [from, to)
    repo.listPours({ from: f, to: t }),
    repo.listReturnedConcrete({ from: f, to: t }),
  ]);
  const demurrage = demurrageAll
    .filter((d) => d.createdAt.getTime() >= f.getTime() && d.createdAt.getTime() <= t.getTime())
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  return Response.json({
    from: f,
    to: t,
    demurrage,
    tonnage: tonnage.map((e) => ({
      id: e.id,
      dumpFrameId: e.dumpFrameId,
      callSign: e.callSign,
      sourceCode: e.sourceCode,
      destCode: e.destCode,
      aggregate: e.aggregate,
      tonnageTenths: e.tonnageTenths,
      tonnageSource: e.tonnageSource,
      scaleTicket: e.scaleTicket,
      corrected: e.corrected,
      lat: e.lat,
      lon: e.lon,
      ts: e.ts,
    })),
    pours,
    returnedConcrete,
  });
}

/** `GET /api/inventory`: level in tenths per aggregate per plant, with the configured low-stock threshold (Req 21.5). */
export async function handleInventory(): Promise<Response> {
  const services = getServices();
  const repo = requireRepo();
  const config = services.config.get();
  const stored = await repo.listInventory();
  const rows = new Map<string, { plantCode: string; aggregate: string; levelTenths: number; thresholdTenths: number | null; updatedAt: Date | null }>();
  const key = (p: string, a: string) => `${p}|${a}`;
  for (const [plant, th] of Object.entries(config.lowStockTons)) {
    for (const agg of AGGREGATES) {
      rows.set(key(plant, agg), { plantCode: plant, aggregate: agg, levelTenths: 0, thresholdTenths: Math.round(th[agg] * 10), updatedAt: null });
    }
  }
  for (const r of stored) {
    const cur = rows.get(key(r.plantCode, r.aggregate));
    rows.set(key(r.plantCode, r.aggregate), {
      plantCode: r.plantCode, aggregate: r.aggregate, levelTenths: r.levelTenths,
      thresholdTenths: cur?.thresholdTenths ?? null, updatedAt: r.updatedAt,
    });
  }
  const inventory = [...rows.values()].sort((a, b) =>
    a.plantCode === b.plantCode ? (a.aggregate < b.aggregate ? -1 : 1) : a.plantCode < b.plantCode ? -1 : 1);
  return Response.json({ inventory });
}

/** `GET /api/alerts?status&type`: every alert with its acknowledgement state, newest first (Req 21.6). */
export async function handleListAlerts(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const status = optionalParam(params, "status");
  const type = optionalParam(params, "type");
  if (status !== undefined && status !== "ACTIVE" && status !== "ACKNOWLEDGED" && status !== "RESOLVED") {
    throw badRequest("status", "Query parameter status is not ACTIVE, ACKNOWLEDGED or RESOLVED. Send one of those values.");
  }
  if (type !== undefined && !(ALERT_TYPES as readonly string[]).includes(type)) {
    throw badRequest("type", `Query parameter type is not one of ${ALERT_TYPES.join(", ")}. Send one of those values.`);
  }
  const repo = requireRepo();
  const rows = await repo.findAlerts({
    ...(status ? { status: status as AlertRow["status"] } : {}),
    ...(type ? { type: type as AlertRow["type"] } : {}),
  });
  rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
  return Response.json({ alerts: rows });
}

const DISPATCHER_DEFAULT = "dispatcher";

async function readOptionalDispatcher(request: Request): Promise<string> {
  const text = (await request.text()).trim();
  if (text === "") return DISPATCHER_DEFAULT;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest("body", "Request body is not valid JSON. Send a JSON object or no body.");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("body", "Request body is not a JSON object. Send a JSON object or no body.");
  }
  const d = (body as Record<string, unknown>).dispatcher;
  if (d === undefined) return DISPATCHER_DEFAULT;
  if (typeof d !== "string" || d.trim().length < 1 || d.trim().length > 64) {
    throw badRequest("dispatcher", "Field dispatcher is not 1 to 64 characters. Send the dispatcher name.");
  }
  return d.trim();
}

/**
 * `POST /api/alerts/{id}/ack`: moves an `ACTIVE` alert to `ACKNOWLEDGED` (Req 8.5, 30.18). Optional body `{dispatcher}`.
 * A repeat on an alert that is no longer `ACTIVE` changes nothing and answers 200 with `changed:false`.
 */
export async function handleAckAlert(request: Request, rawId: string): Promise<Response> {
  const id = parseIdParam(rawId, "id");
  const by = await readOptionalDispatcher(request);
  const services = getServices();
  const repo = requireRepo();
  const at = new Date();
  const events: AgentEvent[] = [];
  const result = await repo.transaction(async (r) => {
    events.length = 0; // a deadlock retry re-runs the callback
    return acknowledgeAlert(r, id, by, at, events);
  });
  if (!result.ok) {
    if (result.reason === "not_found") throw notFound(`Alert ${id} was not found. Check the alert id.`);
    const current = await repo.getAlert(id);
    if (!current) throw notFound(`Alert ${id} was not found. Check the alert id.`);
    return Response.json({ alert: current, changed: false });
  }
  publishAfterCommit(events, (e) => services.publishEvents([e]));
  return Response.json({ alert: result.alert, changed: true });
}

/** `GET /api/positions?callSign&from&to&limit&offset`: position history, newest first (Req 28.10, 28.12). */
export async function handlePositions(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const callSign = requiredCallSign(params);
  const range = parseDateRange(params);
  const { limit, offset } = parsePaging(params);
  const repo = requireRepo();
  const rows = await repo.listPositions({ callSign, ...range, limit, offset });
  return Response.json({
    positions: rows.map((p) => ({
      frameId: p.frameId,
      callSign: p.callSign,
      lat: p.lat,
      lon: p.lon,
      speedKmh: p.speedKmh,
      headingDeg: p.headingDeg,
      lastStatus: p.lastStatus,
      sourceCode: p.sourceCode,
      destCode: p.destCode,
      frameTs: p.frameTs,
      channel: p.channel,
      receivedAt: p.receivedAt,
    })),
    limit,
    offset,
  });
}

/**
 * Public configuration subset (Req 13.13, 15.14, 45.4, 48.3). It leaves out the Site Free Time and rate, the loading
 * demurrage rates, the database settings and the server settings.
 */
export function toPublicConfig(cfg: ResolvedConfig) {
  const callSigns = Object.fromEntries(
    Object.entries(cfg.callSigns).map(([callSign, c]) => {
      const cls = cfg.vehicleClasses[c.vehicleClass];
      return [callSign, {
        vehicleClass: c.vehicleClass,
        kind: cls?.kind ?? null,
        nominalTons: c.nominalTons ?? cls?.nominalTons ?? null,
        minTons: cls?.minTons ?? null,
        maxTons: cls?.maxTons ?? null,
      }];
    }),
  );
  return {
    callSigns,
    vehicleClasses: structuredClone(cfg.vehicleClasses),
    sites: structuredClone(cfg.sites),
    transport: structuredClone(cfg.transport),
    beacon: structuredClone(cfg.beacon),
    tickets: structuredClone(cfg.tickets),
    pour: {
      volumeToleranceM3: cfg.pour.volumeToleranceM3,
      returnReasons: structuredClone(cfg.pour.returnReasons),
    },
    ui: structuredClone(cfg.ui),
  };
}

/** `GET /api/config`: does not touch MySQL (Req 13.13, 15.14). */
export function handleConfig(): Response {
  return Response.json(toPublicConfig(getServices().config.get()));
}
