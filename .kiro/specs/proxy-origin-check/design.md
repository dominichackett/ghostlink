# Proxy Origin Check Bugfix Design

## Overview

`requireSameOrigin` trusts only socket-derived values, so a TLS-terminating proxy or tunnel makes every sign-in and CSRF-checked write fail. The fix adds an opt-in `GHOSTLINK_TRUSTED_PROXIES` list. Only when the socket peer is on that list does `stampTrustedHeaders` take scheme, host and client address from the forwarded headers, and write them into internal headers that clients cannot forge. With the variable unset, behaviour is unchanged.

## Glossary

- **Bug_Condition (C)**: A request whose socket peer is a trusted proxy and which carries forwarded headers that differ from the socket values.
- **Property (P)**: The origin check, `Secure` decision and audit address use the proxy-derived values.
- **Preservation**: Behaviour with no trusted proxy configured, from untrusted peers, and for cross-site requests.
- **stampTrustedHeaders**: In `src/server/http/trusted-headers.ts`. Deletes the internal headers, then sets them.
- **requireSameOrigin / isHttps / remoteAddrOf**: In `src/server/http/admin-handlers.ts`. Read the internal headers.
- **Trusted proxy list**: Parsed once from `GHOSTLINK_TRUSTED_PROXIES` at startup.

## Bug Details

### Bug Condition

The origin check compares `Origin` with `isHttps(request)` (socket `encrypted`) and the `Host` header. Behind a proxy the socket is plain HTTP and `Host` may be rewritten, while the browser sends the public HTTPS origin.

**Formal Specification:**
```
FUNCTION isBugCondition(X)
  INPUT: X of type { socketAddr, socketEncrypted, headers }
  OUTPUT: boolean

  RETURN GHOSTLINK_TRUSTED_PROXIES is non-empty
         AND normalise(X.socketAddr) IN trustedList
         AND (X.headers["x-forwarded-proto"] OR X.headers["x-forwarded-host"]
              OR X.headers["x-forwarded-for"] OR X.headers["forwarded"]) is present
END FUNCTION
```

### Examples

- Proxy `127.0.0.1`, `Origin: https://ops.example.com`, `X-Forwarded-Proto: https`, `X-Forwarded-Host: ops.example.com`, `Host: localhost:3000`. Today: 403. Expected: origin check passes (401 for bad credentials, 200 for good).
- Same request, `Origin: https://evil.example`. Expected: 403.
- Same headers from socket `10.0.0.9` (not trusted). Expected: 403 as today.
- `X-Forwarded-For: 203.0.113.5, 10.0.0.2, 127.0.0.1` with trusted `loopback,10.0.0.2`. Expected remote address `203.0.113.5`.
- Socket `::ffff:127.0.0.1` with `loopback`. Expected: trusted.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Variable unset: origin check, `Secure` decision and audit address are exactly as today.
- Untrusted peers cannot influence scheme, host or address through any forwarded header.
- Client-supplied `x-ghostlink-*` headers are deleted before stamping.
- Cross-site `Origin`, missing `Origin` and missing CSRF token are refused.

**Scope:** Every request that is not from a trusted proxy peer, and every deployment without the variable. The WebSocket upgrade handler does not call `stampTrustedHeaders` and uses none of these helpers, so it is not affected.

## Hypothesized Root Cause

1. **Socket-only trust**: `stampTrustedHeaders` sets `x-ghostlink-https` from `socket.encrypted` and `x-ghostlink-remote-addr` from `socket.remoteAddress`, and nothing reads forwarded headers. (Confirmed by reading code.)
2. **Raw `Host` comparison**: `requireSameOrigin` uses the `host` header, which a proxy may rewrite. (Confirmed.)

Lockout is per account (ghostlink-admin-maps Req 9.16), so the proxy address only affects the audit trail (Req 9.21).

## Correctness Properties

Property 1: Bug Condition - Forwarded values from a trusted proxy are honoured

_For any_ request where the bug condition holds with a valid forwarded scheme (`http` or `https`), host and client address, the fixed code SHALL pass `requireSameOrigin` for an `Origin` equal to the forwarded scheme and host, SHALL set the `Secure` cookie attribute when the forwarded scheme is `https`, and SHALL report the right-most non-trusted `X-Forwarded-For` address as the remote address.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

Property 2: Preservation - Everything else is unchanged

_For any_ request where the bug condition does NOT hold (variable unset or empty, or socket peer not trusted, or no forwarded headers), the fixed code SHALL stamp the same `x-ghostlink-remote-addr` and `x-ghostlink-https` values as the original, SHALL leave `x-ghostlink-host` absent, SHALL delete client-supplied internal headers, and SHALL refuse a cross-site `Origin`.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6**

Property 3: Parser never throws and reports exactly the unparsable entries

_For any_ comma-separated string, `parseTrustedProxies` SHALL NOT throw, SHALL pass every unparsable entry to the error callback exactly once, and SHALL report no entry that is a valid IPv4 address, IPv6 address or `loopback`.

**Validates: Requirements 2.5**

Property 4: The stamped address is the right-most untrusted hop, never a client-supplied one further left

_For any_ `X-Forwarded-For` chain of the form `left..., client, trusted hops...` from a trusted peer, the fixed code SHALL stamp `client` as `x-ghostlink-remote-addr`, whatever addresses a client placed to its left.

**Validates: Requirements 2.3, 2.4**

## Fix Implementation

### Changes Required

**File**: `src/server/http/trusted-headers.ts`

1. **Parse the list**: add `parseTrustedProxies(value, onError)` returning a matcher. Entries are comma-separated IPv4 or IPv6 addresses, or `loopback` (127.0.0.0/8 and `::1`). Normalise by lower-casing and stripping `::ffff:` from IPv4-mapped addresses. Use `node:net` `isIP`. Unparsable entries go to `onError` and are skipped.
2. **Stamp**: `stampTrustedHeaders(req, trusted = NO_PROXIES)`. Delete `x-ghostlink-remote-addr`, `x-ghostlink-https` and the new `HOST_HEADER = "x-ghostlink-host"`, then set the first two from the socket as today. Only if the normalised socket address is trusted:
   - scheme: first `X-Forwarded-Proto` value, trimmed and lower-cased, only `http` or `https` accepted (else fall back to RFC 7239 `proto`, else socket). Set `x-ghostlink-https` to `1` or `0`.
   - host: first `X-Forwarded-Host` value, else `Forwarded` `host`; reject values containing characters outside `[A-Za-z0-9.:\-\[\]]`. Set `x-ghostlink-host`.
   - client address: walk `X-Forwarded-For` (else `Forwarded` `for`) from the right, skipping trusted addresses, and take the first untrusted one that passes `isIP`. Set `x-ghostlink-remote-addr`.
   - `Forwarded` parsing is simple: split on `,` for hops, `;` for pairs, take the first hop for `proto` and `host`, strip quotes, brackets and ports from `for`. Anything unparsable is ignored.

**File**: `src/server/http/admin-handlers.ts`

3. **Host comparison**: in `requireSameOrigin` use `request.headers.get(HOST_HEADER) ?? request.headers.get("host") ?? new URL(request.url).host`. `isHttps` and `remoteAddrOf` are unchanged.

**File**: `server.ts`

4. **Load once**: read `process.env.GHOSTLINK_TRUSTED_PROXIES` at startup, parse once, log each error with `console.error` (entry text and reason), and pass the matcher to `stampTrustedHeaders` in the request handler. Do not exit on a bad entry.

**Docs**: `.env.example` (commented variable), `docs/lan-access.md` (section "Behind an HTTPS proxy or tunnel": set the variable to the proxy's address as the server sees it, make the proxy pass the original Host or `X-Forwarded-Host` and `X-Forwarded-Proto`, short Caddy, nginx, cloudflared and ngrok examples, warning to list only proxies that overwrite forwarded headers), and `docs/config-in-database.md` section 4 (one note: behind a trusted proxy the audit address is the client address; Lockout stays per account).

## Testing Strategy

### Validation Approach

Write the exploration test first and run it on unfixed code, then write preservation tests, then fix. Tests live in `tests/server/trusted-headers.test.ts` (new) and `tests/server/admin-routes.test.ts` (extend; its `call` helper already stamps headers directly). Property tests use fast-check with at least 100 runs and the tag `Feature: proxy-origin-check, Property N: <title>`.

### Exploratory Bug Condition Checking

**Test Plan**: Stamp a fake request with trusted socket `127.0.0.1`, forwarded headers, then call the sign-in route with `Origin: https://ops.example.com` and `Host: localhost:3000`.

**Test Cases**:
1. **Scheme and host mismatch**: expect not 403 (fails on unfixed code with 403).
2. **Secure cookie**: valid sign-in expects `Secure` (fails).
3. **Forwarded client**: expect stamped remote address to equal the forwarded client (fails).
4. **Multi-hop chain**: right-most non-trusted address chosen (fails).

**Expected Counterexamples**: 403 `CSRF` response; `x-ghostlink-https` is `0`; remote address is the proxy's.

### Fix Checking

```
FOR ALL input WHERE isBugCondition(input) DO
  stamped := stampTrustedHeaders'(input)
  ASSERT originCheckPasses(stamped, origin = forwardedScheme + "://" + forwardedHost)
  ASSERT stamped[HTTPS] = (forwardedScheme = "https") AND stamped[REMOTE_ADDR] = rightmostUntrusted(xff)
END FOR
```

### Preservation Checking

```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT stampTrustedHeaders(input) = stampTrustedHeaders'(input)
END FOR
```

Property-based tests generate random forwarded headers and socket addresses against an empty list and against a list that excludes the socket.

**Test Cases**:
1. **Unset variable**: forwarded headers ignored for any input.
2. **Untrusted socket**: forwarded headers ignored.
3. **Cross-site Origin**: refused behind a trusted proxy.
4. **Forged internal headers**: `x-ghostlink-host` and the other two deleted.
5. **IPv4-mapped IPv6**: `::ffff:127.0.0.1` matches `loopback` and `127.0.0.1`.

### Unit Tests

- `parseTrustedProxies`: valid IPv4, IPv6, `loopback`, mapped addresses, bad entries reported and skipped, empty string.
- Forwarded proto values other than `http` or `https` are ignored; only the first comma-separated value is used.
- Host with illegal characters is ignored. `Forwarded` simple forms parse.

### Property-Based Tests

- Random forwarded headers from a trusted peer: origin built from stamped values passes, any other host or scheme fails.
- Random header sets with no trusted peer: output equals the socket-only stamp.
- Random `X-Forwarded-For` chains: result is the right-most untrusted address or the socket address.

### Integration Tests

- Sign-in route through a trusted proxy returns 200 with a `Secure` cookie; direct HTTP access still returns 200 without `Secure`.
- Audit entry for a failed sign-in records the forwarded client address.
- Existing `admin-routes.test.ts` stamping test still passes unchanged.
