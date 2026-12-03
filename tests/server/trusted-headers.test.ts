import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isHttps, remoteAddrOf, requireSameOrigin } from "../../src/server/http/admin-handlers";
import * as trustedHeaders from "../../src/server/http/trusted-headers";

/**
 * Bug condition exploration (proxy-origin-check Req 1.1-1.4, expecting 2.1-2.4). These encode the EXPECTED behaviour
 * behind a trusted proxy, so they FAIL on unfixed code. Only exports that exist today are imported statically; the
 * trusted-proxy parser is looked up dynamically and passed as an optional second argument once the fix adds it.
 */

const { stampTrustedHeaders } = trustedHeaders;
type Headers_ = Record<string, string | string[] | undefined>;

function trustedList(): unknown {
  const parse = (trustedHeaders as Record<string, unknown>).parseTrustedProxies as
    | ((value: string, onError: (entry: string, reason: string) => void) => unknown)
    | undefined;
  return parse ? parse("loopback,10.0.0.2", () => {}) : undefined;
}

/** Stamps a fake Node request from `socketAddr`, then exposes the result as a fetch `Request` like the route handlers see. */
function stampThenRequest(socketAddr: string, headers: Record<string, string>): Request {
  const req = { headers: { ...headers } as Headers_, socket: { remoteAddress: socketAddr } };
  (stampTrustedHeaders as unknown as (r: unknown, t?: unknown) => void)(req, trustedList());
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") out[k] = v;
  return new Request("http://localhost:3000/api/admin/session", { method: "POST", headers: out });
}

const trustedSockets = fc.constantFrom("127.0.0.1", "::ffff:127.0.0.1", "10.0.0.2");
const label = fc.stringMatching(/^[a-z][a-z0-9]{0,9}$/);
const publicHost = fc
  .tuple(label, label, fc.option(fc.integer({ min: 1024, max: 65535 }), { nil: undefined }))
  .map(([a, b, port]) => `${a}.${b}.example${port === undefined ? "" : `:${port}`}`);
const publicIp = fc.tuple(fc.constantFrom("203.0.113", "198.51.100"), fc.integer({ min: 1, max: 254 })).map(([p, n]) => `${p}.${n}`);
const trustedHop = fc.constantFrom("127.0.0.1", "10.0.0.2");

describe("trusted proxy forwarded headers (bug condition)", () => {
  it("Feature: proxy-origin-check, Property 1: Forwarded values from a trusted proxy are honoured - origin check passes", () => {
    fc.assert(
      fc.property(trustedSockets, publicHost, (socket, host) => {
        const request = stampThenRequest(socket, {
          host: "localhost:3000",
          origin: `https://${host}`,
          "x-forwarded-proto": "https",
          "x-forwarded-host": host,
          "x-forwarded-for": "203.0.113.5",
        });
        expect(() => requireSameOrigin(request)).not.toThrow();
      }),
      { numRuns: 100 },
    );
  });

  it("Feature: proxy-origin-check, Property 1: Forwarded values from a trusted proxy are honoured - https stamped so the cookie is Secure", () => {
    fc.assert(
      fc.property(trustedSockets, publicHost, (socket, host) => {
        const request = stampThenRequest(socket, {
          host: "localhost:3000",
          "x-forwarded-proto": "https",
          "x-forwarded-host": host,
        });
        expect(isHttps(request)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("Feature: proxy-origin-check, Property 1: Forwarded values from a trusted proxy are honoured - right-most untrusted X-Forwarded-For is the remote address", () => {
    fc.assert(
      fc.property(
        trustedSockets,
        fc.array(publicIp, { maxLength: 2 }),
        publicIp,
        fc.array(trustedHop, { maxLength: 2 }),
        (socket, spoofed, client, hops) => {
          const chain = [...spoofed, client, ...hops].join(", ");
          const request = stampThenRequest(socket, { "x-forwarded-for": chain });
          expect(remoteAddrOf(request)).toBe(client);
        },
      ),
      { numRuns: 100 },
    );
  });
});

/**
 * Preservation (proxy-origin-check Req 3.1-3.6). These pass on unfixed code and must keep passing after the fix.
 * `x-ghostlink-host` is only checked through behaviour (absent or ignored), so unfixed code, which never sets it, passes.
 */

type ListParser = (value: string, onError: (entry: string, reason: string) => void) => unknown;

/** A trusted list built through the parser when it exists, else undefined (unfixed code ignores the argument). */
function listOf(value: string): unknown {
  const parse = (trustedHeaders as Record<string, unknown>).parseTrustedProxies as ListParser | undefined;
  return parse ? parse(value, () => {}) : undefined;
}

function stampHeaders(
  socketAddr: string,
  headers: Record<string, string | string[]>,
  opts: { list?: unknown; encrypted?: boolean } = {},
): Record<string, string | string[] | undefined> {
  const socket: { remoteAddress: string; encrypted?: boolean } = { remoteAddress: socketAddr };
  if (opts.encrypted) socket.encrypted = true;
  const req = { headers: { ...headers } as Headers_, socket };
  (stampTrustedHeaders as unknown as (r: unknown, t?: unknown) => void)(req, opts.list);
  return req.headers;
}

function toRequest(headers: Record<string, string | string[] | undefined>, url = "http://localhost:3000/api/admin/session"): Request {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) if (typeof v === "string") out[k] = v;
  return new Request(url, { method: "POST", headers: out });
}

const forwardedHeaders = fc.record(
  {
    "x-forwarded-proto": fc.constantFrom("https", "http", "HTTPS", "ftp"),
    "x-forwarded-host": publicHost,
    "x-forwarded-for": fc.array(publicIp, { minLength: 1, maxLength: 3 }).map((a) => a.join(", ")),
    forwarded: publicIp.map((ip) => `for=${ip};proto=https;host=ops.example.com`),
  },
  { requiredKeys: [] },
);
const lanSocket = fc
  .tuple(fc.constantFrom("192.168.1", "172.16.199", "10.20.30"), fc.integer({ min: 1, max: 254 }))
  .map(([p, n]) => `${p}.${n}`);
const anySocket = fc.oneof(lanSocket, trustedSockets, fc.constantFrom("::1", "fe80::1"));
const noTrust = fc.constantFrom<unknown>(undefined, "unset", "empty");

function noTrustList(kind: unknown): unknown {
  return kind === "empty" ? listOf("") : undefined;
}

describe("trusted proxy forwarded headers (preservation)", () => {
  it("Feature: proxy-origin-check, Property 2: Preservation - no trusted list ignores every forwarded header", () => {
    fc.assert(
      fc.property(anySocket, forwardedHeaders, fc.boolean(), noTrust, (socket, fwd, encrypted, kind) => {
        const out = stampHeaders(socket, { host: "localhost:3000", ...fwd }, { list: noTrustList(kind), encrypted });
        expect(out["x-ghostlink-remote-addr"]).toBe(socket);
        expect(out["x-ghostlink-https"]).toBe(encrypted ? "1" : "0");
        expect(out["x-ghostlink-host"]).toBeUndefined();
        expect(isHttps(toRequest(out))).toBe(encrypted);
        expect(remoteAddrOf(toRequest(out))).toBe(socket);
      }),
      { numRuns: 100 },
    );
  });

  it("Feature: proxy-origin-check, Property 2: Preservation - a socket outside the trusted list cannot set scheme, host or address", () => {
    fc.assert(
      fc.property(lanSocket, forwardedHeaders, fc.boolean(), (socket, fwd, encrypted) => {
        const out = stampHeaders(socket, { host: "localhost:3000", ...fwd }, { list: listOf("loopback,10.0.0.2"), encrypted });
        expect(out["x-ghostlink-remote-addr"]).toBe(socket);
        expect(out["x-ghostlink-https"]).toBe(encrypted ? "1" : "0");
        expect(out["x-ghostlink-host"]).toBeUndefined();
      }),
      { numRuns: 100 },
    );
  });

  it("Feature: proxy-origin-check, Property 2: Preservation - forged internal headers are replaced or ignored", () => {
    fc.assert(
      fc.property(
        anySocket,
        fc.boolean(),
        fc.constantFrom("1", "0", "evil"),
        publicIp,
        publicHost,
        noTrust,
        (socket, encrypted, forgedHttps, forgedAddr, forgedHost, kind) => {
          const out = stampHeaders(
            socket,
            {
              host: "localhost:3000",
              "x-ghostlink-remote-addr": forgedAddr,
              "x-ghostlink-https": forgedHttps,
              "x-ghostlink-host": forgedHost,
            },
            { list: noTrustList(kind), encrypted },
          );
          expect(out["x-ghostlink-remote-addr"]).toBe(socket);
          expect(out["x-ghostlink-https"]).toBe(encrypted ? "1" : "0");
          // A forged host must never become the comparison host: an Origin that matches it (not Host) stays refused.
          const request = toRequest({ ...out, origin: `${encrypted ? "https" : "http"}://${forgedHost}` });
          expect(() => requireSameOrigin(request)).toThrow(/cross-site/);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("Feature: proxy-origin-check, Property 2: Preservation - a cross-site Origin is refused, directly and behind a trusted proxy", () => {
    fc.assert(
      fc.property(trustedSockets, lanSocket, publicHost, publicHost, fc.boolean(), (proxy, direct, evil, real, viaProxy) => {
        fc.pre(evil !== real);
        const headers = {
          host: "localhost:3000",
          origin: `https://${evil}`,
          "x-forwarded-proto": "https",
          "x-forwarded-host": real,
        };
        const out = stampHeaders(viaProxy ? proxy : direct, headers, { list: listOf("loopback,10.0.0.2") });
        expect(() => requireSameOrigin(toRequest(out))).toThrow(/cross-site/);
      }),
      { numRuns: 100 },
    );
  });

  it("Feature: proxy-origin-check, Property 2: Preservation - missing or malformed Origin is refused", () => {
    fc.assert(
      fc.property(anySocket, fc.constantFrom<string | undefined>(undefined, "", "not a url", "null"), (socket, origin) => {
        const headers: Record<string, string> = { host: "localhost:3000" };
        if (origin !== undefined) headers.origin = origin;
        const out = stampHeaders(socket, headers, { list: listOf("loopback") });
        expect(() => requireSameOrigin(toRequest(out))).toThrow(/cross-site/);
      }),
      { numRuns: 100 },
    );
  });

  it("Feature: proxy-origin-check, Property 2: Preservation - a direct LAN request with matching Host and Origin passes", () => {
    fc.assert(
      fc.property(lanSocket, publicHost, fc.boolean(), fc.boolean(), noTrust, (socket, host, encrypted, withList, kind) => {
        const list = withList ? listOf("loopback,10.0.0.2") : noTrustList(kind);
        const out = stampHeaders(socket, { host }, { list, encrypted });
        const origin = `${encrypted ? "https" : "http"}://${host}`;
        expect(() => requireSameOrigin(toRequest({ ...out, origin }))).not.toThrow();
        // The opposite scheme is still a cross-site request.
        const wrong = `${encrypted ? "http" : "https"}://${host}`;
        expect(() => requireSameOrigin(toRequest({ ...out, origin: wrong }))).toThrow(/cross-site/);
      }),
      { numRuns: 100 },
    );
  });

  it("Feature: proxy-origin-check, Property 2: Preservation - localhost and LAN addresses pass over plain HTTP", () => {
    for (const host of ["localhost:3000", "172.16.199.162:3000"]) {
      const out = stampHeaders("127.0.0.1", { host });
      expect(() => requireSameOrigin(toRequest({ ...out, origin: `http://${host}` }))).not.toThrow();
    }
  });

  it("Feature: proxy-origin-check, Property 2: Preservation - a trusted proxy without forwarded headers is stamped from the socket", () => {
    fc.assert(
      fc.property(trustedSockets, fc.boolean(), (socket, encrypted) => {
        const out = stampHeaders(socket, { host: "localhost:3000" }, { list: listOf("loopback,10.0.0.2"), encrypted });
        expect(out["x-ghostlink-remote-addr"]).toBe(socket);
        expect(out["x-ghostlink-https"]).toBe(encrypted ? "1" : "0");
        expect(out["x-ghostlink-host"]).toBeUndefined();
      }),
      { numRuns: 100 },
    );
  });
});

/**
 * Unit tests for the parser and the trusted-peer header handling (proxy-origin-check Req 2.1-2.5).
 */

const { parseTrustedProxies, normaliseAddress, NO_PROXIES, HOST_HEADER, HTTPS_HEADER, REMOTE_ADDR_HEADER } = trustedHeaders;

function parse(value: string | undefined): { list: trustedHeaders.TrustedProxies; errors: string[] } {
  const errors: string[] = [];
  const list = parseTrustedProxies(value, (entry) => errors.push(entry));
  return { list, errors };
}

/** Stamps from a trusted loopback peer with the given forwarded headers and returns the stamped headers. */
function viaProxy(headers: Record<string, string | string[]>, trusted = "loopback", peer = "127.0.0.1") {
  return stampHeaders(peer, headers, { list: parse(trusted).list });
}

describe("parseTrustedProxies", () => {
  it("accepts IPv4 and IPv6 addresses", () => {
    const { list, errors } = parse("10.0.0.2, 2001:db8::1");
    expect(errors).toEqual([]);
    expect(list.size).toBe(2);
    expect(list.has("10.0.0.2")).toBe(true);
    expect(list.has("2001:db8::1")).toBe(true);
    expect(list.has("10.0.0.3")).toBe(false);
    expect(list.has("2001:db8::2")).toBe(false);
  });

  it("loopback covers 127.0.0.0/8 and ::1 only", () => {
    const { list } = parse("loopback");
    expect(list.size).toBe(1);
    for (const a of ["127.0.0.1", "127.255.255.254", "::1", "::ffff:127.0.0.1"]) expect(list.has(a)).toBe(true);
    for (const a of ["128.0.0.1", "126.255.255.255", "10.0.0.2", "::2"]) expect(list.has(a)).toBe(false);
  });

  it("matches an IPv4-mapped IPv6 address against a plain IPv4 entry, and the reverse", () => {
    expect(parse("10.0.0.2").list.has("::ffff:10.0.0.2")).toBe(true);
    expect(parse("::ffff:10.0.0.2").list.has("10.0.0.2")).toBe(true);
    expect(normaliseAddress("::FFFF:10.0.0.2")).toBe("10.0.0.2");
  });

  it("ignores case and an IPv6 zone", () => {
    const { list, errors } = parse("LOOPBACK, 2001:DB8::A, fe80::1%eth0");
    expect(errors).toEqual([]);
    expect(list.has("2001:db8::a")).toBe(true);
    expect(list.has("2001:DB8::A")).toBe(true);
    expect(list.has("fe80::1")).toBe(true);
    expect(list.has("fe80::1%en0")).toBe(true);
    expect(normaliseAddress("FE80::1%Eth0")).toBe("fe80::1");
  });

  it("trims whitespace and skips empty entries without reporting them", () => {
    const { list, errors } = parse("  10.0.0.2 ,, , \t127.0.0.1  ,");
    expect(errors).toEqual([]);
    expect(list.size).toBe(2);
    expect(list.has("127.0.0.1")).toBe(true);
  });

  it("returns an empty list for undefined or empty input", () => {
    for (const v of [undefined, "", "   ", " , ,"]) {
      const { list, errors } = parse(v);
      expect(errors).toEqual([]);
      expect(list.size).toBe(0);
      expect(list.has("127.0.0.1")).toBe(false);
    }
    expect(NO_PROXIES.size).toBe(0);
    expect(NO_PROXIES.has("127.0.0.1")).toBe(false);
  });

  it("reports bad entries through onError, skips them and keeps the good ones (Req 2.5)", () => {
    const { list, errors } = parse("10.0.0.2, nonsense, 999.1.1.1, 10.0.0.0/8, 127.0.0.1:80, loopback");
    expect(errors).toEqual(["nonsense", "999.1.1.1", "10.0.0.0/8", "127.0.0.1:80"]);
    expect(list.size).toBe(2);
    expect(list.has("10.0.0.2")).toBe(true);
    expect(list.has("127.0.0.1")).toBe(true);
  });

  it("does not throw when every entry is bad or no callback is given", () => {
    const { list, errors } = parse("a, b");
    expect(errors).toEqual(["a", "b"]);
    expect(list.size).toBe(0);
    expect(() => parseTrustedProxies("a, b")).not.toThrow();
  });

  it("Feature: proxy-origin-check, Property 3: Parser never throws and reports exactly the unparsable entries", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 12 }), { maxLength: 6 }), (parts) => {
        const errors: string[] = [];
        const list = parseTrustedProxies(parts.join(","), (e) => errors.push(e));
        const ok = (p: string) => {
          const t = p.trim();
          return t === "" || t.toLowerCase() === "loopback" || isIPValid(normaliseAddress(t));
        };
        expect(errors).toEqual(parts.flatMap((p) => p.split(",")).filter((p) => !ok(p)).map((p) => p.trim()));
        expect(list.size).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 100 },
    );
  });
});

function isIPValid(a: string): boolean {
  // Same check as the parser, expressed via the public surface: a trusted list built from `a` accepts it.
  return parseTrustedProxies(a, () => undefined).size === 1;
}

describe("stampTrustedHeaders: X-Forwarded-Proto", () => {
  it("uses the first value", () => {
    expect(viaProxy({ "x-forwarded-proto": "https, http" })[HTTPS_HEADER]).toBe("1");
    expect(viaProxy({ "x-forwarded-proto": "http, https" })[HTTPS_HEADER]).toBe("0");
    expect(viaProxy({ "x-forwarded-proto": " HTTPS " })[HTTPS_HEADER]).toBe("1");
  });

  it("accepts only http and https, falling back to Forwarded proto, then the socket", () => {
    expect(viaProxy({ "x-forwarded-proto": "ftp", forwarded: "proto=https" })[HTTPS_HEADER]).toBe("1");
    expect(viaProxy({ "x-forwarded-proto": "ftp", forwarded: 'proto="http"' })[HTTPS_HEADER]).toBe("0");
    expect(viaProxy({ "x-forwarded-proto": "javascript" })[HTTPS_HEADER]).toBe("0");
    expect(viaProxy({ forwarded: "proto=gopher" })[HTTPS_HEADER]).toBe("0");
    const encrypted = stampHeaders("127.0.0.1", { "x-forwarded-proto": "bogus" }, { list: parse("loopback").list, encrypted: true });
    expect(encrypted[HTTPS_HEADER]).toBe("1");
  });

  it("does not skip an invalid first value to use a later valid one", () => {
    expect(viaProxy({ "x-forwarded-proto": "ftp, https" })[HTTPS_HEADER]).toBe("0");
  });

  it("prefers X-Forwarded-Proto over Forwarded", () => {
    expect(viaProxy({ "x-forwarded-proto": "http", forwarded: "proto=https" })[HTTPS_HEADER]).toBe("0");
  });
});

describe("stampTrustedHeaders: X-Forwarded-Host", () => {
  it("uses the first value", () => {
    expect(viaProxy({ "x-forwarded-host": "ops.example.com, inner.local" })[HOST_HEADER]).toBe("ops.example.com");
    expect(viaProxy({ "x-forwarded-host": "ops.example.com:8443" })[HOST_HEADER]).toBe("ops.example.com:8443");
    expect(viaProxy({ "x-forwarded-host": "[2001:db8::1]:8443" })[HOST_HEADER]).toBe("[2001:db8::1]:8443");
  });

  it("ignores a value with characters outside the host filter", () => {
    for (const bad of ["evil.com/path", "a b.com", "a.com@evil.com", "a.com\\x", "a.com?x=1", "a.com#f", "<b>", "a_b.com"]) {
      expect(viaProxy({ "x-forwarded-host": bad })[HOST_HEADER], bad).toBeUndefined();
    }
  });

  it("falls back to Forwarded host when X-Forwarded-Host is absent or invalid", () => {
    expect(viaProxy({ forwarded: "host=ops.example.com;proto=https" })[HOST_HEADER]).toBe("ops.example.com");
    expect(viaProxy({ forwarded: 'host="ops.example.com:8443"' })[HOST_HEADER]).toBe("ops.example.com:8443");
    expect(viaProxy({ "x-forwarded-host": "bad/host", forwarded: "host=ops.example.com" })[HOST_HEADER]).toBe("ops.example.com");
  });

  it("leaves the header unset when nothing valid is forwarded", () => {
    expect(viaProxy({})[HOST_HEADER]).toBeUndefined();
    expect(viaProxy({ "x-forwarded-host": "", forwarded: "host=a/b" })[HOST_HEADER]).toBeUndefined();
  });
});

describe("stampTrustedHeaders: X-Forwarded-For and Forwarded for", () => {
  it("takes the right-most untrusted address", () => {
    const out = viaProxy({ "x-forwarded-for": "9.9.9.9, 203.0.113.5, 127.0.0.1" });
    expect(out[REMOTE_ADDR_HEADER]).toBe("203.0.113.5");
  });

  it("skips trusted hops written as mapped or zoned addresses", () => {
    const out = viaProxy({ "x-forwarded-for": "203.0.113.5, ::ffff:10.0.0.2, ::1" }, "loopback,10.0.0.2");
    expect(out[REMOTE_ADDR_HEADER]).toBe("203.0.113.5");
  });

  it("stops at the first untrusted entry even when it is not a valid IP, leaving the socket address", () => {
    expect(viaProxy({ "x-forwarded-for": "203.0.113.5, garbage, 127.0.0.1" })[REMOTE_ADDR_HEADER]).toBe("127.0.0.1");
    expect(viaProxy({ "x-forwarded-for": "203.0.113.5, unknown" })[REMOTE_ADDR_HEADER]).toBe("127.0.0.1");
  });

  it("keeps the socket address when every entry is trusted", () => {
    const out = viaProxy({ "x-forwarded-for": "127.0.0.1, 10.0.0.2" }, "loopback,10.0.0.2");
    expect(out[REMOTE_ADDR_HEADER]).toBe("127.0.0.1");
  });

  it("keeps the socket address for an empty header", () => {
    expect(viaProxy({ "x-forwarded-for": "" })[REMOTE_ADDR_HEADER]).toBe("127.0.0.1");
  });

  it("joins a repeated header delivered as an array", () => {
    expect(viaProxy({ "x-forwarded-for": ["9.9.9.9", "203.0.113.5"] })[REMOTE_ADDR_HEADER]).toBe("203.0.113.5");
  });

  it("uses Forwarded for when X-Forwarded-For is absent, with quotes, brackets and ports", () => {
    expect(viaProxy({ forwarded: "for=203.0.113.5" })[REMOTE_ADDR_HEADER]).toBe("203.0.113.5");
    expect(viaProxy({ forwarded: 'for="203.0.113.5:4711"' })[REMOTE_ADDR_HEADER]).toBe("203.0.113.5");
    expect(viaProxy({ forwarded: 'for="[2001:db8::1]:4711"' })[REMOTE_ADDR_HEADER]).toBe("2001:db8::1");
    expect(viaProxy({ forwarded: 'for="[2001:db8::1]"' })[REMOTE_ADDR_HEADER]).toBe("2001:db8::1");
    expect(viaProxy({ forwarded: "for=9.9.9.9, for=203.0.113.5;proto=https, for=127.0.0.1" })[REMOTE_ADDR_HEADER]).toBe("203.0.113.5");
  });

  it("ignores Forwarded for when X-Forwarded-For is present", () => {
    expect(viaProxy({ "x-forwarded-for": "203.0.113.5", forwarded: "for=198.51.100.7" })[REMOTE_ADDR_HEADER]).toBe("203.0.113.5");
  });

  it("ignores an obfuscated or unknown Forwarded for", () => {
    expect(viaProxy({ forwarded: "for=_hidden" })[REMOTE_ADDR_HEADER]).toBe("127.0.0.1");
    expect(viaProxy({ forwarded: "for=unknown" })[REMOTE_ADDR_HEADER]).toBe("127.0.0.1");
  });

  it("Feature: proxy-origin-check, Property 4: The stamped address is the right-most untrusted hop, never a client-supplied one further left", () => {
    fc.assert(
      fc.property(fc.array(publicIp, { maxLength: 3 }), publicIp, fc.array(trustedHop, { maxLength: 3 }), (left, client, hops) => {
        const out = viaProxy({ "x-forwarded-for": [...left, client, ...hops].join(", ") }, "loopback,10.0.0.2");
        expect(out[REMOTE_ADDR_HEADER]).toBe(client);
      }),
      { numRuns: 100 },
    );
  });
});
