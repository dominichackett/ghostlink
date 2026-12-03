# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Forwarded values from a trusted proxy are honoured
  - **CRITICAL**: This test MUST FAIL on unfixed code. Failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: Scope to a trusted socket (`127.0.0.1` or `::ffff:127.0.0.1`) with `X-Forwarded-Proto: https`, `X-Forwarded-Host`, `X-Forwarded-For`, `Host: localhost:3000` and `Origin: https://<forwarded host>`
  - Put it in `tests/server/trusted-headers.test.ts`, with the sign-in route case in `tests/server/admin-routes.test.ts`. Tag `Feature: proxy-origin-check, Property 1: Forwarded values from a trusted proxy are honoured`, at least 100 runs
  - Assert the origin check passes, the stamped `x-ghostlink-https` is `1` (so the cookie has `Secure`), and the remote address is the right-most untrusted forwarded address
  - Run on UNFIXED code. **EXPECTED OUTCOME**: FAILS (403, `x-ghostlink-https` is `0`, remote address is the proxy's)
  - Document the counterexamples
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Everything else is unchanged
  - **IMPORTANT**: Follow observation-first methodology. Observe stamped headers and origin results on unfixed code
  - Cases: forwarded headers with an unset or empty list are ignored; untrusted socket ignores them; cross-site `Origin` refused; client-supplied `x-ghostlink-remote-addr`, `x-ghostlink-https` and `x-ghostlink-host` deleted; direct LAN sign-in with matching `Host` and `Origin` passes
  - Tag `Feature: proxy-origin-check, Property 2: Preservation`, at least 100 runs
  - Run on UNFIXED code. **EXPECTED OUTCOME**: tests PASS. Where a test needs the new `x-ghostlink-host` constant or the list parameter, write it so the unfixed code passes (absent header means unchanged), then confirm
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

- [ ] 3. Fix for origin check, Secure cookie and audit address behind a trusted proxy

  - [x] 3.1 Implement the fix
    - `src/server/http/trusted-headers.ts`: add `HOST_HEADER`, `parseTrustedProxies` (IPv4, IPv6, `loopback`, mapped-address normalisation, bad entries to an error callback) and the trusted-peer branch of `stampTrustedHeaders` (first `X-Forwarded-Proto` value limited to `http` or `https`, first `X-Forwarded-Host` value, right-most untrusted `X-Forwarded-For` address, simple `Forwarded` fallback)
    - `src/server/http/admin-handlers.ts`: `requireSameOrigin` compares against `x-ghostlink-host` when present, else `Host`
    - `server.ts`: read `GHOSTLINK_TRUSTED_PROXIES` once at startup, log unparsable entries with `console.error`, pass the matcher to `stampTrustedHeaders`. The WebSocket upgrade path is unchanged
    - `.env.example`: commented variable. `docs/lan-access.md`: section "Behind an HTTPS proxy or tunnel" with Caddy, nginx, cloudflared and ngrok examples. `docs/config-in-database.md` section 4: note on audit address and per-account Lockout
    - _Bug_Condition: isBugCondition(input) from design_
    - _Expected_Behavior: Property 1 from design_
    - _Preservation: Property 2 from design_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

  - [x] 3.2 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Forwarded values from a trusted proxy are honoured
    - **IMPORTANT**: Re-run the SAME test from task 1. Do NOT write a new test
    - **EXPECTED OUTCOME**: Test PASSES
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 3.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Everything else is unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2. Do NOT write new tests
    - **EXPECTED OUTCOME**: Tests PASS
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

  - [x] 3.4 Add unit tests for the parser and header handling
    - `parseTrustedProxies` (valid, `loopback`, mapped, invalid entries reported and skipped, empty), invalid proto and host values ignored, `Forwarded` simple forms
    - Requirement 2.5: an unparsable entry is reported and does not throw
    - _Requirements: 2.5_

- [x] 4. Checkpoint - Ensure all tests pass
  - Run `npm test`, `npx tsc --noEmit` and `npm run lint`
  - Ensure all pass, ask the user if questions arise
