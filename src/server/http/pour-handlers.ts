// Handlers behind the pour, returned concrete and volume report routes (Req 38.2-38.7, 40.1-40.10).
// Route files stay thin and call these. Times are ISO 8601 UTC. Volumes cross the wire in m³ with one decimal on
// the correction body and as integer tenths in stored records.
import { DISPOSITIONS } from "../db/schema";
import type { PourQuery, ReturnedQuery } from "../db/agent-repo";
import { applyVolumeCorrection, type VolumeCorrectionInput } from "../agent/volume-corrections";
import { SETTABLE_DISPOSITIONS, setDisposition } from "../agent/returned-concrete";
import {
  badRequest, getServices, notFound, optionalParam, parseDateRange, parseIdParam, parsePaging, publishAfterCommit,
  readJsonBody, unavailable, unwrapResult,
} from "./route-helpers";

function requireRepo() {
  const { repo } = getServices();
  if (!repo) throw unavailable();
  return repo;
}

function requireReport() {
  const { volumeReport } = getServices();
  if (!volumeReport) throw unavailable();
  return volumeReport;
}

/** Cubic metres with at most one decimal to integer tenths. Returns undefined when not such a number. */
function toTenths(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return undefined;
  const tenths = Math.round(v * 10);
  return Math.abs(tenths / 10 - v) > 1e-9 ? undefined : tenths;
}

function requiredVolume(body: Record<string, unknown>, field: string): number {
  if (body[field] === undefined) throw badRequest(field, `Field ${field} is missing. Send the volume in m³ with one decimal.`);
  const t = toTenths(body[field]);
  if (t === undefined) {
    throw badRequest(field, `Field ${field} is not a volume in multiples of 0.1 m³. Send a number such as 5.5.`);
  }
  return t;
}

function readDispatcher(body: Record<string, unknown>): string {
  const d = body.dispatcher;
  if (typeof d !== "string" || d.length < 1 || d.length > 64) {
    throw badRequest("dispatcher", "Field dispatcher is not 1 to 64 characters. Send the dispatcher name.");
  }
  return d;
}

/** `GET /api/pours?callSign&ticketId&from&to&limit&offset`: pour complete time descending (Req 40.1, 40.8, 40.10). */
export async function handleListPours(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const callSign = optionalParam(params, "callSign");
  if (callSign !== undefined && !/^[\x21-\x7E]{1,8}$/.test(callSign)) {
    throw badRequest("callSign", "Query parameter callSign is not a call sign of 1 to 8 printable characters. Send the call sign without spaces.");
  }
  const rawTicket = optionalParam(params, "ticketId");
  const ticketId = rawTicket === undefined ? undefined : parseIdParam(rawTicket, "ticketId");
  const range = parseDateRange(params);
  const { limit, offset } = parsePaging(params);
  const service = requireReport();
  const q: PourQuery = { ...(callSign ? { callSign } : {}), ...(ticketId ? { ticketId } : {}), ...range, limit, offset };
  return Response.json({ pours: await service.listPours(q), limit, offset });
}

/** `GET /api/pours/{ticketId}`: one Pour Record, 404 when the ticket has none (Req 40.2, 40.9). */
export async function handleGetPour(rawTicketId: string): Promise<Response> {
  const ticketId = parseIdParam(rawTicketId, "ticketId");
  const repo = requireRepo();
  const pour = await repo.getPour(ticketId);
  if (!pour) throw notFound(`Pour Record for ticket ${ticketId} was not found. Check the ticket id.`);
  return Response.json(pour);
}

/** `GET /api/pours/{ticketId}/audit`: Volume Audit Entries in ascending time order (Req 40.3, 40.9). */
export async function handleVolumeAudit(rawTicketId: string): Promise<Response> {
  const ticketId = parseIdParam(rawTicketId, "ticketId");
  const repo = requireRepo();
  if (!(await repo.getTicketLatest(ticketId)) && !(await repo.getPour(ticketId))) {
    throw notFound(`Ticket ${ticketId} was not found. Check the ticket id.`);
  }
  const rows = await repo.listVolumeAudit(ticketId);
  return Response.json({
    audit: rows.map((r) => ({
      id: r.id, correctionId: r.correctionId, ticketId: r.ticketId, actorKind: r.actorKind, actor: r.actor, at: r.at,
      oldPouredTenths: r.oldPouredTenths, oldReturnedTenths: r.oldReturnedTenths, oldReasonCode: r.oldReasonCode,
      newPouredTenths: r.newPouredTenths, newReturnedTenths: r.newReturnedTenths, newReasonCode: r.newReasonCode,
    })),
  });
}

const WIRE_FIELD: Record<string, string> = {
  newPouredTenths: "newPoured", newReturnedTenths: "newReturned", newReasonCode: "reasonCode",
};

/**
 * `POST /api/pours/{ticketId}/corrections`, body `{correctionId, newPoured, newReturned, reasonCode?, dispatcher}`
 * (Req 40.4, 38.2-38.7). 200 with the updated Pour Record for `applied`, `unchanged` and `replayed`. Events are
 * published after commit and only an `applied` correction has any (Req 38.9). 404 for an unknown ticket, 409 for a
 * Correction ID used on another ticket or by a tonnage correction, 503 without MySQL.
 */
export async function handleVolumeCorrection(request: Request, rawTicketId: string): Promise<Response> {
  const ticketId = parseIdParam(rawTicketId, "ticketId");
  const body = await readJsonBody(request);
  const correctionId = body.correctionId;
  if (typeof correctionId !== "string" || correctionId.length < 1 || correctionId.length > 36) {
    throw badRequest("correctionId", "Field correctionId is not 1 to 36 characters. Send the Correction ID from the dialog.");
  }
  const dispatcher = readDispatcher(body);
  const newPouredTenths = requiredVolume(body, "newPoured");
  const newReturnedTenths = requiredVolume(body, "newReturned");
  let newReasonCode: number | undefined;
  if (body.reasonCode !== undefined) {
    const c = body.reasonCode;
    if (typeof c !== "number" || !Number.isInteger(c) || c < 0 || c > 255) {
      throw badRequest("reasonCode", "Field reasonCode is not a whole number from 0 to 255. Send a configured return reason code.");
    }
    newReasonCode = c;
  }

  const services = getServices();
  const repo = requireRepo();
  const input: VolumeCorrectionInput = {
    correctionId, ticketId, newPouredTenths, newReturnedTenths, dispatcher,
    ...(newReasonCode === undefined ? {} : { newReasonCode }),
  };
  const raw = await applyVolumeCorrection({ repo, config: services.config }, input);
  if (!raw.ok && raw.kind === "invalid" && WIRE_FIELD[raw.field]) throw badRequest(WIRE_FIELD[raw.field]!, raw.message);
  const result = unwrapResult(raw);
  publishAfterCommit(result.events, (e) => services.publishEvents([e]));
  const pour = await repo.getPour(ticketId);
  return Response.json(pour);
}

/** `GET /api/returned-concrete?disposition&plant&from&to&limit&offset`: return time descending (Req 40.5, 40.8, 40.10). */
export async function handleListReturnedConcrete(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const disposition = optionalParam(params, "disposition");
  if (disposition !== undefined && !(DISPOSITIONS as readonly string[]).includes(disposition)) {
    throw badRequest("disposition", `Query parameter disposition is not one of ${DISPOSITIONS.join(", ")}. Send one of those values.`);
  }
  const plant = optionalParam(params, "plant");
  if (plant !== undefined && !/^[A-Z0-9_]{1,16}$/.test(plant)) {
    throw badRequest("plant", "Query parameter plant is not a plant code such as CONCRETE_PLANT_1 or UNASSIGNED. Send a plant code.");
  }
  const range = parseDateRange(params);
  const { limit, offset } = parsePaging(params);
  const service = requireReport();
  const q: ReturnedQuery = {
    ...(disposition ? { disposition: disposition as ReturnedQuery["disposition"] } : {}),
    ...(plant ? { plant } : {}), ...range, limit, offset,
  };
  return Response.json({ returnedConcrete: await service.listReturnedConcrete(q), limit, offset });
}

/**
 * `PATCH /api/returned-concrete/{id}/disposition`, body `{disposition, dispatcher}` (Req 40.6, 37.5, 37.6).
 * 200 with the updated record. A repeat of the same Disposition is allowed. The `returned` event is published after commit.
 */
export async function handleSetDisposition(request: Request, rawId: string): Promise<Response> {
  const id = parseIdParam(rawId, "id");
  const body = await readJsonBody(request);
  const disposition = body.disposition;
  if (typeof disposition !== "string" || !(SETTABLE_DISPOSITIONS as readonly string[]).includes(disposition)) {
    throw badRequest("disposition", `Field disposition is not one of ${SETTABLE_DISPOSITIONS.join(", ")}. Send one of those values.`);
  }
  const dispatcher = readDispatcher(body);
  const services = getServices();
  const repo = requireRepo();
  const result = unwrapResult(await setDisposition({ repo }, { id, disposition, dispatcher }));
  publishAfterCommit(result.events, (e) => services.publishEvents([e]));
  return Response.json(result.record);
}

/**
 * `GET /api/reports/volumes?from&to`: sums per operational day and plant and per operational day and customer, with
 * the Site Demurrage total, both bounds required (Req 40.7, 40.8, 40.10).
 */
export async function handleVolumeReport(request: Request): Promise<Response> {
  const { from, to } = parseDateRange(new URL(request.url).searchParams, { required: true });
  const service = requireReport();
  const report = await service.report(from!, to!);
  return Response.json({ from, to, ...report });
}
