// The two headers that `server.ts` sets from the socket after deleting any value the client sent
// (ghostlink-admin-maps Req 9.4, 9.21). Node lower-cases incoming header names.
import type { IncomingMessage } from "node:http";
import type { TLSSocket } from "node:tls";

export const REMOTE_ADDR_HEADER = "x-ghostlink-remote-addr";
export const HTTPS_HEADER = "x-ghostlink-https";

/**
 * Deletes both internal headers a client may have sent, then sets them from the socket: the peer address and
 * `1` or `0` for a TLS socket. The Admin API trusts these for the audit address and the cookie `Secure` flag.
 */
export function stampTrustedHeaders(req: Pick<IncomingMessage, "headers" | "socket">): void {
  delete req.headers[REMOTE_ADDR_HEADER];
  delete req.headers[HTTPS_HEADER];
  req.headers[REMOTE_ADDR_HEADER] = req.socket.remoteAddress ?? "";
  req.headers[HTTPS_HEADER] = (req.socket as Partial<TLSSocket>).encrypted ? "1" : "0";
}
