/**
 * Thin transport adapters for the SyncHub (task 12.2; Req 7.1, 7.2, 7.3, 7.4, 32.8).
 * `bindSocket` wraps a `ws` socket, `createSseResponse` wraps a streaming HTTP response, and
 * `handleTransmitStation` serves `PUT /api/transmit-station`. They depend on small interfaces only,
 * so tests drive them with fakes.
 */
import { badRequest, notFound, readJsonBody } from "../http/route-helpers";
import { parseClientMessage } from "./messages";
import type { ServerMessage } from "./messages";
import type { SyncHub, SyncSession } from "./sync-hub";

/** Largest inbound client message accepted, in bytes. Client messages are small JSON objects. */
export const MAX_CLIENT_MESSAGE_BYTES = 8 * 1024;
/** SSE comment line interval. Keeps proxies open and surfaces dead connections as failed writes. */
export const SSE_HEARTBEAT_MS = 15_000;

/** The part of a `ws` WebSocket the adapter uses. */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  on(event: "message", listener: (data: unknown) => void): unknown;
  on(event: "close" | "error", listener: () => void): unknown;
}

const WS_OPEN = 1;

/** Decodes a `ws` message payload (string, Buffer, ArrayBuffer or Buffer[]) into text, or undefined if too large. */
export function messageToText(data: unknown): string | undefined {
  let buf: Uint8Array | undefined;
  if (typeof data === "string") buf = new TextEncoder().encode(data);
  else if (data instanceof Uint8Array) buf = data;
  else if (data instanceof ArrayBuffer) buf = new Uint8Array(data);
  else if (Array.isArray(data) && data.every((d) => d instanceof Uint8Array)) buf = Buffer.concat(data as Uint8Array[]);
  if (!buf || buf.byteLength > MAX_CLIENT_MESSAGE_BYTES) return undefined;
  return new TextDecoder().decode(buf);
}

/** Parses and validates one inbound text message and passes it to the session. Malformed input is dropped. */
export function receiveText(session: Pick<SyncSession, "receive">, text: string | undefined): boolean {
  if (text === undefined) return false;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return false;
  }
  const message = parseClientMessage(raw);
  if (!message) return false;
  session.receive(message);
  return true;
}

/** Attaches a `ws` socket to the hub: sends hello and snapshot, forwards valid messages, detaches on close (Req 7.1, 7.2). */
export function bindSocket(hub: SyncHub, socket: SocketLike): Promise<SyncSession> {
  let session: SyncSession | undefined;
  let closed = false;
  const pending: string[] = [];
  const detach = () => {
    closed = true;
    session?.detach();
  };
  socket.on("error", () => undefined);
  socket.on("close", detach);
  socket.on("message", (data) => {
    const text = messageToText(data);
    if (text === undefined) return;
    if (session) receiveText(session, text);
    else if (pending.length < 16) pending.push(text);
  });
  return hub
    .attach({
      send: (m: ServerMessage) => {
        if (socket.readyState !== WS_OPEN) throw new Error("Socket is not open.");
        socket.send(JSON.stringify(m));
      },
      close: () => socket.close(),
    })
    .then((s) => {
      session = s;
      if (closed) s.detach();
      else for (const text of pending.splice(0)) receiveText(s, text);
      return s;
    });
}

export interface SseOptions {
  /** Aborted when the HTTP client disconnects. */
  signal?: AbortSignal;
  heartbeatMs?: number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

/** SSE fallback for `/ws` with the same hello, snapshot and messages (Req 7.4). Cleans up on cancel or abort. */
export function createSseResponse(hub: SyncHub, opts: SseOptions = {}): Response {
  const encoder = new TextEncoder();
  const setTimer = opts.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearTimer = opts.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
  let session: SyncSession | undefined;
  let timer: unknown;
  let closed = false;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (timer !== undefined) clearTimer(timer);
    session?.detach();
    try {
      controllerRef?.close();
    } catch {
      // Already closed.
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      const write = (text: string) => {
        if (closed) throw new Error("Stream is closed.");
        controller.enqueue(encoder.encode(text));
      };
      write("retry: 5000\n\n");
      timer = setTimer(() => {
        try {
          write(": keep-alive\n\n");
        } catch {
          cleanup();
        }
      }, opts.heartbeatMs ?? SSE_HEARTBEAT_MS);
      (timer as { unref?: () => void } | undefined)?.unref?.();
      hub
        .attach({
          send: (m) => write(`data: ${JSON.stringify(m)}\n\n`),
          close: cleanup,
        })
        .then((s) => {
          session = s;
          if (closed) s.detach();
        })
        .catch(cleanup);
      if (opts.signal?.aborted) cleanup();
      else opts.signal?.addEventListener("abort", cleanup, { once: true });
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

/** Parses and validates the `PUT /api/transmit-station` body. */
export function parseTransmitStationBody(body: Record<string, unknown>): { sessionId: string; enabled: boolean } {
  const { sessionId, enabled } = body;
  if (typeof sessionId !== "string" || sessionId.length < 1 || sessionId.length > 64) {
    throw badRequest("sessionId", "Field sessionId is missing or invalid. Send the sessionId from the hello message.");
  }
  if (typeof enabled !== "boolean") {
    throw badRequest("enabled", "Field enabled is missing or not true or false. Send enabled as a boolean.");
  }
  return { sessionId, enabled };
}

/** Enables or disables the calling dashboard session as the Transmit Station (Req 32.8). */
export async function handleTransmitStation(request: Request, hub: SyncHub): Promise<Response> {
  const { sessionId, enabled } = parseTransmitStationBody(await readJsonBody(request));
  if (enabled) {
    if (!hub.enableStation(sessionId)) {
      throw notFound(`Session ${sessionId} is not connected. Reconnect the dashboard and retry.`);
    }
  } else {
    hub.disableStation(sessionId);
  }
  return Response.json({ sessionId, enabled: hub.getStation()?.sessionId === sessionId });
}
