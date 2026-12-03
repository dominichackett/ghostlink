// The internal headers that `server.ts` sets after deleting any value the client sent (ghostlink-admin-maps Req 9.4,
// 9.15, 9.21). Node lower-cases incoming header names. Behind a trusted TLS proxy or tunnel the scheme, host and
// client address come from the forwarded headers (proxy-origin-check Req 2.1-2.4). Otherwise they come from the socket.
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import type { TLSSocket } from "node:tls";

export const REMOTE_ADDR_HEADER = "x-ghostlink-remote-addr";
export const HTTPS_HEADER = "x-ghostlink-https";
/** The host the browser used, set only for a trusted proxy peer. `requireSameOrigin` prefers it over `Host`. */
export const HOST_HEADER = "x-ghostlink-host";

/** Reports whether a socket or forwarded address is a trusted proxy. */
export interface TrustedProxies {
  has(address: string): boolean;
  /** Number of accepted entries. 0 means forwarded headers are ignored. */
  readonly size: number;
}

/** The default: no proxy is trusted, so behaviour is socket-only as before (proxy-origin-check Req 3.1). */
export const NO_PROXIES: TrustedProxies = { has: () => false, size: 0 };

/** Lower-cases, drops an IPv6 zone and turns an IPv4-mapped IPv6 address (`::ffff:1.2.3.4`) into plain IPv4. */
export function normaliseAddress(raw: string): string {
  let a = raw.trim().toLowerCase();
  const zone = a.indexOf("%");
  if (zone >= 0) a = a.slice(0, zone);
  if (a.startsWith("::ffff:") && isIP(a.slice(7)) === 4) a = a.slice(7);
  return a;
}

function isLoopback(address: string): boolean {
  return address === "::1" || (isIP(address) === 4 && address.startsWith("127."));
}

/**
 * Parses `GHOSTLINK_TRUSTED_PROXIES`: comma-separated IPv4 or IPv6 addresses, or `loopback` (127.0.0.0/8 and `::1`).
 * An entry that cannot be parsed goes to `onError` and is skipped, so the server keeps running (proxy-origin-check Req 2.5).
 */
export function parseTrustedProxies(
  value: string | undefined,
  onError: (entry: string, reason: string) => void = () => undefined,
): TrustedProxies {
  const addresses = new Set<string>();
  let loopback = false;
  for (const part of (value ?? "").split(",")) {
    const entry = part.trim();
    if (entry === "") continue;
    if (entry.toLowerCase() === "loopback") {
      loopback = true;
      continue;
    }
    const normalised = normaliseAddress(entry);
    if (isIP(normalised) === 0) {
      onError(entry, 'not an IPv4 address, an IPv6 address or "loopback"');
      continue;
    }
    addresses.add(normalised);
  }
  const size = addresses.size + (loopback ? 1 : 0);
  return {
    size,
    has(address: string): boolean {
      const a = normaliseAddress(address);
      return addresses.has(a) || (loopback && isLoopback(a));
    },
  };
}

function headerText(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value.join(", ") : value;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  const first = headerText(value)?.split(",")[0]?.trim();
  return first ? first : undefined;
}

function schemeOf(value: string | undefined): "http" | "https" | undefined {
  const v = value?.trim().toLowerCase().replace(/^"|"$/g, "");
  return v === "http" || v === "https" ? v : undefined;
}

const HOST_PATTERN = /^[A-Za-z0-9.:\-[\]]+$/;

function hostOf(value: string | undefined): string | undefined {
  const v = value?.trim().replace(/^"|"$/g, "");
  return v && HOST_PATTERN.test(v) ? v : undefined;
}

interface ForwardedHop {
  proto?: string;
  host?: string;
  for?: string;
}

/** Simple RFC 7239 parse: hops split on `,`, pairs on `;`. Anything that does not fit is dropped. */
function parseForwarded(value: string | string[] | undefined): ForwardedHop[] {
  const text = headerText(value);
  if (!text) return [];
  const hops: ForwardedHop[] = [];
  for (const hopText of text.split(",")) {
    const hop: ForwardedHop = {};
    for (const pair of hopText.split(";")) {
      const eq = pair.indexOf("=");
      if (eq < 0) continue;
      const key = pair.slice(0, eq).trim().toLowerCase();
      const val = pair.slice(eq + 1).trim().replace(/^"|"$/g, "");
      if (key === "proto") hop.proto = val;
      else if (key === "host") hop.host = val;
      else if (key === "for") hop.for = stripForPort(val);
    }
    hops.push(hop);
  }
  return hops;
}

/** `[2001:db8::1]:4711` becomes `2001:db8::1`, `192.0.2.1:80` becomes `192.0.2.1`. */
function stripForPort(v: string): string {
  if (v.startsWith("[")) {
    const end = v.indexOf("]");
    return end > 0 ? v.slice(1, end) : v;
  }
  return /^\d+\.\d+\.\d+\.\d+:\d+$/.test(v) ? v.slice(0, v.lastIndexOf(":")) : v;
}

/** Right-most address in the chain that is not a trusted proxy and is a valid IP, else undefined. */
function rightmostUntrusted(chain: string[], trusted: TrustedProxies): string | undefined {
  for (let i = chain.length - 1; i >= 0; i--) {
    const addr = normaliseAddress(chain[i] ?? "");
    if (addr !== "" && trusted.has(addr)) continue;
    // The first untrusted hop is the client as the nearest trusted proxy saw it. Entries further left are client-supplied.
    return isIP(addr) !== 0 ? addr : undefined;
  }
  return undefined;
}

/**
 * Deletes the internal headers a client may have sent, then sets them: the peer address and `1` or `0` for a TLS
 * socket. When the socket peer is in `trusted`, scheme, host and client address are taken from the forwarded headers
 * instead, and `x-ghostlink-host` is set. For any other peer, forwarded headers are ignored completely.
 */
export function stampTrustedHeaders(
  req: Pick<IncomingMessage, "headers" | "socket">,
  trusted: TrustedProxies = NO_PROXIES,
): void {
  const h = req.headers;
  delete h[REMOTE_ADDR_HEADER];
  delete h[HTTPS_HEADER];
  delete h[HOST_HEADER];
  const peer = req.socket.remoteAddress ?? "";
  h[REMOTE_ADDR_HEADER] = peer;
  h[HTTPS_HEADER] = (req.socket as Partial<TLSSocket>).encrypted ? "1" : "0";
  if (trusted.size === 0 || peer === "" || !trusted.has(peer)) return;

  const hops = parseForwarded(h["forwarded"]);
  const proto = schemeOf(firstValue(h["x-forwarded-proto"])) ?? schemeOf(hops[0]?.proto);
  if (proto) h[HTTPS_HEADER] = proto === "https" ? "1" : "0";

  const host = hostOf(firstValue(h["x-forwarded-host"])) ?? hostOf(hops[0]?.host);
  if (host) h[HOST_HEADER] = host;

  const xff = headerText(h["x-forwarded-for"]);
  const chain = xff !== undefined ? xff.split(",").map((s) => s.trim()) : hops.flatMap((hop) => (hop.for ? [hop.for] : []));
  const client = rightmostUntrusted(chain, trusted);
  if (client) h[REMOTE_ADDR_HEADER] = client;
}
