// Handlers behind the ingest routes (Req 14.14, 19.4, 20.1, 20.4-20.9, 21.2, 21.3, 27.8, 27.9).
// Route files stay thin and call these. All frame validation lives in IngestService.
import { MAX_FRAME_LEN } from "../../protocol/constants";
import type { FrameRow } from "../db/agent-repo";
import type { IngestChannel } from "../ingest/ingest-service";
import { badRequest, getServices, parsePaging, unavailable, unwrapResult } from "./route-helpers";

/** Reads the raw request body as frame bytes. An oversized body is a 400 before it is read (Req 3.13). */
export async function readFrameBytes(request: Request): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_FRAME_LEN) {
    throw badRequest("length", `Frame length is outside 31 to ${MAX_FRAME_LEN} bytes. Send a complete frame.`);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_FRAME_LEN) {
    throw badRequest("length", `Frame length is outside 31 to ${MAX_FRAME_LEN} bytes. Send a complete frame.`);
  }
  return bytes;
}

/**
 * `POST /api/frames` and `POST /api/frames/radio`.
 * 200 `{status:"accepted"|"duplicate", frameId}` for both outcomes (Req 19.4, 20.4).
 * On the RADIO channel, a 503 buffers the frame and answers 202 `{buffered:true}` (Req 14.17, 27.9).
 * Frames arriving while earlier ones are buffered queue behind them so order is kept.
 */
export async function handleIngest(request: Request, channel: IngestChannel): Promise<Response> {
  const services = getServices();
  const { ingest, radioBuffer } = services;
  if (!ingest) throw unavailable("The ingest service is not ready. Retry when the server has started.");
  const bytes = await readFrameBytes(request);
  const receivedAt = new Date();

  if (channel === "RADIO" && radioBuffer && radioBuffer.size > 0) {
    radioBuffer.push(bytes, receivedAt);
    return Response.json({ buffered: true }, { status: 202 });
  }

  const result = await ingest.ingest(bytes, channel, receivedAt);
  if (!result.ok && result.status === 503 && channel === "RADIO" && radioBuffer) {
    radioBuffer.push(bytes, receivedAt);
    return Response.json({ buffered: true }, { status: 202 });
  }
  const ok = unwrapResult(result);
  return Response.json({ status: ok.outcome, frameId: ok.frameId });
}

export interface FrameListItem {
  frameId: string;
  channel: FrameRow["channel"];
  callSign: string;
  status: number;
  frameTs: string;
  receivedAt: string;
  dupCount: number;
}

export function toFrameListItem(r: FrameRow): FrameListItem {
  return {
    frameId: r.frameId,
    channel: r.channel,
    callSign: r.callSign,
    status: r.status,
    frameTs: r.frameTs.toISOString(),
    receivedAt: r.receivedAt.toISOString(),
    dupCount: r.dupCount,
  };
}

/** `GET /api/frames?limit&offset`: newest first with Frame ID and Channel (Req 21.2, 21.3). */
export async function handleListFrames(request: Request): Promise<Response> {
  const { limit, offset } = parsePaging(new URL(request.url).searchParams);
  const { repo } = getServices();
  if (!repo) throw unavailable();
  const rows = await repo.listFrames(limit, offset);
  return Response.json({ frames: rows.map(toFrameListItem), limit, offset });
}
