// REST calls of the dashboard panels (Req 8.5, 30.14, 30.15, 30.19). Only the page origin is contacted. `fetch` is
// injected, so Node tests run without a browser. Every call returns a result instead of throwing, so a panel can show
// the failure in place and keep the data it has.
import type { Wire } from "../../server/sync/messages";
import type { TicketInput } from "../../server/tickets/ticket-validation";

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
  /** New haul volume in integer tenths of a cubic yard. */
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

export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export const UNREACHABLE_MESSAGE = "The server could not be reached. Check the network connection, then retry.";

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export async function call<T>(fetchFn: FetchLike, path: string, init?: { method: string; body?: unknown }): Promise<ApiResult<T>> {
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

export interface VolumeCorrectionRequest {
  ticketId: number;
  correctionId: string;
  /** New Volume Poured and Volume Returned in m³ with one decimal (the wire unit of the route). */
  newPoured: number;
  newReturned: number;
  /** Return Reason Code, `0` for NONE. */
  reasonCode: number;
  dispatcher: string;
}

/** Volume correction route of task 11.7 (Req 38.1-38.7). The success body is the Pour Record. */
export interface VolumeApi {
  /** `POST /api/pours/{ticketId}/corrections`. 400 names the field, 404 for an unknown ticket, 409 for a Correction ID used elsewhere. */
  correctVolume(request: VolumeCorrectionRequest): Promise<ApiResult<Wire>>;
}

export function createVolumeApi(fetchFn: FetchLike = (input, init) => fetch(input, init)): VolumeApi {
  return {
    correctVolume: (r) =>
      call(fetchFn, `/api/pours/${r.ticketId}/corrections`, {
        method: "POST",
        body: {
          correctionId: r.correctionId, newPoured: r.newPoured, newReturned: r.newReturned,
          reasonCode: r.reasonCode, dispatcher: r.dispatcher,
        },
      }),
  };
}

let sharedVolume: VolumeApi | null = null;

/** The volume api the correction dialog uses. */
export function defaultVolumeApi(): VolumeApi {
  return (sharedVolume ??= createVolumeApi());
}

/** Ticket REST routes of task 14.5 (Req 31, 34). Every success body is the stored ticket row. */
export interface TicketApi {
  /** `POST /api/tickets`: 201 with revision 1. 400 names the field, 409 for a Ticket ID in use. */
  createTicket(input: TicketInput): Promise<ApiResult<Wire>>;
  /** `PUT /api/tickets/{id}`: stores a new revision (Req 31.9). */
  updateTicket(ticketId: number, input: Omit<TicketInput, "ticketId">): Promise<ApiResult<Wire>>;
  /** `POST /api/tickets/{id}/cancel` (Req 31.10). */
  cancelTicket(ticketId: number): Promise<ApiResult<Wire>>;
  /** `POST /api/tickets/{id}/resend`: 202 for an `UNDELIVERED` ticket (Req 31.14). */
  resendTicket(ticketId: number): Promise<ApiResult<Wire>>;
  /** `PATCH /api/tickets/{id}/status` (Req 31.7, 31.8). */
  setTicketStatus(ticketId: number, status: "ARRIVED/POURING" | "COMPLETED"): Promise<ApiResult<Wire>>;
}

export function createTicketApi(fetchFn: FetchLike = (input, init) => fetch(input, init)): TicketApi {
  return {
    createTicket: (input) => call(fetchFn, "/api/tickets", { method: "POST", body: input }),
    updateTicket: (id, input) => call(fetchFn, `/api/tickets/${id}`, { method: "PUT", body: input }),
    cancelTicket: (id) => call(fetchFn, `/api/tickets/${id}/cancel`, { method: "POST" }),
    resendTicket: (id) => call(fetchFn, `/api/tickets/${id}/resend`, { method: "POST" }),
    setTicketStatus: (id, status) => call(fetchFn, `/api/tickets/${id}/status`, { method: "PATCH", body: { status } }),
  };
}

let sharedTickets: TicketApi | null = null;

/** The ticket api the ticket panel and form use. */
export function defaultTicketApi(): TicketApi {
  return (sharedTickets ??= createTicketApi());
}

/** Read routes of the ticket detail: `GET /api/tickets/{id}` (task 14.5) and `GET /api/pours/{id}/audit` (task 11.7). */
export interface TicketDetailApi {
  /** Latest revision, every revision, every delivery attempt and the Pour Record (Req 34.6). 404 for an unknown ticket. */
  ticketDetail(ticketId: number): Promise<ApiResult<Wire>>;
  /** Volume Audit Entries, ascending time (Req 38.8, 40.3). */
  volumeAudit(ticketId: number): Promise<ApiResult<{ audit: Wire[] }>>;
}

export function createTicketDetailApi(fetchFn: FetchLike = (input, init) => fetch(input, init)): TicketDetailApi {
  return {
    ticketDetail: (id) => call(fetchFn, `/api/tickets/${id}`),
    volumeAudit: (id) => call(fetchFn, `/api/pours/${id}/audit`),
  };
}

let sharedDetail: TicketDetailApi | null = null;

/** The api the ticket detail uses. */
export function defaultTicketDetailApi(): TicketDetailApi {
  return (sharedDetail ??= createTicketDetailApi());
}

export interface DispositionRequest {
  /** Id of the Returned Concrete Record. */
  id: number;
  disposition: "REUSED" | "WASTED" | "CREDITED";
  dispatcher: string;
}

/** Disposition route of task 11.7 (Req 37.5, 37.6). The success body is the updated Returned Concrete Record. */
export interface ReturnedApi {
  /** `PATCH /api/returned-concrete/{id}/disposition`. 400 names the field, 404 for an unknown record. */
  setDisposition(request: DispositionRequest): Promise<ApiResult<Wire>>;
}

export function createReturnedApi(fetchFn: FetchLike = (input, init) => fetch(input, init)): ReturnedApi {
  return {
    setDisposition: (r) =>
      call(fetchFn, `/api/returned-concrete/${r.id}/disposition`, {
        method: "PATCH",
        body: { disposition: r.disposition, dispatcher: r.dispatcher },
      }),
  };
}

let sharedReturned: ReturnedApi | null = null;

/** The api the RETURNED tab uses. */
export function defaultReturnedApi(): ReturnedApi {
  return (sharedReturned ??= createReturnedApi());
}
