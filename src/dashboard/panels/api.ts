// REST calls of the dashboard panels (Req 8.5, 30.14, 30.15, 30.19). Only the page origin is contacted. `fetch` is
// injected, so Node tests run without a browser. Every call returns a result instead of throwing, so a panel can show
// the failure in place and keep the data it has.
import type { Wire } from "../../server/sync/messages";

export interface ApiSuccess<T> {
  ok: true;
  status: number;
  body: T;
}

export interface ApiFailure {
  ok: false;
  /** HTTP status, or 0 when the server could not be reached. */
  status: number;
  /** Server message, or a message for an unreachable server. */
  message: string;
  /** Request field the server named in a 400 response. */
  field?: string;
}

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

export interface TonnageCorrectionRequest {
  tonnageLogId: number;
  correctionId: string;
  /** New tonnage in integer tenths of a tonne. */
  newTenths: number;
  dispatcher: string;
}

export interface DashboardApi {
  /** `POST /api/alerts/{id}/ack` (Req 8.5, 30.18). */
  acknowledgeAlert(serverAlertId: number): Promise<ApiResult<unknown>>;
  /** `POST /api/tonnage/{id}/corrections` (Req 30.14). 409 for a Correction ID first used on another entry (Req 30.19). */
  correctTonnage(request: TonnageCorrectionRequest): Promise<ApiResult<Wire>>;
  /** `GET /api/tonnage/{id}/audit` (Req 30.15). */
  tonnageAudit(tonnageLogId: number): Promise<ApiResult<{ audit: Wire[] }>>;
}

type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export const UNREACHABLE_MESSAGE = "The server could not be reached. Check the network connection, then retry.";

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

async function call<T>(fetchFn: FetchLike, path: string, init?: { method: string; body?: unknown }): Promise<ApiResult<T>> {
  let res;
  try {
    res = await fetchFn(path, init
      ? { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.body ?? {}) }
      : undefined);
  } catch {
    return { ok: false, status: 0, message: UNREACHABLE_MESSAGE };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.ok) return { ok: true, status: res.status, body: body as T };
  const message = isObj(body) && typeof body.error === "string"
    ? body.error
    : `The server answered ${res.status}. Retry, then check the server log.`;
  const field = isObj(body) && typeof body.field === "string" ? body.field : undefined;
  return { ok: false, status: res.status, message, ...(field ? { field } : {}) };
}

/** Api backed by `fetch`. */
export function createDashboardApi(fetchFn: FetchLike = (input, init) => fetch(input, init)): DashboardApi {
  return {
    acknowledgeAlert: (id) => call(fetchFn, `/api/alerts/${id}/ack`, { method: "POST" }),
    correctTonnage: (r) =>
      call(fetchFn, `/api/tonnage/${r.tonnageLogId}/corrections`, {
        method: "POST",
        body: { correctionId: r.correctionId, newTenths: r.newTenths, dispatcher: r.dispatcher },
      }),
    tonnageAudit: (id) => call(fetchFn, `/api/tonnage/${id}/audit`),
  };
}

let shared: DashboardApi | null = null;

/** The api the slots use. Created on first use, so importing this module needs no browser. */
export function defaultDashboardApi(): DashboardApi {
  return (shared ??= createDashboardApi());
}
