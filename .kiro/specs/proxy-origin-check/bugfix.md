# Bugfix Requirements Document

## Introduction

Behind an HTTPS reverse proxy or tunnel, signing in to Dashboard Settings fails with "The request failed the cross-site check. Reload Settings and try again." `requireSameOrigin` (`src/server/http/admin-handlers.ts`) compares the `Origin` header with the scheme and `Host` the server sees on its own socket. A TLS-terminating proxy gives the server a plain HTTP socket, often with a rewritten `Host`, while the browser sends `Origin: https://<public host>` (ghostlink-admin-maps Req 9.15). Every CSRF-checked write fails the same way. HTTPS is required so the browser allows the microphone and AudioWorklet for the radio modem.

Two related values come from the same socket-only source. The cookie `Secure` decision (ghostlink-admin-maps Req 9.4) is false for HTTPS browsers, and the remote address in audit entries (ghostlink-admin-maps Req 9.21) is the proxy's address for every client. The sign-in Lockout is per account (ghostlink-admin-maps Req 9.16, 9.20), so it does not lock other users out. The proxy address only degrades the audit trail.

Direct access (`http://localhost:3000`, `http://172.16.199.162:3000`) passes the origin check and must not change.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a browser behind a TLS-terminating proxy submits sign-in with `Origin: https://<public host>` and the server sees an HTTP socket THEN the system returns HTTP 403 because the scheme differs.

1.2 WHEN the proxy rewrites `Host` to `localhost:3000` or `127.0.0.1:3000` THEN the system returns HTTP 403 because the host differs from the `Origin` host, and every other CSRF-checked write fails the same way.

1.3 WHEN an administrator signs in through an HTTPS proxy THEN the system sets the session cookie without `Secure`, because only the socket is consulted.

1.4 WHEN requests arrive through a proxy THEN the system records the proxy's address as the remote address of every audit entry, so the real client is not identified.

### Expected Behavior (Correct)

2.1 WHEN the socket peer is a trusted proxy and `X-Forwarded-Proto` is `https` THEN the system SHALL treat the request scheme as `https` for the origin check.

2.2 WHEN the socket peer is a trusted proxy and `X-Forwarded-Host` (or the `host` of RFC 7239 `Forwarded`) is present THEN the system SHALL compare the `Origin` host with that host instead of `Host`.

2.3 WHEN the request scheme is `https` through a trusted proxy THEN the system SHALL add `Secure` to the session cookie (ghostlink-admin-maps Req 9.4).

2.4 WHEN the socket peer is a trusted proxy THEN the system SHALL use the right-most address in `X-Forwarded-For` (or RFC 7239 `for`) that is not itself a trusted proxy as the remote address, falling back to the socket address when none remains.

2.5 WHEN the environment variable `GHOSTLINK_TRUSTED_PROXIES` has an entry that cannot be parsed THEN the system SHALL log a clear startup error naming the entry, ignore that entry and keep running.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN `GHOSTLINK_TRUSTED_PROXIES` is unset or empty THEN the system SHALL CONTINUE TO derive scheme, host, remote address and the cookie `Secure` flag from the socket and `Host` exactly as before, ignoring all forwarded headers.

3.2 WHEN the socket peer is not in the trusted list THEN the system SHALL CONTINUE TO ignore `X-Forwarded-*` and `Forwarded` completely.

3.3 WHEN a request carries `x-ghostlink-remote-addr`, `x-ghostlink-https` or `x-ghostlink-host` from a client THEN the system SHALL CONTINUE TO delete those values before stamping its own.

3.4 WHEN the `Origin` host or scheme differs from the proxy-derived host and scheme (a cross-site request) THEN the system SHALL CONTINUE TO return HTTP 403, and a missing `Origin` or missing CSRF token SHALL CONTINUE TO be refused.

3.5 WHEN an administrator reaches the server directly over HTTP or TLS on the LAN THEN the system SHALL CONTINUE TO pass the origin check with the matching `Host` and `Origin`.

3.6 WHEN a WebSocket upgrade to `/ws` arrives THEN the system SHALL CONTINUE TO accept it as before, and no client-supplied forwarded header SHALL reach any internal header.
