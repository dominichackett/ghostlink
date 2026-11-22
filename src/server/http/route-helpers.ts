// Shared helpers for REST route handlers (Req 21.7, 21.8, 28.12, 34.9).
// Parse and validate query parameters at the trust boundary, map failures to
// 400 (naming the field), 404, 409 and 503, and wrap a handler so every error
// leaves as a JSON `{ error, field? }` body.
import { getServices } from "../container";
import { defaultIsConnectionError } from "../ingest/radio-buffer";
import { terms } from "../../copy/terms";

export { getServices };

export type ApiErrorStatus = 400 | 404 | 409 | 500 | 503;

/** Thrown by parsers and handlers. `withRoute` turns it into a JSON response. */
export class ApiError extends Error {
  constructor(
    readonly status: ApiErrorStatus,
    message: string,
    /** Offending field, set for a 400 (Req 34.9). */
    readonly field?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const badRequest = (field: string, message: string): ApiError => new ApiError(400, message, field);
export const notFound = (message: string): ApiError => new ApiError(404, message);
export const conflict = (message: string): ApiError => new ApiError(409, message);
export const unavailable = (
  message = "The database is unavailable. Retry when the server reconnects.",
): ApiError => new ApiError(503, message);

export interface ErrorBody {
  error: string;
  field?: string;
}

export function errorResponse(status: number, error: string, field?: string): Response {
  const body: ErrorBody = field === undefined ? { error } : { error, field };
  return Response.json(body, { status });
}

/** Maps any thrown value to a response. MySQL connection failures become 503 (Req 21.8, 28.12). */
export function toErrorResponse(err: unknown): Response {
  if (err instanceof ApiError) return errorResponse(err.status, err.message, err.field);
  if (defaultIsConnectionError(err)) return errorResponse(503, unavailable().message);
  return errorResponse(500, "The request failed on the server. Retry, then check the server log.");
}

type Handler<Ctx> = (request: Request, ctx: Ctx) => Response | Promise<Response>;

/** Wraps a route handler so thrown errors become JSON error responses. */
export function withRoute<Ctx = unknown>(handler: Handler<Ctx>): Handler<Ctx> {
  return async (request, ctx) => {
    try {
      return await handler(request, ctx);
    } catch (err) {
      return toErrorResponse(err);
    }
  };
}

// Query parameters

export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 1000;

type Params = URLSearchParams | Pick<URLSearchParams, "get">;

/** Returns the trimmed value, or undefined when the parameter is absent or blank. */
export function optionalParam(params: Params, field: string): string | undefined {
  const raw = params.get(field);
  if (raw === null) return undefined;
  const value = raw.trim();
  return value === "" ? undefined : value;
}

export function requiredParam(params: Params, field: string): string {
  const value = optionalParam(params, field);
  if (value === undefined) {
    throw badRequest(field, `Query parameter ${field} is missing. Send ${field} with the request.`);
  }
  return value;
}

/** Required call sign parameter. Frames carry 8 printable ASCII bytes (Req 3.1), so only that structure is checked. */
export function requiredCallSign(params: Params, field = "callSign"): string {
  const value = requiredParam(params, field);
  if (!/^[\x21-\x7E]{1,8}$/.test(value)) {
    throw badRequest(field, `Query parameter ${field} is not a ${terms.callSign} of 1 to 8 printable characters. Send the ${terms.callSign} without spaces.`);
  }
  return value;
}

function parseNonNegativeInt(value: string, field: string, min: number, max: number): number {
  if (!/^\d{1,9}$/.test(value)) {
    throw badRequest(field, `Query parameter ${field} is not a whole number from ${min} to ${max}. Send an integer in that range.`);
  }
  const n = Number(value);
  if (n < min || n > max) {
    throw badRequest(field, `Query parameter ${field} is ${n}, outside ${min} to ${max}. Send an integer in that range.`);
  }
  return n;
}

export interface Paging {
  limit: number;
  offset: number;
}

export interface PagingOptions {
  defaultLimit?: number;
  maxLimit?: number;
}

/** `limit` (1 to maxLimit, default 100) and `offset` (0 or more, default 0) (Req 21.3). */
export function parsePaging(params: Params, opts: PagingOptions = {}): Paging {
  const max = opts.maxLimit ?? MAX_LIMIT;
  const rawLimit = optionalParam(params, "limit");
  const rawOffset = optionalParam(params, "offset");
  return {
    limit: rawLimit === undefined ? Math.min(opts.defaultLimit ?? DEFAULT_LIMIT, max) : parseNonNegativeInt(rawLimit, "limit", 1, max),
    offset: rawOffset === undefined ? 0 : parseNonNegativeInt(rawOffset, "offset", 0, 2_000_000_000),
  };
}

const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

/**
 * Parses an ISO 8601 UTC date-time such as `2025-03-01T00:00:00Z` or
 * `2025-03-01T00:00:00.250Z`. Offsets other than `Z` and impossible calendar
 * values (30 February, hour 24) are rejected.
 */
export function parseIsoUtc(value: string, field: string): Date {
  const m = ISO_UTC.exec(value);
  const bad = () =>
    badRequest(field, `Query parameter ${field} is not an ISO 8601 UTC time. Send a time such as 2025-03-01T00:00:00Z.`);
  if (!m) throw bad();
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const ms = m[7] === undefined ? 0 : Number(m[7].padEnd(3, "0"));
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms));
  if (
    date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d ||
    date.getUTCHours() !== h || date.getUTCMinutes() !== mi || date.getUTCSeconds() !== s
  ) {
    throw bad();
  }
  return date;
}

export interface DateRange {
  from?: Date;
  to?: Date;
}

export interface DateRangeOptions {
  /** Require both bounds (`GET /api/reports`, Req 21.4). Default false. */
  required?: boolean;
}

/** Inclusive `from` and `to` bounds. `from` later than `to` is a 400 naming `from` (Req 21.7, 28.12, 34.9). */
export function parseDateRange(params: Params, opts: DateRangeOptions = {}): DateRange {
  const rawFrom = opts.required ? requiredParam(params, "from") : optionalParam(params, "from");
  const rawTo = opts.required ? requiredParam(params, "to") : optionalParam(params, "to");
  const from = rawFrom === undefined ? undefined : parseIsoUtc(rawFrom, "from");
  const to = rawTo === undefined ? undefined : parseIsoUtc(rawTo, "to");
  if (from && to && from.getTime() > to.getTime()) {
    throw badRequest("from", "Query parameter from is later than to. Send a from time at or before the to time.");
  }
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
}

/** Parses a path id such as a ticket or tonnage entry id. Malformed is a 400 naming the field. */
export function parseIdParam(value: string, field: string): number {
  if (!/^\d{1,15}$/.test(value) || Number(value) < 1) {
    throw badRequest(field, `Path parameter ${field} is not a positive whole number. Send the id as digits.`);
  }
  return Number(value);
}

/** Reads a JSON object body. A missing, malformed or non-object body is a 400 naming `body`. */
export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw badRequest("body", "Request body is not valid JSON. Send a JSON object.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw badRequest("body", "Request body is not a JSON object. Send a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

// Service result mapping

/** Any service failure shape: `{ ok:false, status, message|error, field? }` or `{ ok:false, kind, message, field? }`. */
export interface ServiceFailure {
  ok: false;
  status?: number;
  kind?: "invalid" | "not_found" | "conflict";
  field?: string;
  message?: string;
  error?: string;
}

const KIND_STATUS = { invalid: 400, not_found: 404, conflict: 409 } as const;

/**
 * Maps a failed service result to an ApiError: ingest (`status`, `error`),
 * tonnage correction (`kind` invalid or not_found), volume correction and
 * disposition (`status`, `message`).
 */
export function failureToApiError(result: ServiceFailure): ApiError {
  const raw = result.status ?? (result.kind ? KIND_STATUS[result.kind] : 500);
  const status: ApiErrorStatus = raw === 400 || raw === 404 || raw === 409 || raw === 503 ? raw : 500;
  const message = result.message ?? result.error ?? "The request failed on the server. Retry, then check the server log.";
  return new ApiError(status, message, status === 400 ? result.field : undefined);
}

/** Returns the success result or throws the mapped ApiError. Narrows the union for the caller. */
export function unwrapResult<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (result.ok) return result as Extract<T, { ok: true }>;
  throw failureToApiError(result as unknown as ServiceFailure);
}

/**
 * Publishes events only after the transaction has committed (design: broadcast after commit).
 * A publish failure is swallowed so it cannot turn a committed write into an error response.
 */
export function publishAfterCommit<E>(events: readonly E[], publish: (event: E) => void): void {
  for (const event of events) {
    try {
      publish(event);
    } catch {
      // Broadcast is best effort. The write is already committed.
    }
  }
}
