// Handlers behind the ticket routes, the Driver App ticket SSE stream and the pending poll (Req 31, 32.3, 32.4, 34).
// Route files stay thin and call these. Times are ISO 8601 UTC and volumes are integer tenths of m³ in responses.
// The ticket body on create and update carries `volumeM3` in m³ with one decimal, as the dashboard form does.
import type { PourRecord, TicketRow, TicketStatus } from "../db/agent-repo";
import type { TicketInput } from "../tickets/ticket-validation";
import { SSE_HEARTBEAT_MS } from "../sync/transport";
import {
  badRequest, getServices, optionalParam, parseDateRange, parseIdParam, parsePaging,
  readJsonBody, requiredCallSign, unavailable, unwrapResult,
} from "./route-helpers";

function requireTickets() {
  const { tickets, repo } = getServices();
  if (!tickets || !repo) throw unavailable();
  return { tickets, repo };
}

/** Ticket Status as the REST API accepts it: the stored enum or the display form `ARRIVED/POURING`. */
const STATUS_FILTER: Record<string, TicketStatus> = {
  CREATED: "CREATED", SENT: "SENT", ACKNOWLEDGED: "ACKNOWLEDGED", "ARRIVED/POURING": "ARRIVED_POURING",
  ARRIVED_POURING: "ARRIVED_POURING", COMPLETED: "COMPLETED", CANCELLED: "CANCELLED",
};

function unwrapTicket<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  return unwrapResult(result);
}

/** Rejects a call sign that is not provisioned before a stream or poll opens (Req 13.1, 32.3). */
function requireProvisionedCallSign(params: URLSearchParams): string {
  const callSign = requiredCallSign(params);
  if (!getServices().config.get().callSigns[callSign]) {
    throw badRequest("callSign", `Call sign ${callSign} is not provisioned. Send a call sign from the system configuration.`);
  }
  return callSign;
}

function pourSummary(p: PourRecord | undefined) {
  return p
    ? { orderedTenths: p.orderedTenths, pouredTenths: p.pouredTenths, returnedTenths: p.returnedTenths, reasonCode: p.reasonCode }
    : null;
}

/** `POST /api/tickets`: 201 with the stored revision 1 (Req 34.1). 400 names the field, 409 for an ID in use. */
export async function handleCreateTicket(request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const { tickets } = requireTickets();
  const ticket = unwrapTicket(await tickets.create(body as unknown as TicketInput)).value;
  return Response.json(ticket, { status: 201 });
}

/** `GET /api/tickets?status&callSign&from&to&limit&offset`: latest revisions by batch time descending (Req 34.4, 34.5). */
export async function handleListTickets(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const rawStatus = optionalParam(params, "status");
  let status: TicketStatus | undefined;
  if (rawStatus !== undefined) {
    status = STATUS_FILTER[rawStatus];
    if (!status) {
      throw badRequest("status", `Query parameter status is not one of ${Object.keys(STATUS_FILTER).filter((k) => k !== "ARRIVED_POURING").join(", ")}. Send one of those values.`);
    }
  }
  const callSign = optionalParam(params, "callSign");
  if (callSign !== undefined && !/^[\x21-\x7E]{1,8}$/.test(callSign)) {
    throw badRequest("callSign", "Query parameter callSign is not a call sign of 1 to 8 printable characters. Send the call sign without spaces.");
  }
  const { from, to } = parseDateRange(params);
  const { limit, offset } = parsePaging(params);
  const { tickets, repo } = requireTickets();

  const rows = (await tickets.list())
    .filter((t) =>
      (status === undefined || t.ticketStatus === status) &&
      (callSign === undefined || t.callSign === callSign) &&
      (from === undefined || t.batchTime.getTime() >= from.getTime()) &&
      (to === undefined || t.batchTime.getTime() <= to.getTime()))
    .sort((a, b) => b.batchTime.getTime() - a.batchTime.getTime() || b.ticketId - a.ticketId);
  const page = rows.slice(offset, offset + limit);
  const out = [];
  for (const t of page) out.push({ ...t, pour: pourSummary(await repo.getPour(t.ticketId)) });
  return Response.json({ tickets: out, limit, offset });
}

/** `GET /api/tickets/{ticketId}`: latest revision, history, attempts and the Pour Record when one exists (Req 34.6). */
export async function handleGetTicket(rawTicketId: string): Promise<Response> {
  const ticketId = parseIdParam(rawTicketId, "ticketId");
  const { tickets, repo } = requireTickets();
  const detail = unwrapTicket(await tickets.get(ticketId)).value;
  const pour = (await repo.getPour(ticketId)) ?? null;
  return Response.json({ ...detail, pour });
}

/** `PUT /api/tickets/{ticketId}`: stores a new revision, 200 (Req 34.2). */
export async function handleUpdateTicket(request: Request, rawTicketId: string): Promise<Response> {
  const ticketId = parseIdParam(rawTicketId, "ticketId");
  const body = await readJsonBody(request);
  const { tickets } = requireTickets();
  const { ticketId: _ignored, ...input } = body;
  void _ignored;
  return Response.json(unwrapTicket(await tickets.update(ticketId, input as unknown as Omit<TicketInput, "ticketId">)).value);
}

/** `POST /api/tickets/{ticketId}/cancel`: stores a cancellation revision, 200 (Req 34.3). */
export async function handleCancelTicket(rawTicketId: string): Promise<Response> {
  const ticketId = parseIdParam(rawTicketId, "ticketId");
  const { tickets } = requireTickets();
  return Response.json(unwrapTicket(await tickets.cancel(ticketId)).value);
}

/** `POST /api/tickets/{ticketId}/resend`: 202 for an `UNDELIVERED` ticket, 404 unknown, 409 otherwise (Req 34.7). */
export async function handleResendTicket(rawTicketId: string): Promise<Response> {
  const ticketId = parseIdParam(rawTicketId, "ticketId");
  const { downlink } = getServices();
  if (!downlink) throw unavailable();
  return Response.json(unwrapTicket(await downlink.resend(ticketId)).value, { status: 202 });
}

/** `PATCH /api/tickets/{ticketId}/status`, body `{status:"ARRIVED/POURING"|"COMPLETED"}` (Req 34.8). */
export async function handleTicketStatus(request: Request, rawTicketId: string): Promise<Response> {
  const ticketId = parseIdParam(rawTicketId, "ticketId");
  const body = await readJsonBody(request);
  const status = body.status;
  if (status !== "ARRIVED/POURING" && status !== "COMPLETED") {
    throw badRequest("status", "Field status is not ARRIVED/POURING or COMPLETED. Send one of those values.");
  }
  const { tickets } = requireTickets();
  const result = status === "COMPLETED" ? await tickets.markCompleted(ticketId) : await tickets.markArrived(ticketId);
  return Response.json(unwrapTicket(result).value);
}

/** Latest revisions of the call sign in `PENDING` or `UNDELIVERED`, ascending by Ticket ID (Req 32.3, 32.4). */
async function pendingFor(callSign: string): Promise<TicketRow[]> {
  const { tickets } = requireTickets();
  return (await tickets.list()).filter(
    (t) => t.callSign === callSign && (t.deliveryState === "PENDING" || t.deliveryState === "UNDELIVERED"),
  );
}

/**
 * `GET /api/tickets/pending?callSign`: the pending set as `{tickets:[...]}`, each the complete ticket row.
 * Records Driver Presence (Req 32.4). The push queue is drained because this response carries the same tickets.
 */
export async function handlePendingTickets(request: Request): Promise<Response> {
  const callSign = requireProvisionedCallSign(new URL(request.url).searchParams);
  const services = getServices();
  const { ticketPush, sync } = services;
  if (!ticketPush || !sync) throw unavailable();
  sync.recordPoll(callSign);
  ticketPush.take(callSign);
  return Response.json({ tickets: await pendingFor(callSign) });
}

export interface TicketStreamOptions {
  signal?: AbortSignal;
  heartbeatMs?: number;
}

/**
 * `GET /api/tickets/stream?callSign`: SSE. Sends `retry: 5000`, then one `data: <ticket json>` message per latest
 * `PENDING` or `UNDELIVERED` revision, then each ticket pushed for the call sign (Req 32.2, 32.3). A 15 s comment
 * keeps the connection open. Driver Presence is held through `openPresence` until the stream closes (Req 32.4).
 */
export async function handleTicketStream(request: Request, opts: TicketStreamOptions = {}): Promise<Response> {
  const callSign = requireProvisionedCallSign(new URL(request.url).searchParams);
  const { ticketPush, sync, config } = getServices();
  if (!ticketPush || !sync) throw unavailable();
  const signal = opts.signal ?? request.signal;

  const encoder = new TextEncoder();
  let closed = false;
  let ready = false;
  const buffered: TicketRow[] = [];
  const sent = new Map<number, number>(); // ticketId to highest revision written
  let write: (text: string) => void = () => undefined;
  const emit = (t: TicketRow) => {
    if ((sent.get(t.ticketId) ?? 0) > t.revision) return;
    sent.set(t.ticketId, t.revision);
    write(`data: ${JSON.stringify(t)}\n\n`);
  };

  // Subscribe first so a push during the snapshot is not lost, then drain the queue and read the snapshot.
  const unsubscribe = ticketPush.subscribe(callSign, (t) => (ready ? emit(t) : void buffered.push(t)));
  let initial: TicketRow[];
  try {
    ticketPush.take(callSign);
    initial = await pendingFor(callSign);
  } catch (e) {
    unsubscribe();
    throw e;
  }

  let closePresence: (() => void) | undefined;
  let unsubscribeConfig: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (timer !== undefined) clearInterval(timer);
    unsubscribe();
    unsubscribeConfig?.();
    closePresence?.();
    try {
      controllerRef?.close();
    } catch {
      // Already closed.
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      write = (text) => {
        if (closed) throw new Error("Stream is closed.");
        controller.enqueue(encoder.encode(text));
      };
      closePresence = sync.openPresence(callSign);
      write("retry: 5000\n\n");
      for (const t of initial) emit(t);
      ready = true;
      for (const t of buffered.splice(0)) emit(t);
      // A named `config` event tells the Driver App to refetch `/api/config` (ghostlink-admin-maps Req 13.10). It is not
      // a default `message` event, so the ticket handler of the client never sees it.
      unsubscribeConfig = config?.subscribe((change) => {
        try {
          write(`event: config\ndata: ${JSON.stringify({ version: change.version })}\n\n`);
        } catch {
          cleanup();
        }
      });
      timer = setInterval(() => {
        try {
          write(": keep-alive\n\n");
        } catch {
          cleanup();
        }
      }, opts.heartbeatMs ?? SSE_HEARTBEAT_MS);
      timer.unref?.();
      if (signal?.aborted) cleanup();
      else signal?.addEventListener("abort", cleanup, { once: true });
    },
    cancel: cleanup,
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
