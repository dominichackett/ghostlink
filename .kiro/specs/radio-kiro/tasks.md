# Implementation Plan: RadioKiro (GhostLink)

## Overview

This plan implements RadioKiro in TypeScript, layer by layer, in dependency order: bootstrap and custom server, frame protocol v0x02, AFSK modem, MySQL persistence, Kiro Crew Agent and ingest, REST API, sync (WebSocket/SSE), ticket delivery service, Driver App logic, Driver App UI, and Dispatch Dashboard. Each layer ends with a checkpoint. The pure modules (protocol, modem classes, geo, scheduler `step`, reassembler, state machines) are built before the code that wires them to I/O, so every module is integrated by a later task and no code is left orphaned.

Property-based tests use fast-check with Vitest (`npm test` runs `vitest --run`). Each of the 55 correctness properties in design.md has its own optional sub-task. Pour tracking, returned concrete, site demurrage, and volume corrections (Requirements 35 to 40) are spread over the existing layers: protocol codecs (task 3), schema and migration (task 7), agent rules (task 9), REST routes (task 11), sync messages (task 12), ticket service changes (task 14), Driver App logic and UI (tasks 16 and 18), and the dashboard (task 20). Property tests use at least 100 runs (500 for the CRC and modem round trips) and carry the tag `Feature: radio-kiro, Property N: <title>`. Integration tests that need MySQL 8 run only when `MYSQL_TEST_URL` is set.

## Tasks

- [ ] 1. Bootstrap, typed configuration, and custom Node server
  - [ ] 1.1 Scaffold the project
    - Create `package.json`, `tsconfig.json`, Next.js App Router skeleton (`src/app/driver/page.tsx`, `src/app/dashboard/page.tsx`, `src/app/api/`), `vitest.config.ts`, `drizzle.config.ts`, and the directory structure from design.md (`src/protocol`, `src/modem`, `src/geo`, `src/server`, `src/driver`, `src/dashboard`, `tests/`)
    - Install Next.js, React, `ws`, `drizzle-orm`, `drizzle-kit`, `mysql2`, `vitest`, `fast-check`, `tsx`
    - Add scripts: `dev` and `start` (run `server.ts` through `tsx`), `test` (`vitest --run`), `db:generate`, `db:migrate`
    - _Requirements: 3.7, 12.5, 14.1, 14.5_

  - [ ] 1.2 Implement the typed System Configuration and `ConfigProvider`
    - Create `config/system-config.ts` exporting a typed object with `satisfies SystemConfig`, containing no credentials, with all defaults from Requirement 13 (site coordinates, nominal tonnage and Tonnage Bounds per Vehicle Class, call sign to class map, free time and demurrage rate per loading site, low-stock thresholds, maximum concrete age and warning threshold, pool size and retry settings, reachability and send timeouts, backend base URL, Outbox re-send flag, beacon intervals, floor, jitter, quiet period, stale age, GPS fix age, no-contact timeout, position retention, ticket retry interval, maximum attempts, notes limit, Fragment Size, Downlink Backoff, reassembly timeout, poll interval, maximum ticket volume), the `pour` block (`volumeToleranceM3` default 0.5, `siteFreeMinutes` default 30, `siteRatePerMinuteTTD`, and `returnReasons` with codes `0x01` to `0x06`, their names and labels, never listing `0x00`), the ready-mix Vehicle Class with kind `READY_MIX`, and the `server` block (`radioBufferMaxFrames` default 5000, `operationalDayOffsetMinutes` default -240)
    - Implement `validateConfig()` (nominal tonnage within class bounds, Fragment Size 16 to 248, notes limit at most 255, no credential keys, return reason codes unique, above `0x00`, and at most `0xFF`, Volume Tolerance, Site Free Time, and Site Demurrage rate not negative) and convert the Volume Tolerance once to integer tenths with `Math.round(volumeToleranceM3 * 10)`
    - Implement `src/server/config-provider.ts` that loads and validates the config, hot-reloads on file change, keeps the previous valid config on a failed reload, and records an `event_log` entry through a callback
    - Read MySQL host, port, user, and password only from environment variables
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 13.12, 13.13, 13.14, 13.15, 13.16, 13.17, 13.18, 13.19, 13.20, 13.21, 13.22, 13.23, 13.24, 13.25, 13.26, 13.27, 14.10_

  - [ ]* 1.3 Write property test for configuration validation
    - **Property 40: Configuration validation**
    - Cover the return reason list (unique codes, no `0x00`) and negative Volume Tolerance, Site Free Time, and Site Demurrage rate
    - **Validates: Requirements 13.9, 13.21, 13.22, 13.25, 13.26, 13.27**

  - [ ] 1.4 Implement the custom Node server and service container
    - Create `server.ts`: `http.Server` that delegates to the Next.js request handler, a `ws` `WebSocketServer` with `noServer: true`, and an `upgrade` listener for the path `/ws` only (leave Next.js HMR upgrades alone)
    - Create `src/server/container.ts` that builds the service container once, stores it on `globalThis.__ghostlink`, and exposes `getServices()` for route handlers
    - Start listening even when MySQL is down, and define the hooks where schedulers start and migrations run when the pool first connects
    - _Requirements: 7.1, 7.2, 14.15, 14.17_

- [ ] 2. Checkpoint - Bootstrap complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 3. Frame protocol v0x02
  - [ ] 3.1 Implement protocol types, constants, CRC-16, and Frame ID
    - Create `src/protocol/types.ts` (single source of truth: version `0x02`, source and destination codes, status codes `0xA0`-`0xA3`, `0xB0`, `0xC0`, `0xC1`, the ready-mix codes `0xD0` `ARRIVED_ON_SITE`, `0xD1` `POUR_STARTED`, `0xD2` `POUR_COMPLETE`, `0xD3` `RETURNED_TO_PLANT`, frame and payload types), `return-reasons.ts` (Return Reason Codes `0x00` `NONE`, `0x01` `CUSTOMER_REFUSED`, `0x02` `SITE_NOT_READY`, `0x03` `EXCESS_ORDER`, `0x04` `REJECTED_QUALITY`, `0x05` `HYDRATION_EXPIRED`, `0x06` `OTHER`, any other byte structurally valid), `constants.ts`, `crc16.ts` (CRC-16/CCITT-FALSE, check value `0x29B1`), and `frame-id.ts` (`callSign:seq(5 digits):timestamp`, derived from header fields only)
    - _Requirements: 3.2, 3.3, 3.4, 3.5, 3.7, 3.8, 3.9, 3.10, 3.18, 3.27, 3.28, 3.31_

  - [ ] 3.2 Implement payload codecs
    - Create `loaded-payload.ts` (2-byte tonnage tenths, length byte 0-16, ASCII `[A-Za-z0-9-]`, exact length check), `beacon-payload.ts` (speed capped at 255, heading 0-359, last status `0x00`, `0xA0`-`0xA3`, or `0xD0`-`0xD3`), and the Ticket ACK payload codec (Ticket ID and revision, 5 bytes)
    - Create `ticket-ref-payload.ts` (5 bytes for `0xD0`, `0xD1`, `0xD3`: Ticket ID uint32 and revision uint8, `0`/`0` meaning no ticket) and `pour-payload.ts` for `0xD2` (Ticket ID, revision, Volume Poured and Volume Returned as uint16 tenths of m³, Return Reason Code byte, signee length N from 0 to 32, UTF-8 signee, payload length exactly `11 + N`, invalid UTF-8 rejected)
    - Do not check tonnage bounds, volume sums, or the reason list in the codecs (these are backend business rules, so a structurally valid `0xD2` is never a protocol error because of its volumes)
    - _Requirements: 3.11, 3.12, 3.15, 3.16, 3.17, 3.24, 3.29, 3.30, 3.31_

  - [ ] 3.3 Implement frame encoding and `parseFrame`
    - Create `src/protocol/frame.ts` with big-endian `encodeFrame` and `parseFrame` validating in this order: length 31-286, version, CRC, allowed status code, payload shape per status
    - Support the `0xC0` header layout (source and destination `0x0000`, lat/lon `0.0`), and return a typed rejection reason for each failure
    - Take a `mode` option: `decode` accepts `0xA0`-`0xA3`, `0xB0`, `0xC0`, `0xC1`, and `0xD0`-`0xD3`, and `ingest` accepts the same list without `0xC0`, and both reject every other code and any `0xD0`-`0xD3` frame whose payload does not match its layout
    - Carry the call sign, selected route, GPS fix, and per-call-sign Sequence Number in `0xD0`-`0xD3` headers with version `0x02`, and encode a `POUR_COMPLETE` frame to identical bytes whatever Transport is used
    - _Requirements: 3.1, 3.6, 3.8, 3.12, 3.13, 3.14, 3.17, 3.19, 3.20, 3.24, 3.25, 3.26, 3.32, 3.33, 3.34_

  - [ ] 3.4 Implement Ticket Body codec and fragmentation
    - Create `ticket-body.ts` (action, batch time, site lat/lon float32, volume tenths, mix design, customer, job site, notes with UTF-8 length bytes) and `fragment.ts` (`fragment(body, fragSize)` for sizes 16 to 248, ascending index, concatenation equals body)
    - Add the `0xC0` payload codec (Ticket ID, revision, fragment index, fragment count, fragment of 1 to 248 bytes)
    - _Requirements: 3.20, 3.21, 3.22_

  - [ ] 3.5 Implement the `Reassembler`
    - Create `src/protocol/reassembler.ts` keyed by `ticketId:revision`: accept fragments in any order, ignore repeated indexes, discard on a differing fragment count (held fragments and the new fragment), discard a partial when a higher revision of the same Ticket ID arrives or when held longer than the reassembly timeout, complete when indexes `0..count-1` are present, then parse the Ticket Body
    - Accept an injected clock so timeouts are testable
    - _Requirements: 3.23, 33.7, 33.8, 33.9_

  - [ ]* 3.6 Write property test for Frame ID derivation
    - **Property 2: Frame ID derives from header fields only**
    - **Validates: Requirements 3.9, 3.27, 12.9, 19.1**

  - [ ]* 3.7 Write property test for CRC-16 single-byte detection
    - **Property 3: CRC-16 detects any single-byte difference**
    - **Validates: Requirements 3.5, 12.2**

  - [ ]* 3.8 Write property test for reassembly of inconsistent partials
    - **Property 30: Reassembly discards inconsistent partials**
    - **Validates: Requirements 3.23, 33.7, 33.8, 33.9**

  - [ ]* 3.9 Write unit tests for the protocol module
    - CRC check value `0x29B1`, 286-byte maximum frame, rejection of every unlisted status code, rejection of malformed `LOADED`, beacon, `0xC0`, and `0xC1` payloads, largest Ticket Body (418 bytes) at Fragment Size 16 gives 27 fragments
    - `0xD0`, `0xD1`, `0xD3` frames are 36 bytes, a `0xD2` frame is 42 to 74 bytes, a `0xD2` with N above 32, a wrong length, or an invalid UTF-8 signee is rejected by both modes, `0xD2` with any reason byte and any volumes parses, the beacon last status accepts `0xD0`-`0xD3`, and `0xC0` is accepted by `decode` and rejected by `ingest`
    - _Requirements: 3.5, 3.11, 3.13, 3.14, 3.17, 3.20, 3.25, 3.26, 3.29, 3.30, 3.31, 3.33_

- [ ] 4. Checkpoint - Protocol layer complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 5. AFSK modem and channel-busy detection
  - [ ] 5.1 Implement the AFSK modulator and HDLC/NRZI framing
    - Create `src/modem/nrzi-hdlc.ts` (bit stuffing after five 1-bits, `0x7E` flags, LSB-first bytes, NRZI where a `0` toggles the tone)
    - Create `src/modem/modulator.ts` (`AfskModulator`): 1200 Hz mark and 2200 Hz space, single phase accumulator for continuous phase, fractional bit-phase for non-integer samples per bit, 300 ms preamble, amplitude 0.8, 5 ms raised-cosine ramps, `load`, `render(128-sample quantum)`, and `abort`
    - _Requirements: 1.1, 1.2, 1.3, 1.5_

  - [ ] 5.2 Implement the AFSK demodulator
    - Create `src/modem/demodulator.ts` (`AfskDemodulator`): quadrature mixing at 1200 and 2200 Hz with a sliding window, digital PLL clock recovery (inertia 0.74 locked, 0.50 searching), NRZI decode, `0x7E` flag detection, de-stuffing, and validation through the shared `parseFrame`
    - Emit `{type:"frame", bytes}` within one quantum of the closing flag and `{type:"discard", reason}` on failure
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 3.6, 3.13, 3.14, 3.17, 3.25_

  - [ ] 5.3 Implement the Channel Activity Detector
    - Create `src/modem/channel-activity.ts`: every 20 ms compute broadband RMS and 1200/2200 Hz Goertzel energy, keep an exponential noise-floor average over quiet windows, report busy above `floor x 3` (RMS) or `floor x 6` (tone energy), stay busy until quiet for `quietPeriodMs`, and report `unavailable` when microphone permission is missing or the app is emitting audio
    - _Requirements: 13.17, 13.24, 23.3, 23.4, 32.10_

  - [ ] 5.4 Implement the AudioWorklet wrappers and modem host
    - Create `afsk-encoder.worklet.ts` and `afsk-decoder.worklet.ts` as thin wrappers over the classes, and `modem-host.ts` that creates the `AudioContext` at the native sample rate, passes `sampleRate` through `processorOptions`, starts the encoder on the next 128-sample quantum after a `tx` message, supports `abort`, and captures the microphone with `echoCancellation`, `noiseSuppression`, and `autoGainControl` all set to false
    - Surface an `AUDIO_FAULT` result when `addModule` or node creation fails, and a permission-denied result when microphone access is refused
    - Make the host usable by both the Driver App and the Dispatch Dashboard
    - _Requirements: 1.1, 1.4, 1.6, 1.7, 2.1, 2.6, 2.8, 23.7_

  - [ ]* 5.5 Write property test for the frame round trip over bytes and AFSK audio
    - **Property 1: Frame round trip over bytes and AFSK audio**
    - Cover status frames, `LOADED` with tonnage and Scale Ticket Number, beacons with last status `0x00`, `0xA0`-`0xA3`, and `0xD0`-`0xD3`, Ticket ACKs, Ticket Downlink fragments, ready-mix frames `0xD0`, `0xD1`, `0xD3` with any Ticket ID and revision, and `POUR_COMPLETE` `0xD2`, at 44.1 kHz and 48 kHz
    - **Validates: Requirements 1.2, 1.3, 1.5, 2.2, 2.3, 3.1, 3.9, 3.11, 3.12, 3.15, 3.19, 3.20, 3.24, 3.27, 3.28, 3.29, 3.32, 3.34, 12.1, 12.9, 12.12, 12.18, 22.5, 29.7**

  - [ ]* 5.6 Write property test for corrupted frame rejection
    - **Property 4: Corrupted frames are rejected by the decoder**
    - **Validates: Requirements 2.4, 3.6, 12.4**

  - [ ]* 5.7 Write property test for encoder amplitude and phase continuity
    - **Property 5: Encoder output is amplitude bounded**
    - **Validates: Requirements 1.3, 12.3**

  - [ ]* 5.8 Write property test for the ticket round trip through fragments, bytes, and audio
    - **Property 27: Ticket round trip through fragments, bytes and audio**
    - **Validates: Requirements 3.21, 3.22, 3.23, 12.23, 32.6**

  - [ ]* 5.9 Write modem unit and statistical tests
    - Seeded test with white noise at 10 dB SNR over 1000 frames at 44.1 kHz and 48 kHz asserting a frame error rate of at most 1%
    - Worklet smoke test with a mocked `AudioWorkletProcessor`, `abort` stops output at the next quantum, channel-busy detector busy/quiet/unavailable transitions
    - _Requirements: 1.4, 2.7, 23.3, 23.7_

- [ ] 6. Checkpoint - Modem layer complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 7. MySQL persistence
  - [ ] 7.1 Define the Drizzle schema and generate migrations
    - Create `src/server/db/schema.ts` for frames (unique `frame_id`, channel, tonnage fields, `tonnage_in_bounds`, `dup_count`), trucks, positions (unique `frame_id`), inventory, demurrage events, tonnage log (source, scale ticket, corrected flag), tonnage corrections (unique correction ID), hydration timers, alerts, tickets (unique `ticket_id` + `revision`), ticket delivery attempts, `ticket_downlink_counters`, and `event_log`
    - Use InnoDB, `utf8mb4`, and UTC `DATETIME(3)` for every timestamp, store tonnage and inventory as integer tenths and charges as integer cents
    - Add `pour_records` (unique `uq_pour_ticket` on `ticket_id` with no foreign key, ticket revision, ordered tenths, arrival, pour start, pour complete, and return times, poured and returned tenths, reason code, signee, channel, return plant code, On-Site Wait and Pour Duration seconds, corrected flag), `returned_concrete` (unique `uq_returned_ticket` on `ticket_id`, plant code, volume tenths, reason code, return time, Disposition `PENDING`/`REUSED`/`WASTED`/`CREDITED`, disposition actor and time), and `volume_audit` (unique nullable `correction_id` as `uq_volume_correction_id`, actor kind `DISPATCHER`/`DRIVER`, actor, UTC time, old and new volumes and reason, result snapshot)
    - Extend existing tables: `demurrage_events` gets `kind` (`LOADING` default, `SITE`), `ticket_id` (unique), `updated_at`, and a nullable `frame_id`, `alerts` gets `ticket_id`, `detail`, and the `VOLUME_REVIEW` type, `tickets` gets a nullable `batching_plant` enum (`CONCRETE_PLANT_1` to `CONCRETE_PLANT_5`), and `frames.status` allows `0xD0`-`0xD3`
    - Generate the base migration and then one additive migration named `pour_returned_concrete` with `drizzle-kit` into `drizzle/`, so it applies to a populated database without backfill
    - _Requirements: 3.9, 8.6, 9.6, 14.2, 14.3, 14.4, 14.5, 14.6, 28.2, 28.5, 30.3, 30.11, 31.3, 32.7, 32.19, 10.4, 36.15, 37.7, 38.4, 38.8_

  - [ ] 7.2 Implement the connection pool, retry backoff, migrations, and health
    - Create `pool.ts` (`mysql2/promise` pool sized from config, `utf8mb4`, `timezone: "Z"`, `SET time_zone = '+00:00'` on each connection, credentials from environment variables), `retry.ts` (pure exponential backoff schedule bounded by initial delay, maximum delay, and maximum attempts), `migrate.ts` (apply migrations on first successful connect), and a health probe
    - _Requirements: 13.8, 14.1, 14.3, 14.10, 14.11, 14.12, 14.19, 14.20_

  - [ ] 7.3 Define the `AgentRepo` interface and `InMemoryRepo`
    - Create the transaction-scoped `AgentRepo` interface in `src/server/db/` covering frames, trucks, positions, inventory, demurrage, tonnage log, corrections and audit, hydration timers (including `cancelHydration`), alerts (including `resolveVolumeAlerts`), tickets, attempts (including `clearTicketRetries`), downlink counters, Pour Records (get, upsert, and row lock by Ticket ID), Site Demurrage (`upsertSiteDemurrage`), Returned Concrete Records (`getReturnedConcrete`, `upsertReturnedConcrete`), and Volume Audit Entries (`insertVolumeAudit`, `findVolumeAuditByCorrectionId`)
    - Implement `memory-repo.ts` with transactional rollback and an injectable failure hook, used by property tests, and enforce the same unique keys as MySQL (Ticket ID on Pour Records, Returned Concrete Records, and Site Demurrage, Correction ID on Volume Audit Entries)
    - _Requirements: 14.8, 14.9, 14.13, 36.15, 37.7_

  - [ ] 7.4 Implement `DrizzleRepo` with transactions and deduplication
    - Create `drizzle-repo.ts`: `INSERT ... ON DUPLICATE KEY UPDATE dup_count = dup_count + 1` for frames and positions, treating affected rows `1` as new and `2` as duplicate (roll back and return duplicate), single-transaction writes for a frame and all resulting state changes, rollback on any failure, up to 3 retries on deadlock, and restore of all state on startup
    - Keep the stored Channel of the first receipt unchanged on a duplicate
    - Grant the application user only `INSERT` and `SELECT` on `tonnage_corrections` and `volume_audit`, and `SELECT`, `INSERT`, and `UPDATE` without `DELETE` on `pour_records` and `returned_concrete`
    - Implement the pour repository methods with `INSERT ... ON DUPLICATE KEY UPDATE` on the Ticket ID of `pour_records`, `returned_concrete`, and the Site Demurrage row, row locks (`SELECT ... FOR UPDATE`) on the latest ticket revision and the Pour Record, and a `volume_audit` insert that returns the stored result snapshot for a repeated Correction ID
    - _Requirements: 14.6, 14.7, 14.8, 14.9, 14.13, 19.1, 19.2, 19.3, 28.1, 28.3, 28.4, 30.11, 36.15, 37.1, 37.7, 38.4, 38.8_

  - [ ] 7.5 Implement the Radio Frame Buffer
    - Create `src/server/ingest/radio-buffer.ts`: bounded in-memory FIFO (`radioBufferMaxFrames`, default 5000, drop oldest and log on overflow), a 5-second `SELECT 1` probe while degraded, and an ordered flush that keeps the original `receivedAt` and stops at the first connection error keeping the remainder
    - Accept the ingest function as a dependency (wired in task 9.6)
    - _Requirements: 14.17, 14.18, 28.7_

  - [ ]* 7.6 Write property test for connection retry backoff
    - **Property 38: Connection retry backoff**
    - **Validates: Requirements 14.12**

  - [ ]* 7.7 Write property test for Radio Frame Buffer ordering
    - **Property 37: Radio Frame Buffer preserves order**
    - **Validates: Requirements 14.17, 14.18, 28.7**

  - [ ]* 7.8 Write repository contract and MySQL integration tests
    - One contract suite run against `InMemoryRepo` and, when `MYSQL_TEST_URL` is set, `DrizzleRepo`
    - Integration checks: engine, charset, and `DATETIME(3)` of every table, migrations apply to an empty database, unique `frame_id` and `ON DUPLICATE KEY` row counts, rollback with a forced failure, privilege check that `tonnage_corrections` and `volume_audit` reject `UPDATE` and `DELETE` and that `pour_records` and `returned_concrete` reject `DELETE`
    - Migration checks: the `pour_returned_concrete` migration applies to a database that already holds frames, tickets, demurrage events, and alerts, existing demurrage rows get `kind = 'LOADING'`, the unique indexes `uq_pour_ticket`, `uq_returned_ticket`, and `uq_volume_correction_id` reject duplicates, and `tickets.batching_plant` accepts null and the five plant codes
    - _Requirements: 14.2, 14.3, 14.5, 14.6, 14.7, 14.9, 30.11, 36.15, 37.7, 38.8_

- [ ] 8. Checkpoint - Persistence layer complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Kiro Crew Agent and ingest
  - [ ] 9.1 Implement the agent core, beacon and ACK handling, last-seen, and no-contact
    - Create `src/server/agent/crew-agent.ts` as deterministic rules over `AgentRepo`, reading config per frame from `ConfigProvider`
    - Update truck `last_seen_at` and position for status frames (when lat/lon are not both `0.0`) and beacons, ignore a beacon whose timestamp is older than the latest stored position for the displayed position while still storing the row
    - Exclude Position Beacons and Ticket ACK Frames from inventory, demurrage, tonnage, hydration, alert, and most-recent-status processing
    - Implement the pure `noContact(lastSeen, now, timeout)` function and its clearing on any new frame
    - For ready-mix frames `0xD0`-`0xD3` run the common step (store the status as the most recent load status, last-seen time, and position) and dispatch to the pour tracking rule added in task 9.23, and keep these frames out of inventory and tonnage processing
    - _Requirements: 13.6, 36.13, 27.1, 27.2, 27.3, 27.7, 28.1, 28.8, 28.9, 32.20, 32.21_

  - [ ] 9.2 Implement inventory, tonnage log, and low-stock and Tonnage Review alerts
    - Create `inventory.ts` and `alerts.ts`: on `DUMPED_AT_HOPPER` from a dump truck, link the most recent unconsumed `LOADED` frame of the same call sign, use the entered Net Tonnage with Tonnage Source `ENTERED`, otherwise use the nominal tonnage with `ESTIMATED` (no `LOADED`, empty-payload `LOADED`, consumed `LOADED`, or a `LOADED` carrying a Tonnage Review Alert)
    - Increment the plant inventory counter of the aggregate matching the source code (quartzite or limestone, kept separate), write the tonnage log entry with the same tonnage and source, the Scale Ticket Number, GPS, and timestamp, and link a Tonnage Review Alert to the new entry
    - Emit one low-stock alert per plant and aggregate when the level falls below the threshold and no unacknowledged alert exists, and support alert acknowledgement
    - Implement the cumulative per source-destination tonnage for the operational day with its `ESTIMATED` portion
    - _Requirements: 8.1, 8.2, 8.3, 8.5, 8.6, 10.1, 10.2, 10.3, 10.4, 10.6, 10.7, 30.17_

  - [ ] 9.3 Implement demurrage
    - Create `demurrage.ts`: record the loading timestamp on a dump truck `LOADED`, record departure on `EN_ROUTE`, compute `excessMin = ceil((waitSec - freeMinutes*60)/60)` and the charge in integer cents using the loading site's free time and rate, emit one event with call sign, loading site, free time, actual wait, excess minutes, and charge, and emit no event for a repeated `EN_ROUTE` without a new `LOADED`
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.6_

  - [ ] 9.4 Implement hydration timers
    - Create `hydration.ts`: on a ready-mix `LOADED` start a timer with expiry equal to the latest qualifying ticket batch time (ticket Status `SENT` or `ACKNOWLEDGED`, batch time at or before the `LOADED` timestamp) plus the maximum concrete age, otherwise the `LOADED` time plus the maximum concrete age
    - Emit an expiry event at once when the expiry is not after the processing time, a warning event at once when the remaining time is above zero and within the warning threshold, persist timers, and mark each event as written once
    - End the countdown only through `cancelHydration(callSign)` (`UPDATE ... SET state = 'CANCELLED' WHERE call_sign = ? AND state = 'ACTIVE'`), which the pour tracking rule calls on `POUR_COMPLETE`. A `DUMPED_AT_HOPPER` frame leaves a ready-mix timer unchanged, a timer expires only when no `POUR_COMPLETE` was processed for the call sign before the expiry time, and a `POUR_COMPLETE` after the timer is `EXPIRED` leaves the expiry alert in place
    - _Requirements: 11.1, 11.3, 11.4, 11.5, 11.7, 11.8, 11.9, 36.4_

  - [ ] 9.5 Implement tonnage corrections with audit
    - Create `corrections.ts` with `applyCorrection({correctionId, tonnageLogId, newTenths, dispatcher})` in one transaction: lock the entry, return the first result for a repeated Correction ID, return 200 with no audit or inventory change when the new tonnage equals the current tonnage, validate bounds, 0.1 t resolution, and a dispatcher name of 1 to 64 characters, update tonnage, set Tonnage Source `ENTERED` and the corrected flag, write one Tonnage Audit Entry (dispatcher, UTC time, old, new), adjust inventory by the delta, re-evaluate low-stock, and resolve the linked Tonnage Review Alert
    - Roll back everything on any write failure
    - _Requirements: 30.4, 30.5, 30.6, 30.7, 30.8, 30.9, 30.10, 30.11, 30.12, 30.18_

  - [ ] 9.6 Implement `IngestService`
    - Create `src/server/ingest/ingest-service.ts` with `ingest(bytes, channel, receivedAt)`: `parseFrame`, reject `0xC0` and unprovisioned call signs, check the Vehicle Class Tonnage Bounds after parsing (an out-of-bounds `LOADED` is accepted, stored with `tonnage_in_bounds = 0`, starts timers normally, and records one Tonnage Review Alert in the same transaction), accept `0xD0`-`0xD3` frames and reject a malformed `0xD0`-`0xD3` payload with 400 (a `0xD2` frame never gets 400 because of its volume values, an unknown Ticket ID, a cancelled ticket, or the reason code, so the suspect-volume checks run in the agent and end in a Volume Review Alert in the same transaction), run the transaction (frame or position row, truck update, agent rules), collect events during the transaction and publish them after commit, return `accepted` or `duplicate` with HTTP 200 either way, and map errors to 400 (with field), 503 (connection errors), or 500
    - Wire the Radio Frame Buffer to `ingest` for the `RADIO` channel
    - _Requirements: 3.13, 3.14, 3.17, 3.25, 3.26, 14.7, 14.8, 14.9, 14.15, 14.17, 16.10, 19.2, 19.3, 19.4, 19.5, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 27.8, 30.1, 30.2, 30.3, 3.33, 12.30, 36.6, 36.10_

  - [ ] 9.7 Implement the `Scheduler`
    - Create `src/server/scheduler.ts`: one timer wheel for hydration warning and expiry (reloaded and re-armed with remaining time on startup, and never re-arming a timer already `CANCELLED` by a `POUR_COMPLETE`), the 10-second no-contact sweep, the daily Position Retention delete, and the radio buffer probe, and register it in the container so it starts after the first successful connection
    - Leave an extension point for ticket retries (added in task 14.2)
    - _Requirements: 11.7, 14.13, 14.18, 28.6, 28.8_

  - [ ]* 9.8 Write property test for beacons and ACKs leaving operational state unchanged
    - **Property 10: Beacons and Ticket ACKs do not change operational state**
    - **Validates: Requirements 12.14, 27.2, 27.3, 32.20**

  - [ ]* 9.9 Write property test for the no-contact flag
    - **Property 14: No-contact flag matches elapsed time**
    - **Validates: Requirements 12.17, 28.8, 28.9**

  - [ ]* 9.10 Write property test for out-of-order beacons
    - **Property 15: Out-of-order beacons never move the current position**
    - **Validates: Requirements 27.7, 28.1**

  - [ ]* 9.11 Write property test for entered tonnage driving inventory
    - **Property 16: Entered tonnage drives inventory and the haul log**
    - **Validates: Requirements 8.1, 8.2, 10.1, 10.2, 10.3, 10.7, 12.19**

  - [ ]* 9.12 Write property test for the estimated tonnage fallback
    - **Property 17: Missing tonnage falls back to nominal and is marked estimated**
    - **Validates: Requirements 8.1, 10.1, 10.6, 10.7, 12.20**

  - [ ]* 9.13 Write property test for out-of-bounds `LOADED` tonnage
    - **Property 18: Out-of-bounds LOADED tonnage is accepted and flagged**
    - **Validates: Requirements 30.1, 30.2, 30.17, 30.18**

  - [ ]* 9.14 Write property test for demurrage arithmetic
    - **Property 22: Demurrage charge arithmetic**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4**

  - [ ]* 9.15 Write property test for hydration expiry
    - **Property 23: Hydration expiry derives from the batch time or the load time**
    - Cover the end of the countdown by `POUR_COMPLETE` (and not by `DUMPED_AT_HOPPER`) and expiry only when no `POUR_COMPLETE` was processed before the expiry time
    - **Validates: Requirements 11.1, 11.3, 11.4, 11.5, 11.8, 11.9, 36.4**

  - [ ]* 9.16 Write property test for low-stock alerting
    - **Property 24: Low-stock alerting**
    - **Validates: Requirements 8.2, 8.3**

  - [ ]* 9.17 Write property test for tonnage correction idempotence
    - **Property 20: Tonnage correction applies its delta exactly once**
    - **Validates: Requirements 12.21, 30.5, 30.6, 30.7, 30.8, 30.10**

  - [ ]* 9.18 Write property test for correction validation
    - **Property 21: Correction validation**
    - **Validates: Requirements 30.4, 30.9**

  - [ ]* 9.19 Write property test for ingest idempotence across channels
    - **Property 8: Ingest is idempotent across channels and orders**
    - **Validates: Requirements 6.7, 6.8, 7.6, 12.8, 12.10, 12.15, 14.7, 19.2, 19.3, 19.4, 19.5, 27.6, 28.3**

  - [ ]* 9.20 Write property test for CRC-gated ingest
    - **Property 9: Ingest accepts a frame if and only if its CRC is valid**
    - Include malformed `0xD0`-`0xD3` payloads and the `0xC0` and unlisted status codes
    - **Validates: Requirements 3.13, 3.14, 3.17, 3.25, 3.26, 3.33, 12.11, 20.4, 20.5, 20.6**

  - [ ] 9.21 Implement Site Demurrage
    - Create `src/server/agent/site-demurrage.ts`: after timings are recomputed with an On-Site Wait, compute `excessMin = ceil((onSiteWaitSec - siteFreeMinutes * 60) / 60)` and `chargeCents = excessMin * round(siteRatePerMinuteTTD * 100)`, and when `excessMin > 0` call `upsertSiteDemurrage` keyed by Ticket ID with the call sign, Ticket ID, job site name as the site (`UNKNOWN` for an unknown ticket), Site Free Time, wait, excess minutes, and charge
    - Write no event when the wait is within the Site Free Time, keep exactly one event per Ticket ID, and update the same row in place (and mark it for re-broadcast) when a later out-of-order frame changes the wait
    - Read the Site Free Time and rate from the `pour` block through `ConfigProvider` on each frame
    - _Requirements: 9.7, 9.8, 36.8, 36.9_

  - [ ] 9.22 Implement the returned concrete rule and disposition
    - Create `src/server/agent/returned-concrete.ts` with `syncReturnedConcrete(pour)`: when a record exists update only its volume and reason (Disposition unchanged), otherwise create exactly one record when the Volume Returned is above zero and a return time is set, in either processing order of `POUR_COMPLETE` and `RETURNED_TO_PLANT`, with plant code taken from the `RETURNED_TO_PLANT` destination when it is `CONCRETE_PLANT_1`-`5`, else the ticket Batching Plant, else `UNASSIGNED`, and Disposition `PENDING`
    - Implement `setDisposition({id, disposition, dispatcher})`: accept `REUSED`, `WASTED`, or `CREDITED` with a dispatcher name of 1 to 64 characters, store the Disposition, dispatcher name, and UTC time, return 404 for a missing record and 400 with no change otherwise, and collect a `returned` event for broadcast after commit
    - _Requirements: 36.16, 37.1, 37.2, 37.3, 37.5, 37.6, 37.8_

  - [ ] 9.23 Implement the pour tracking rule
    - Create `src/server/agent/pour-tracking.ts` with `applyPourFrame(f, ctx)` for `0xD0`-`0xD3`, run inside the ingest transaction and called from `crew-agent.ts`: link a frame to the ticket by non-zero Ticket ID (a frame with Ticket ID `0` creates no Pour Record), keep the highest revision named and the ordered volume of that revision, create the Pour Record for an unknown non-zero Ticket ID
    - Merge order-independently: `arrived_at` and `pour_started_at` with `min`, `returned_at` with `min` plus the return plant code, and recompute `onSiteWaitSec` and `pourDurationSec` as `max(0, difference)` in whole seconds, then run Site Demurrage (task 9.21) and `syncReturnedConcrete` (task 9.22)
    - Implement `setTicketStatusForward` as the only ticket status writer: `ARRIVED_POURING` from `CREATED`, `SENT`, `ACKNOWLEDGED`, `COMPLETED` from those and `ARRIVED_POURING`, and `CANCELLED` and `COMPLETED` never changed
    - Implement `POUR_COMPLETE` completion: the first completion stores poured, returned, reason, signee, pour complete time, and Channel, moves the ticket to `COMPLETED`, calls `clearTicketRetries`, calls `cancelHydration(callSign)` (also when the frame cannot be linked), and writes a Volume Audit Entry when a prior dispatcher correction values change. A frame with a later timestamp replaces the values as a driver re-entry with one `DRIVER` audit entry when values change and no repeat of the status change, retry clearing, or hydration cancel. A frame with an equal or earlier timestamp leaves the Pour Record unchanged
    - Implement the suspect checks `OVER_TOLERANCE`, `UNLINKED`, `TICKET_CANCELLED`, and `REASON_INVALID`, and when any is true insert one `VOLUME_REVIEW` alert for the frame (unique on type and frame ID, with call sign, Ticket ID, ticket volume, poured, returned, tolerance, and conditions) in the same transaction while still recording the volumes
    - Leave inventory, tonnage log, and loading demurrage untouched, and collect `pour`, `ticket`, `returned`, and `alert` events for publication after commit
    - _Requirements: 11.4, 36.1, 36.2, 36.3, 36.4, 36.5, 36.6, 36.8, 36.10, 36.11, 36.12, 36.13, 36.14, 36.15, 36.16_

  - [ ] 9.24 Implement volume corrections
    - Create `src/server/agent/volume-corrections.ts` with `applyVolumeCorrection({correctionId, ticketId, newPouredTenths, newReturnedTenths, newReasonCode?, dispatcher})` in one transaction: validate before any write (both volumes non-negative tenths, sum at most the latest ticket volume plus the Volume Tolerance, reason in the configured list when the Volume Returned is above zero and `NONE` when it is zero, dispatcher name of 1 to 64 characters, 400 naming the field, 404 for an unknown ticket), lock the latest ticket revision and the Pour Record, return the stored result for a repeated Correction ID (409 when the ID belongs to another ticket), return 200 with no audit entry when the values are unchanged
    - Otherwise update the Pour Record and set the corrected flag (or create it with empty times and leave the Ticket Status unchanged), insert one Volume Audit Entry with old and new values, call `syncReturnedConcrete`, and call `resolveVolumeAlerts(ticketId)`, rolling back everything on any write failure and publishing `pour` and `returned` events after commit
    - _Requirements: 36.7, 37.3, 38.2, 38.3, 38.4, 38.5, 38.6, 38.7, 38.9_

  - [ ]* 9.25 Write property test for POUR_COMPLETE ingest idempotence
    - **Property 44: POUR_COMPLETE ingest is idempotent across channels and orders**
    - Deliver `POUR_COMPLETE` and `RETURNED_TO_PLANT` frames over both Channels in any order and any number of times through `IngestService`
    - **Validates: Requirements 12.31, 19.2, 19.3, 36.10, 37.1**

  - [ ]* 9.26 Write property test for volume correction applied exactly once
    - **Property 45: Volume correction applies exactly once**
    - Include repeated and concurrent submissions of one Correction ID, an unchanged correction, a ticket with no Pour Record, and an injected write failure
    - **Validates: Requirements 12.32, 37.3, 38.2, 38.3, 38.4, 38.5, 38.7**

  - [ ]* 9.27 Write property test for completion once and no status regression
    - **Property 46: Completion happens once and the ticket never regresses**
    - **Validates: Requirements 12.33, 36.2, 36.3, 36.4, 36.5**

  - [ ]* 9.28 Write property test for the latest POUR_COMPLETE timestamp
    - **Property 47: The latest POUR_COMPLETE timestamp wins**
    - **Validates: Requirements 12.34, 36.11, 36.12**

  - [ ]* 9.29 Write property test for pour timings and Site Demurrage
    - **Property 48: Pour timings and Site Demurrage arithmetic**
    - **Validates: Requirements 9.7, 9.8, 36.8, 36.9**

  - [ ]* 9.30 Write property test for the Returned Concrete Record plant and content
    - **Property 49: Returned Concrete Record plant and content**
    - **Validates: Requirements 36.16, 37.1, 37.2, 37.3**

  - [ ]* 9.31 Write property test for pour frames leaving inventory and tonnage unchanged
    - **Property 50: Pour frames do not touch inventory or tonnage**
    - **Validates: Requirements 36.13, 11.4**

  - [ ]* 9.32 Write unit tests for pour tracking
    - Ticket ID `0` and unknown Ticket ID `POUR_COMPLETE` give a Volume Review Alert and a cancelled hydration timer, a cancelled ticket records volumes and keeps its status, a Volume Returned above zero with reason `NONE` raises `REASON_INVALID`, the Site Demurrage example from the design, a `RETURNED_TO_PLANT` before `POUR_COMPLETE` creates one record, and a correction acknowledges and resolves the Volume Review Alert
    - _Requirements: 36.4, 36.5, 36.6, 36.7, 37.1, 9.7_

- [ ] 10. Checkpoint - Agent and ingest complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 11. REST API routes
  - [ ] 11.1 Implement route helpers
    - Create shared helpers for route handlers: `getServices()` access, query parameter parsing and validation (`limit`, `offset`, ISO 8601 UTC `from` and `to`, `from` later than `to`), and error mapping to 400 (naming the field), 404, 409, and 503
    - _Requirements: 21.7, 21.8, 28.12, 34.9_

  - [ ] 11.2 Implement the ingest and health routes
    - Create `src/app/api/frames/route.ts` (`POST` raw `application/octet-stream`, Channel `INTERNET`, and `GET` paged list with Frame ID and Channel), `src/app/api/frames/radio/route.ts` (Channel `RADIO`, 202 `{buffered:true}` when buffered), and `src/app/api/health/route.ts` (`{server:"ok", db:"ok"|"unavailable"}`)
    - _Requirements: 6.9, 14.14, 14.15, 14.19, 14.20, 16.10, 19.4, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 21.2, 21.3, 27.8, 27.9, 30.1, 30.2_

  - [ ] 11.3 Implement the query routes
    - Create routes for `GET /api/fleet` (with last-seen and `noContact`), `GET /api/reports` (loading and Site Demurrage events, tonnage entries with source, Scale Ticket Number, corrected indicator, Pour Records, and Returned Concrete Records), `GET /api/inventory`, `GET /api/alerts` (including Tonnage Review and Volume Review alerts), `POST /api/alerts/{id}/ack`, `GET /api/positions`, and `GET /api/config` (public subset for the Driver App with the call sign Vehicle Class kind, `pour.volumeToleranceM3`, and `pour.returnReasons`, without the Site Free Time and rate)
    - _Requirements: 8.5, 13.13, 15.14, 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8, 21.9, 28.10, 28.11, 28.12_

  - [ ] 11.4 Implement the tonnage correction routes
    - Create `POST /api/tonnage/{id}/corrections` (200 with the updated entry, 400, 404, 409 when the Correction ID belongs to another entry, 503) and `GET /api/tonnage/{id}/audit` (ascending time order)
    - _Requirements: 30.9, 30.14, 30.15, 30.16_

  - [ ]* 11.5 Write route unit tests
    - Cover status codes 200, 202, 400, 404, 409, and 503 for each endpoint, paging, inclusive date ranges, and malformed or inverted ranges
    - _Requirements: 14.15, 20.4, 20.5, 20.6, 20.8, 21.7, 21.8, 28.12, 30.14, 30.16_

  - [ ] 11.6 Implement the volume report service and operational day
    - Create `src/server/reports/operational-day.ts` (day boundary from `server.operationalDayOffsetMinutes`, default -240, timestamps stay in UTC in MySQL) and `src/server/reports/volume-report.ts` (`VolumeReportService`): read-side queries for Pour Records, Returned Concrete Records, and daily sums of ordered volume, Volume Poured, and Volume Returned of the Pour Records whose pour complete time falls in the operational day, per Batching Plant (tickets without one grouped as `UNASSIGNED`) and per customer name, plus the total Site Demurrage charge
    - Expose the daily summary for the current day so `SyncHub` can include it in the snapshot
    - _Requirements: 39.2, 39.3, 39.4, 40.7_

  - [ ] 11.7 Implement the pour and returned concrete routes
    - Create routes: `GET /api/pours` (callSign, ticketId, inclusive `from`/`to` on the pour complete time, `limit`, `offset`, sorted by pour complete time descending), `GET /api/pours/{ticketId}` (ordered, poured, returned, reason, signee, arrival, pour start, pour complete, On-Site Wait, Pour Duration, corrected indicator), `GET /api/pours/{ticketId}/audit` (ascending time), `POST /api/pours/{ticketId}/corrections` (body `{correctionId, newPoured, newReturned, reasonCode?, dispatcher}` with one decimal, 200 with the updated record, 400, 404, 409, 503), `GET /api/returned-concrete` (disposition, plant, `from`, `to`, `limit`, `offset`, return time descending), `PATCH /api/returned-concrete/{id}/disposition` (200, 400, 404), and `GET /api/reports/volumes?from&to` (sums per operational day and plant and per operational day and customer, with total Site Demurrage)
    - Return 400 naming the field for a malformed or missing parameter, a violation of the correction or disposition rules, or `from` later than `to`, 404 for a missing ticket, Pour Record, or record, and 503 when MySQL is unavailable
    - _Requirements: 38.6, 40.1, 40.2, 40.3, 40.4, 40.5, 40.6, 40.7, 40.8, 40.9, 40.10_

  - [ ]* 11.8 Write route unit tests for the pour endpoints
    - Cover status codes 200, 400, 404, 409, and 503 for each endpoint of Requirement 40, paging, inclusive ranges, inverted ranges, a correction for a ticket with no Pour Record, and a reused Correction ID on another ticket
    - _Requirements: 38.4, 38.7, 40.1, 40.4, 40.8, 40.9, 40.10_

  - [ ]* 11.9 Write property test for volume correction validation
    - **Property 51: Volume correction validation**
    - **Validates: Requirements 38.1, 38.6**

  - [ ]* 11.10 Write property test for Disposition validation
    - **Property 52: Disposition validation**
    - **Validates: Requirements 37.5, 37.6**

  - [ ]* 11.11 Write property test for daily volume summaries
    - **Property 53: Daily volume summaries equal the sum of the Pour Records**
    - Compare the dashboard summary query with the `/api/reports/volumes` totals for the same day
    - **Validates: Requirements 39.2, 39.3, 39.4, 40.7**

- [ ] 12. Real-time sync (WebSocket and SSE)
  - [ ] 12.1 Implement `SyncHub`
    - Create `src/server/sync/sync-hub.ts` and `messages.ts`: `/ws` client registry for at least 10 concurrent clients, `snapshot {fleet, inventory, alerts, tickets, counts, hydration, tonnageToday, pours, returnedConcrete, volumeSummaryToday}` (the summary from `VolumeReportService`) before any event, broadcast of `frame`, `beacon`, `ack`, `ticket`, `tonnage`, `inventory`, `pour {pour, ticket}`, `returned {record}`, `demurrage {event}` (loading and Site Demurrage, created or updated), `alert`, `noContact`, and `counts` messages tagged with the Channel of first receipt, no event for a duplicate, server-side session counters (status frames, beacons, ACKs per Channel, discards), `decoder.discard` handling, the Transmit Station registry (one at a time, the previous station disabled), and the in-memory Driver Presence map
    - Publish within 150 ms after commit, in parallel with the HTTP response
    - _Requirements: 6.5, 6.6, 6.7, 6.8, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 27.4, 27.5, 30.13, 32.8, 32.21, 36.14, 37.8, 38.9, 39.5_

  - [ ] 12.2 Wire sync into the server and add the SSE and station routes
    - Attach `SyncHub` to the `ws` upgrade handler in `server.ts`, publish ingest events from `IngestService` through the hub, add `GET /api/events` (SSE fallback with the same snapshot and messages), and `PUT /api/transmit-station`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.7, 32.8_

  - [ ]* 12.3 Write sync tests
    - Snapshot precedes events, duplicates produce no event, the Channel tag is the first-receipt Channel, broadcast to 10 clients within 150 ms, SSE fallback delivers the same messages, enabling a new Transmit Station disables the previous one, the snapshot carries pours, returned concrete, and the daily volume summary, and a `0xD2` frame, a Volume Correction, and a Disposition each produce one `pour` or `returned` message
    - _Requirements: 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 32.8, 36.14, 37.8, 38.9_

- [ ] 13. Checkpoint - REST API and sync complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 14. Ticket delivery service
  - [ ] 14.1 Implement ticket validation and `TicketService`
    - Create `ticket-validation.ts` (all field rules of Requirement 31 criterion 2, including the optional Batching Plant limited to `CONCRETE_PLANT_1`-`5` and stored on the ticket but not in the Ticket Body, naming the failing field) and `ticket-service.ts`: create (revision 1, `CREATED`, `PENDING`, blank Ticket ID assigned through `SELECT COALESCE(MAX(ticket_id),0)+1 ... FOR UPDATE` with one retry on a duplicate key), update (revision +1, `CREATED`, `PENDING`), cancel (revision +1 with action cancel, `CANCELLED`, `PENDING`), status changes `ARRIVED/POURING` and `COMPLETED` per the lifecycle table, list, get with history and attempts, and 409 for illegal transitions, revision 255, or a Ticket ID in use
    - _Requirements: 31.1, 31.2, 31.3, 31.4, 31.7, 31.8, 31.9, 31.10, 31.11, 31.12, 31.15_

  - [ ] 14.2 Implement `TicketDownlinkSender` delivery and retry
    - Create `downlink-sender.ts` and `presence.ts`: start an attempt within 2 seconds of a stored revision or a resend, send over the internet when Driver Presence exists and the previous attempt was not an internet attempt without an ACK, otherwise over VHF through the Transmit Station, record each attempt (Ticket ID, revision, attempt number, Transport, start time, result), set `SENT` on the first attempt, schedule retries at the retry interval through the `Scheduler`, set `UNDELIVERED` when the maximum attempts are used without an ACK within the retry interval, cancel retries of earlier revisions when a new revision is stored, support resend (reset the count, `PENDING`), implement `clearTicketRetries(ticketId)` so the pour tracking rule can stop all scheduled retries of a ticket once when `POUR_COMPLETE` completes it, and resume pending retries with the remaining time after a restart
    - Implement `buildDownlinkFrames(t)`: encode the Ticket Body, split by Fragment Size, take consecutive Sequence Numbers from `ticket_downlink_counters` with `SELECT ... FOR UPDATE` and `next_seq = (next_seq + count) mod 65536`, set the timestamp and CRC per frame
    - _Requirements: 31.5, 31.14, 31.16, 36.4, 32.1, 32.2, 32.5, 32.6, 32.7, 32.15, 32.16, 32.18, 32.19_

  - [ ]* 14.3 Write property test for ticket validation and lifecycle
    - **Property 34: Ticket validation and lifecycle**
    - Include the optional Batching Plant, `COMPLETED` on `COMPLETED` returning success with the ticket unchanged, and the `ARRIVED/POURING` and `COMPLETED` transitions from the lifecycle table
    - **Validates: Requirements 31.1, 31.2, 31.4, 31.5, 31.6, 31.7, 31.8, 31.9, 31.10, 31.11, 34.8, 34.9, 34.10**

  - [ ] 14.4 Implement Ticket ACK handling
    - In the ingest transaction, handle `0xC1` for the latest revision with a matching target call sign: set `DELIVERED`, record the acknowledgement time and Channel, set `ACKNOWLEDGED` for a ticket in `CREATED` or `SENT`, move `UNDELIVERED` to `DELIVERED`, and cancel scheduled retries
    - Leave the ticket unchanged and log `ACK_REJECTED` for a lower revision, an unknown Ticket ID, or a wrong call sign, update the call sign's last-seen time, and count ACKs per Channel
    - _Requirements: 31.6, 32.12, 32.13, 32.14, 32.17, 32.20, 32.21_

  - [ ] 14.5 Implement the ticket REST routes, SSE stream, and pending poll
    - Create routes: `POST /api/tickets` (201), `GET /api/tickets` (latest revisions, batch time descending, `status`, `callSign`, `from`, `to`, `limit`, `offset`), `GET /api/tickets/{ticketId}`, `PUT /api/tickets/{ticketId}`, `POST .../cancel`, `POST .../resend` (202), `PATCH .../status`, `GET /api/tickets/stream?callSign` (SSE of latest `PENDING` or `UNDELIVERED` revisions then new ones, records presence), and `GET /api/tickets/pending?callSign` (records presence)
    - Return, for each ticket with a Pour Record, the ordered volume, Volume Poured, Volume Returned, and Return Reason Code in the list, and the Pour Record in the ticket detail, and accept the optional Batching Plant on create and update
    - Broadcast ticket changes through `SyncHub`
    - _Requirements: 31.1, 31.12, 31.13, 31.15, 32.3, 32.4, 34.1, 34.2, 34.3, 34.4, 34.5, 34.6, 34.7, 34.8, 34.9, 34.10, 34.11_

  - [ ] 14.6 Wire the Transmit Station command channel
    - Send `tx.cmd {attemptId, frames[]}` to the single Transmit Station, handle `tx.done`, `tx.failed`, and `station.state {audioGranted}`, record `FAILED_NO_STATION` (counted toward the maximum) and emit a dashboard `notice` when no station is enabled or audio permission is missing, and log a decoded `0xC0` frame as `DOWNLINK_SEEN` without ingesting it
    - _Requirements: 32.6, 32.8, 32.9, 32.22_

  - [ ]* 14.7 Write property test for the delivery retry and ACK state machine
    - **Property 31: Ticket delivery retry and ACK state machine**
    - **Validates: Requirements 12.26, 31.14, 32.13, 32.14, 32.15, 32.16, 32.17, 32.18**

  - [ ]* 14.8 Write property test for ticket transport choice
    - **Property 32: Ticket transport choice**
    - **Validates: Requirements 32.2, 32.5, 32.9**

  - [ ]* 14.9 Write ticket service unit and integration tests
    - Revision 255 gives 409, duplicate Ticket ID gives 409, pending-ticket poll records presence, SSE stream first sends pending tickets, retry restoration after a simulated restart, downlink counter wraps at 65536 and persists
    - _Requirements: 31.11, 31.16, 32.3, 32.4, 32.7, 34.10_

- [ ] 15. Checkpoint - Ticket delivery service complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 16. Driver App core logic
  - [ ] 16.1 Implement session store, frame assembler, and geo service
    - Create `session-store.ts` (`ghostlink_call_sign`, last route, `ghostlink_last_tonnage`, `ghostlink_beacon_paused`, `ghostlink_seq_<callSign>`), `frame-assembler.ts` (status, `LOADED`, beacon, and Ticket ACK frames; increment and persist the Sequence Number modulo 65536 before returning; lat/lon `0.0` and a no-fix flag when the GPS fix fails), and `geo-service.ts` (`watchPosition`, fix age, `ACQUIRING`/`FIX`/`NO FIX`, Wake Lock acquire and re-acquire, 30 s maximum age and 10 s timeout for on-demand fixes)
    - Add builders for the ready-mix frames: `0xD0`, `0xD1`, `0xD3` with a ticket reference argument (`0`/`0` when none) and `0xD2` from a confirmed pour entry (Ticket ID, revision, poured and returned tenths, reason byte, signee), each with the same header, GPS, and Sequence Number rules, and the same bytes for the internet and VHF Transports
    - _Requirements: 3.32, 3.34, 4.2, 4.3, 4.4, 5.2, 5.3, 5.4, 5.8, 5.9, 5.12, 22.5, 22.6, 24.1, 24.3, 24.4, 24.5, 24.6, 24.10, 25.6, 29.9, 33.13, 33.14_

  - [ ] 16.2 Implement the IndexedDB Outbox and pending beacon slot
    - Create `outbox.ts` with stores `outbox` (keyed by Frame ID, ascending timestamp order), `beaconSlot` (single record, replace on new beacon, discard when older than the Stale Beacon Age), `tickets`, and `partials`, preserved across reloads
    - Keep Position Beacons out of the Outbox and store `LOADED` frames carrying a Net Tonnage, `0xD0`-`0xD3` frames, and Ticket ACK Frames in the Outbox
    - Add the IndexedDB stores `pourEntries` (keyed by Ticket ID) and the single `ghostlink_last_poured` record used by the pour entry and Last Poured Ticket modules in task 16.21
    - _Requirements: 18.1, 18.6, 18.9, 35.13, 26.1, 26.2, 26.3, 26.7, 33.22_

  - [ ] 16.3 Implement the Transport Selector, TX queue, and RX controller
    - Create `transport-selector.ts` (`navigator.onLine`, `GET /api/health` with `AbortController` at the reachability timeout, `POST /api/frames` of the unmodified bytes with the send timeout, delivered only on HTTP 200, fallback to VHF on offline, failed check, network error, timeout, or 5xx, a 400 is a permanent rejection that removes the frame and does not use VHF, Outbox re-send in ascending timestamp order only when `autoResend` is enabled), `tx-queue.ts` (priority STATUS > TICKET_ACK > BEACON where STATUS covers confirmed `LOADED`, every `0xD0`-`0xD3` frame, and the other status frames, only a status aborts a beacon in flight), and `rx-controller.ts` (microphone permission on call sign selection and launch, decoder start and stop, decoding paused during any TX)
    - Update the Transport Indicator state when the transport is chosen and when the send completes
    - _Requirements: 5.5, 14.16, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.11, 17.1, 17.2, 17.3, 17.4, 18.2, 18.3, 18.4, 18.5, 18.7, 18.8, 23.7, 26.4, 26.5, 26.6, 33.1, 33.2, 33.3, 33.24_

  - [ ] 16.4 Implement the Beacon Scheduler
    - Create `beacon-scheduler.ts` with the pure `step(state, event) -> {state, effects}` (injected time, RNG, and CAD) and a thin runtime: `ACTIVE`, `PAUSED`, `SUSPENDED`, `STOPPED` states, Moving or Stationary interval from speed (unavailable counts as moving), skip when the fix is older than the maximum GPS fix age, immediate send over the internet without floor, CAD, or jitter, VHF floor, CAD quiet period or random jitter, withhold during a Status Transmission, re-assemble from the current fix when a delayed beacon becomes eligible, discard a stale beacon, status taps update only the last-reported status, pause discards the pending beacon, resume and page-visible assemble at once when due, and Change Driver stops and cleans up
    - Persist the paused state and restore it on launch
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.7, 22.8, 22.9, 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.9, 24.2, 24.8, 24.9, 25.2, 25.3, 25.7, 25.8, 26.2, 26.3_

  - [ ] 16.5 Implement the Ticket Receiver
    - Create `ticket-receiver.ts`: `onRadioFrame` (only `0xC0` for the stored call sign, otherwise ignore without display, storage, or ACK), `onInternetTicket`, reassembly through the `Reassembler` (30 s timer for timeouts), display once per Ticket ID and revision, discard a revision lower than the highest held without ACK, ACK again for an already displayed revision, retain the highest revision as the Active Ticket, cancellation handling (clear the Active Ticket and restore the route destination), automatic Ticket ACK assembly through the Transport Selector with VHF channel rules but without the VHF Beacon Floor, SSE subscription to `/api/tickets/stream` while online and reachable (auto reconnect), polling `/api/tickets/pending` at the poll interval as a fallback, persistence in IndexedDB, and deletion of tickets and partial bodies on Change Driver
    - _Requirements: 15.15, 33.4, 33.5, 33.6, 33.7, 33.9, 33.10, 33.11, 33.12, 33.13, 33.14, 33.16, 33.17, 33.19, 33.20, 33.22, 33.23_

  - [ ] 16.6 Implement haul validation and Directions logic
    - Create `src/driver/haul-validation.ts` (`validateEntry(tenths, bounds)` accepts a positive multiple of 0.1 t within the inclusive bounds, Scale Ticket Number `^[A-Za-z0-9-]{0,16}$`), `src/geo/haversine.ts` (distance and initial bearing, bearing 0 for identical points), `src/geo/deeplink.ts` (Google Maps default, Apple Maps, and Waze URLs), and `src/driver/directions.ts` (destination from the Active Ticket else the selected route's Site Coordinates, `etaSeconds` unavailable for zero or unknown speed, offline view data, withhold link and offline view when coordinates are missing)
    - _Requirements: 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.14, 29.5, 29.10, 29.11_

  - [ ]* 16.7 Write property test for unique Sequence Numbers
    - **Property 36: Sequence numbers are unique per call sign**
    - Include `0xD0`-`0xD3` frames and re-sent `POUR_COMPLETE` frames in the sequence
    - **Validates: Requirements 3.12, 3.32, 5.9, 22.6, 33.14, 35.14**

  - [ ]* 16.8 Write property test for transport selection
    - **Property 25: Transport selection**
    - **Validates: Requirements 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.11, 17.2**

  - [ ]* 16.9 Write property test for Outbox retention
    - **Property 26: Outbox retains frames until HTTP 200**
    - Include `0xD0`-`0xD3` frames in the frame sequences
    - **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.7, 18.8, 18.9**

  - [ ]* 16.10 Write property test for the beacon scheduler VHF protection
    - **Property 11: Beacon scheduler protects the VHF channel**
    - **Validates: Requirements 12.13, 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.9**

  - [ ]* 16.11 Write property test for the beacon interval
    - **Property 12: Beacon interval follows speed**
    - **Validates: Requirements 22.2, 22.3, 22.4**

  - [ ]* 16.12 Write property test for the pending beacon slot
    - **Property 13: Pending beacon slot holds at most one fresh beacon**
    - **Validates: Requirements 12.16, 26.1, 26.2, 26.3, 26.4, 26.5, 26.7**

  - [ ]* 16.13 Write property test for ignoring foreign and non-ticket frames
    - **Property 28: Foreign and non-ticket frames are ignored**
    - **Validates: Requirements 12.24, 33.6**

  - [ ]* 16.14 Write property test for display once and highest revision kept
    - **Property 29: A ticket revision is displayed once and the highest revision is kept**
    - **Validates: Requirements 12.25, 12.27, 33.10, 33.11, 33.12**

  - [ ]* 16.15 Write property test for Ticket ACK assembly
    - **Property 35: Ticket ACK assembly**
    - **Validates: Requirements 33.13, 33.14, 33.19, 3.24**

  - [ ]* 16.16 Write property test for the Haversine distance
    - **Property 6: Haversine distance is a metric**
    - **Validates: Requirements 12.6, 15.9**

  - [ ]* 16.17 Write property test for the bearing
    - **Property 7: Bearing leads to the destination**
    - Exclude points within 10 km of antipodal and latitudes beyond +/-89.9 degrees
    - **Validates: Requirements 12.7, 15.8, 15.9**

  - [ ]* 16.18 Write property test for Directions edge cases
    - **Property 39: Directions edge cases**
    - **Validates: Requirements 15.6, 15.10**

  - [ ]* 16.19 Write property test for haul entry validation
    - **Property 19: Haul entry validation accepts exactly the valid values**
    - **Validates: Requirements 12.22, 29.5, 29.10, 29.11**

  - [ ] 16.20 Implement the button set and pour validation modules
    - Create `src/driver/button-set.ts`: `buttonsFor(kind)` returning `LOADED`, `EN_ROUTE`, `DUMPED_AT_HOPPER`, `RETURNING` for a dump truck class and `LOADED`, `EN_ROUTE`, `ARRIVED_ON_SITE`, `POUR_STARTED`, `POUR_COMPLETE`, `RETURNING`, `RETURNED_TO_PLANT` (no `DUMPED_AT_HOPPER`) for the ready-mix class, read from the Vehicle Class kind in the cached public config
    - Create `src/driver/pour-validation.ts`: `defaultReturned(ticketTenths, pouredTenths)` in integer tenths and `validatePourEntry` (both volumes non-negative multiples of 0.1 m³, sum at most the ticket volume plus the Volume Tolerance, a reason from the configured list required when the Volume Returned is above zero, `NONE` when it is zero, Signee Name at most 32 UTF-8 bytes, and a message with the entered values, the ticket volume, and the permitted maximum total)
    - Skip validation when no ticket exists (the frame with Ticket ID `0` carries zero volumes)
    - _Requirements: 5.1, 5.11, 35.3, 35.4, 35.5, 35.6, 35.7, 35.8, 35.10, 35.15, 35.18_

  - [ ] 16.21 Implement the ticket reference and pour entry stores
    - Create `src/driver/ticket-ref-store.ts` (`TicketRefStore`): the Active Ticket is the highest stored revision (cleared by a cancellation revision with the Directions destination restored), the Last Poured Ticket is the `ghostlink_last_poured` record, and `refFor(status)` returns the Active Ticket reference for `0xD0` and `0xD1`, the Last Poured Ticket reference for `0xD3`, and `0`/`0` when the corresponding ticket does not exist
    - Confirming a `POUR_COMPLETE` entry clears the Active Ticket, sets the Last Poured Ticket to that ticket, and restores the Directions destination, and passing a `0xD3` frame to the Transport Selector clears the Last Poured Ticket
    - Create `src/driver/pour-entry-store.ts` (`PourEntryStore`): persist the confirmed poured, returned, reason, and signee per Ticket ID in IndexedDB, so a later `POUR_COMPLETE` tap prefills the persisted values and sends them as a new frame with a new Sequence Number and the current timestamp
    - Make Change Driver delete the stored tickets, partial bodies, Last Poured Ticket, and pour entries of the previous call sign, and wire these stores into the Ticket Receiver and Frame Assembler
    - _Requirements: 5.12, 5.14, 33.17, 33.25, 33.26, 35.13, 35.14_

  - [ ]* 16.22 Write property test for the POUR_COMPLETE frame round trip and identical bytes
    - **Property 41: POUR_COMPLETE frame round trip and transport-identical bytes**
    - Cover any Ticket ID and revision, volumes from 0.0 to 6553.5 m³, any reason byte, and signee names of 0 to 32 UTF-8 bytes, through bytes and AFSK audio at 44.1 kHz and 48 kHz, and assert the bytes assembled for the internet and VHF Transports are equal
    - **Validates: Requirements 3.30, 3.31, 3.34, 12.28**

  - [ ]* 16.23 Write property test for the default Volume Returned
    - **Property 42: Default Volume Returned is exact**
    - **Validates: Requirements 35.3, 35.5, 35.8, 12.29**

  - [ ]* 16.24 Write property test for pour entry validation and suspect-volume acceptance
    - **Property 43: Pour entry validation and suspect-volume acceptance**
    - Check `validatePourEntry`, and that `IngestService` returns 200 for every structurally valid `0xD2` frame and the agent raises a Volume Review Alert if and only if a suspect condition holds
    - **Validates: Requirements 35.7, 35.10, 36.6, 12.30**

  - [ ]* 16.25 Write property test for the button set by Vehicle Class
    - **Property 54: Status buttons follow the Vehicle Class**
    - **Validates: Requirements 5.1, 5.11**

  - [ ]* 16.26 Write property test for the ticket reference in ready-mix frames
    - **Property 55: Ticket reference carried by ready-mix status frames**
    - Use sequences of ticket receipts, cancellations, `POUR_COMPLETE` confirmations, `0xD3` sends, Change Driver, and button taps
    - **Validates: Requirements 5.12, 5.14, 33.25, 33.26, 35.13**

- [ ] 17. Checkpoint - Driver App core complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 18. Driver App UI
  - [ ] 18.1 Build the Driver App shell and one-touch interface
    - Create `src/app/driver/page.tsx` and `src/driver/ui/`: call sign selection on first launch, skip it when a call sign is stored, persistent call sign display, "Change Driver", the status button set chosen by the Vehicle Class of the stored call sign through `ButtonSet` (four buttons for a dump truck, seven for ready-mix with no `DUMPED_AT_HOPPER`, each disabled only during a Status Transmission, `ARRIVED_ON_SITE`, `POUR_STARTED`, and `RETURNED_TO_PLANT` sending at once with the ticket reference from `TicketRefStore`, and `POUR_COMPLETE` opening the Pour Complete Screen of task 18.5), route selector persisting the last route, Transport Indicator, transmission progress and confirmation (no confirmation for beacons or ACKs), no-GPS-fix indicator, GPS status with fix age, Beaconing State display with one pause/resume control, Wake Lock warning and background notice, `AUDIO_FAULT` error that disables transmission, and the persistent "VHF ticket receipt is off" banner with a one-tap enable control
    - Wire the modules from task 16 and start `RxController` on call sign selection
    - _Requirements: 1.6, 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.11, 5.12, 5.13, 5.14, 5.2, 5.6, 5.7, 5.8, 15.1, 15.3, 17.1, 17.3, 17.4, 22.1, 23.8, 23.10, 24.3, 24.6, 24.7, 25.1, 25.4, 25.5, 33.1, 33.3, 33.21_

  - [ ] 18.2 Build the Haul Entry Screen
    - Open only when a dump truck taps `LOADED` (ready-mix `LOADED` and all other statuses go straight to assembly with an empty `LOADED` payload for ready-mix), withhold the frame until confirmed, numeric keypad with touch targets of at least 56 CSS px, source selector with material names preselected from the stored route, optional Scale Ticket Number field, prefill from `ghostlink_last_tonnage` or the nominal tonnage, one-tap confirm for a valid prefill, validation messages showing the entered value and permitted range, no transmission on invalid entry, confirm requests a GPS fix and sends the `LOADED` frame through the Transport Selector, persists the tonnage and a changed source, and cancel changes nothing
    - Keep beacons running while the screen is open
    - _Requirements: 5.10, 29.1, 29.2, 29.3, 29.4, 29.5, 29.6, 29.7, 29.8, 29.9, 29.10, 29.11, 29.12, 29.13, 29.14, 29.15_

  - [ ] 18.3 Build the ticket view, cancellation notice, and Directions Screen
    - Show the Active Ticket (cleared when a `POUR_COMPLETE` entry is confirmed or a cancellation arrives, restoring the route destination of the Directions Screen) and keep the Last Poured Ticket out of the ticket view, used only for the `RETURNED_TO_PLANT` reference
    - Active Ticket view with customer, job site, mix design, volume in m³, batch time in local time, and notes in text at least 24 CSS px high, no typing, cancellation notice naming customer and job site with a one-tap dismiss, "Directions" button, Directions Screen opened only by the driver with deep links when online and offline distance, rotating bearing arrow (bearing minus device heading), and ETA when offline, "no coordinates" message, one-tap dismiss, and status buttons available throughout
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.6, 15.7, 15.8, 15.10, 15.11, 15.12, 15.13, 33.15, 33.16, 33.17, 33.18, 33.21, 33.25_

  - [ ]* 18.4 Write Driver App UI unit tests
    - Call sign login and persistence, Change Driver clears tickets, Haul Entry flow with prefill and invalid entries, Directions rendering and deep link URLs, indicator text, GPS status strings, Wake Lock fallback warning, microphone denial banner, ticket view font size, cancellation notice dismiss
    - _Requirements: 4.2, 4.3, 4.4, 15.6, 15.11, 24.6, 29.6, 29.10, 33.3, 33.15, 33.18_

  - [ ] 18.5 Build the Pour Complete Entry Screen
    - Open only when a ready-mix driver taps `POUR_COMPLETE`, withhold the frame until confirmed, show the ticket volume of the Active Ticket (or the Last Poured Ticket target and persisted entry), a numeric keypad with touch targets of at least 56 CSS px for the Volume Poured, the Volume Returned with an override control, return reason buttons from the config list (none preselected, required while the Volume Returned is above zero, `NONE` at zero), and an optional Signee Name, confirm, and cancel controls
    - Prefill the Volume Poured with the ticket volume and the Volume Returned with `0.0` (or the persisted entry for the ticket), recompute the Volume Returned within 100 ms of a Volume Poured change until the driver overrides it, complete a valid prefill with one tap, and on invalid values keep the screen open with a message stating the entered values, the ticket volume, and the permitted maximum total, without transmitting
    - On confirm request a GPS fix, assemble the `POUR_COMPLETE` frame with the Active Ticket reference, send it through the Transport Selector as a Status Transmission, persist the entry in `PourEntryStore`, clear the Active Ticket, and set the Last Poured Ticket
    - With no Active Ticket and no persisted entry show the notice that no ticket is active and dispatch will enter the volumes, and send Ticket ID `0`, revision `0`, `0.0` poured, `0.0` returned, and reason `NONE` on confirm. Cancel closes the screen without transmitting or changing the Active Ticket. Keep beacons running while the screen is open
    - _Requirements: 5.13, 35.1, 35.2, 35.3, 35.4, 35.5, 35.6, 35.7, 35.8, 35.9, 35.10, 35.11, 35.12, 35.13, 35.14, 35.15, 35.16, 35.17, 35.18_

  - [ ]* 18.6 Write Driver App unit tests for the ready-mix flow
    - Button set per Vehicle Class (four versus seven buttons), Pour Complete Screen prefill and one-tap confirm, override keeps the Volume Returned, reason buttons required above zero, invalid entry message and no transmission, no-ticket notice and the ticket `0` frame, persisted entry re-sent with a new Sequence Number, Last Poured Ticket used by `RETURNED_TO_PLANT` and cleared afterwards
    - _Requirements: 5.11, 5.12, 5.14, 35.3, 35.7, 35.9, 35.10, 35.14, 35.15_

- [ ] 19. Checkpoint - Driver App complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 20. Dispatch Dashboard
  - [ ] 20.1 Implement the dashboard client modules
    - Create `src/dashboard/sync-client.ts` (WebSocket `/ws` with SSE `/api/events` fallback, snapshot first, disconnected indicator, reconnect every 5 s), `radio-receiver.ts` (decoder worklet, POST valid `0xA*`, `0xB0`, `0xC1`, and `0xD*` frames to `/api/frames/radio`, log `0xC0` frames and do not submit them, report discards over the WebSocket, show a microphone permission error with a retry prompt), and `fleet-state.ts` (client state from the snapshot and events including `pour`, `returned`, and `demurrage` messages and the daily volume summary, per-Channel counts, deduplication by Frame ID, `NO CONTACT` flags)
    - _Requirements: 2.1, 2.5, 2.6, 6.2, 6.8, 6.9, 7.1, 7.3, 7.4, 19.5, 27.9, 32.22_

  - [ ] 20.2 Build the fleet, map, frame list, counters, and channel display
    - Create `src/app/dashboard/page.tsx` and components: `FleetPanel` (color-coded status: green `LOADED`, blue `EN_ROUTE`, yellow `DUMPED_AT_HOPPER`, grey `RETURNING`, orange `ARRIVED_ON_SITE`, purple `POUR_STARTED`, teal `POUR_COMPLETE`, brown `RETURNED_TO_PLANT`, last-seen, `NO CONTACT`), `MapPanel` (last positions, beacons move markers without changing status color), `FrameList` (timestamp descending with call sign, source, destination, status, coordinates, received time, Channel), `CountersBar` (valid and discarded frames, per-Channel counts for status frames, beacons, and ACKs kept separate), `ChannelDisplay` (first-arrival Channel per frame, Transmit Station state, dispatch radio busy state)
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 27.1, 27.2, 27.4, 28.8, 28.9, 32.21_

  - [ ] 20.3 Build alerts, inventory, billing, hydration, and tonnage panels
    - `AlertsPanel` (low-stock, hydration warning and expiry, Tonnage Review with call sign, reported tonnage, bounds, and a link to the correction control, Volume Review with call sign, Ticket ID, ticket volume, Volume Poured, Volume Returned, Volume Tolerance, raising condition, and a link to the volume correction control added in task 20.7, `UNDELIVERED` ticket alerts, acknowledge), `InventoryPanel`, `BillingLog` (all demurrage fields, and Site Demurrage events with the Ticket ID, job site name, Site Free Time, On-Site Wait, excess minutes, and charge, hiding zero-charge rows), `HydrationPanel` (remaining time refreshed every minute), `TonnageLog` (tonnage, source, Scale Ticket Number, corrected indicator, audit entries in ascending time order, cumulative per source-destination tonnage with the `ESTIMATED` portion), and `TonnageCorrectionDialog` (0.1 t input, dispatcher name, UUID v4 Correction ID created on open and reused on retry)
    - _Requirements: 8.4, 8.5, 9.5, 9.8, 10.3, 10.5, 10.6, 11.2, 11.6, 30.4, 30.7, 30.12, 30.18, 31.13, 36.7, 39.6_

  - [ ] 20.4 Build the ticket form and list, and the Transmit Station
    - `TicketForm` (create and update with all Requirement 31 fields including the optional Batching Plant drop-down and client-side validation mirroring the server), `TicketList` (columns of Requirement 31 criterion 12 plus, for each ticket with a Pour Record, ordered volume, Volume Poured, Volume Returned, Return Reason, On-Site Wait, Pour Duration, Site Demurrage charge, and a corrected indicator, with volumes in m³ to one decimal, `UNDELIVERED` alert, resend, mark Arrived/Pouring or Completed only where the transition is legal, cancel), `TransmitStationToggle`, and `src/dashboard/transmit-station.ts`: on `tx.cmd` play frames in order, wait while the radio input is busy or receiving, wait the quiet period, then a random Downlink Backoff in `[0, max]` restarting from the end of any activity, report `tx.done` or `tx.failed`, and send `station.state`
    - _Requirements: 13.24, 31.1, 31.2, 31.7, 31.8, 31.9, 31.10, 31.12, 31.13, 31.14, 32.6, 32.8, 32.9, 32.10, 32.11, 39.1, 39.4_

  - [ ]* 20.5 Write property test for Transmit Station channel courtesy
    - **Property 33: Transmit Station channel courtesy**
    - **Validates: Requirements 32.10, 32.11, 13.24**

  - [ ]* 20.6 Write Dashboard unit tests
    - Status colors, alert acknowledgement removes the prominent alert, disconnected indicator and 5-second reconnect, `0xC0` frames not submitted, correction dialog reuses its Correction ID, ticket form validation messages, legal-transition-only status actions
    - _Requirements: 6.3, 7.4, 8.5, 30.7, 31.2, 32.22_

  - [ ] 20.7 Build the volume correction dialog
    - Create `VolumeCorrectionDialog`: new Volume Poured and Volume Returned in m³ with 0.1 m³ resolution, an optional return reason selector from the config list, and the dispatcher name, with a UUID v4 Correction ID created when the dialog opens and reused on retry, and client validation that mirrors Requirement 38 criterion 6 (non-negative tenths, sum within the ticket volume plus the Volume Tolerance, reason required above zero, dispatcher name of 1 to 64 characters)
    - Submit to `POST /api/pours/{ticketId}/corrections`, show the server error for a 400, and wire the dialog to the Volume Review alert link in `AlertsPanel`
    - _Requirements: 36.7, 38.1, 38.4, 38.6_

  - [ ] 20.8 Build the ticket detail with pour data
    - Create `TicketDetail`: latest revision, revision history, delivery attempts, and the Pour Record with ordered volume, Volume Poured, Volume Returned, Return Reason, Signee Name, arrival, pour start, pour complete, and return times, On-Site Wait, Pour Duration, Site Demurrage, the corrected indicator, and the Volume Audit Entries in ascending time order from `GET /api/pours/{ticketId}/audit`, with volumes in m³ to one decimal
    - Host the `VolumeCorrectionDialog`, link the ticket list rows to the detail, and update the list and detail within 200 ms of a `pour` message
    - _Requirements: 38.8, 39.1, 39.4, 39.5_

  - [ ] 20.9 Build the returned concrete panel
    - Create `ReturnedConcretePanel`: table of Returned Concrete Records with Ticket ID, plant code, volume, Return Reason Code, return time, and Disposition, `PENDING` records highlighted at the top, a Disposition control (`REUSED`, `WASTED`, `CREDITED`) with a dispatcher name field that calls `PATCH /api/returned-concrete/{id}/disposition`, and live updates from `returned` messages
    - _Requirements: 37.4, 37.5, 37.6, 37.8_

  - [ ] 20.10 Build the daily volume summaries
    - Create `VolumeSummaryPanel`: the daily summary per Batching Plant (tickets without one shown as `UNASSIGNED`) and per customer name, each row showing the sum of ordered volume, Volume Poured, and Volume Returned for Pour Records whose pour complete time falls in the operational day, in m³ with one decimal, refreshed from the snapshot summary and `pour` and `returned` messages within 200 ms
    - _Requirements: 39.2, 39.3, 39.4, 39.5_

  - [ ]* 20.11 Write Dashboard unit tests for pour and returned concrete
    - New status colors, Volume Review alert fields and link, the correction dialog reuses its Correction ID and rejects invalid volumes, ticket detail shows audit entries in ascending order, a `PENDING` returned concrete record is highlighted and a Disposition submit updates the row, summaries group missing Batching Plants as `UNASSIGNED`, and Site Demurrage rows show the Ticket ID
    - _Requirements: 6.3, 36.7, 37.4, 38.4, 38.8, 39.2, 39.6_

- [ ] 21. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Each task references specific requirements for traceability, and each property test references its design property number.
- Checkpoints ensure incremental validation after each layer.
- Property tests validate universal correctness properties. Unit tests validate specific examples and edge cases.
- Properties 41 to 55 (pour, returned concrete, volume corrections, button set, ticket reference) are covered by sub-tasks 16.22 to 16.26 (41 to 43, 54, 55), 9.25 to 9.31 (44 to 50), and 11.9 to 11.11 (51 to 53).
- MySQL integration tests run only when `MYSQL_TEST_URL` is set. Property tests run against `InMemoryRepo`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "3.1", "7.1"] },
    { "id": 2, "tasks": ["1.3", "1.4", "3.2", "3.4"] },
    { "id": 3, "tasks": ["3.3", "3.5", "5.1"] },
    { "id": 4, "tasks": ["3.6", "3.7", "3.8", "3.9", "5.2", "5.3", "7.2", "7.3"] },
    { "id": 5, "tasks": ["5.4", "7.4", "7.5", "7.6"] },
    { "id": 6, "tasks": ["5.5", "5.6", "5.7", "5.8", "5.9", "7.7", "7.8", "9.1"] },
    { "id": 7, "tasks": ["9.2"] },
    { "id": 8, "tasks": ["9.3"] },
    { "id": 9, "tasks": ["9.4"] },
    { "id": 10, "tasks": ["9.5"] },
    { "id": 11, "tasks": ["9.21", "9.22"] },
    { "id": 12, "tasks": ["9.23"] },
    { "id": 13, "tasks": ["9.6", "9.7", "9.24"] },
    { "id": 14, "tasks": ["9.8", "9.9", "9.10", "9.11", "9.12", "9.13", "9.14", "9.15", "9.16", "9.17", "9.18", "9.19", "9.20", "9.25", "9.26", "9.27", "9.28", "9.29", "9.30", "9.31", "9.32", "11.1", "11.6"] },
    { "id": 15, "tasks": ["11.2", "11.3", "11.4", "11.7", "12.1"] },
    { "id": 16, "tasks": ["11.5", "11.8", "11.9", "11.10", "11.11", "12.2", "14.1"] },
    { "id": 17, "tasks": ["12.3", "14.2", "14.3"] },
    { "id": 18, "tasks": ["14.4", "14.5"] },
    { "id": 19, "tasks": ["14.6", "14.7"] },
    { "id": 20, "tasks": ["14.8", "14.9"] },
    { "id": 21, "tasks": ["16.1", "16.6", "16.20"] },
    { "id": 22, "tasks": ["16.2", "16.4", "16.7", "16.16", "16.17", "16.18", "16.19", "16.23", "16.25"] },
    { "id": 23, "tasks": ["16.3", "16.10", "16.11", "16.12"] },
    { "id": 24, "tasks": ["16.5", "16.8", "16.9"] },
    { "id": 25, "tasks": ["16.13", "16.14", "16.15", "16.21"] },
    { "id": 26, "tasks": ["16.22", "16.24", "16.26"] },
    { "id": 27, "tasks": ["18.1", "20.1"] },
    { "id": 28, "tasks": ["18.2", "20.2"] },
    { "id": 29, "tasks": ["18.3", "20.3"] },
    { "id": 30, "tasks": ["18.4", "18.5", "20.4"] },
    { "id": 31, "tasks": ["18.6", "20.5", "20.6", "20.7"] },
    { "id": 32, "tasks": ["20.8"] },
    { "id": 33, "tasks": ["20.9"] },
    { "id": 34, "tasks": ["20.10"] },
    { "id": 35, "tasks": ["20.11"] }
  ]
}
```
