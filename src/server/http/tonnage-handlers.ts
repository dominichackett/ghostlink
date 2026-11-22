// Handlers behind the tonnage correction routes (Req 30.9, 30.14-30.16).
// Route files stay thin and call these. Validation of the bounds and the Correction ID lives in `applyCorrection`.
import { applyCorrection, listTonnageAudit } from "../agent/corrections";
import {
  badRequest, getServices, notFound, parseIdParam, publishAfterCommit, readJsonBody, unavailable, unwrapResult,
} from "./route-helpers";

function requireRepo() {
  const { repo } = getServices();
  if (!repo) throw unavailable();
  return repo;
}

/** Wire tonnage is tonnes with at most one decimal (`newTonnage`, design REST table). `newTenths` (integer) is also accepted. */
function readNewTenths(body: Record<string, unknown>): number {
  if (body.newTonnage !== undefined) {
    const t = body.newTonnage;
    const tenths = typeof t === "number" ? Math.round(t * 10) : NaN;
    if (!Number.isFinite(tenths) || Math.abs(tenths / 10 - (t as number)) > 1e-9 || tenths < 0) {
      throw badRequest("newTonnage", "Field newTonnage is not a tonnage in multiples of 0.1 t. Send a number such as 18.5.");
    }
    return tenths;
  }
  if (body.newTenths !== undefined) {
    const n = body.newTenths;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) {
      throw badRequest("newTenths", "Field newTenths is not a whole number of tenths of a tonne. Send an integer such as 185.");
    }
    return n;
  }
  throw badRequest("newTonnage", "Field newTonnage is missing. Send the corrected tonnage in tonnes.");
}

/**
 * `POST /api/tonnage/{id}/corrections`, body `{correctionId, newTonnage, dispatcher}` (Req 30.14).
 * 200 with the updated entry for `applied`, `unchanged` and `replayed`. Events are published after commit, and only
 * an `applied` correction has any (Req 30.13). 404 for a missing entry and 503 without MySQL (Req 30.16).
 */
export async function handleTonnageCorrection(request: Request, rawId: string): Promise<Response> {
  const id = parseIdParam(rawId, "id");
  const body = await readJsonBody(request);
  const correctionId = body.correctionId;
  if (typeof correctionId !== "string" || correctionId.length < 1 || correctionId.length > 36) {
    throw badRequest("correctionId", "Field correctionId is not 1 to 36 characters. Send the Correction ID from the dialog.");
  }
  const dispatcher = body.dispatcher;
  if (typeof dispatcher !== "string" || dispatcher.length < 1 || dispatcher.length > 64) {
    throw badRequest("dispatcher", "Field dispatcher is not 1 to 64 characters. Send the dispatcher name.");
  }
  const newTenths = readNewTenths(body);

  const services = getServices();
  const repo = requireRepo();
  const raw = await applyCorrection({ repo, config: services.config }, { correctionId, tonnageLogId: id, newTenths, dispatcher });
  // The service names the field `newTenths`. Name the wire field the client sent.
  if (!raw.ok && raw.kind === "invalid" && raw.field === "newTenths" && body.newTonnage !== undefined) {
    throw badRequest("newTonnage", raw.message);
  }
  const result = unwrapResult(raw);
  publishAfterCommit(result.events, (e) => services.publishEvents([e]));
  return Response.json(result.snapshot.entry);
}

/** `GET /api/tonnage/{id}/audit`: Tonnage Audit Entries in ascending time order (Req 30.15, 30.16). */
export async function handleTonnageAudit(rawId: string): Promise<Response> {
  const id = parseIdParam(rawId, "id");
  const repo = requireRepo();
  if (!(await repo.getTonnageLog(id))) throw notFound(`Tonnage entry ${id} was not found. Check the entry id.`);
  const rows = await listTonnageAudit(repo, id);
  return Response.json({
    audit: rows.map((r) => ({
      id: r.id, correctionId: r.correctionId, tonnageLogId: r.tonnageLogId, dispatcher: r.dispatcher,
      correctedAt: r.correctedAt, oldTenths: r.oldTenths, newTenths: r.newTenths,
    })),
  });
}
