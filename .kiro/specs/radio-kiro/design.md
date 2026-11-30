# Design Document

## Overview

RadioKiro (GhostLink) is an off-grid fleet and aggregate dispatch system for a Trinidad construction supply chain. Driver phones plug into cab VHF radios and exchange 1200-baud Bell 202 AFSK frames with a dispatch workstation. The link is two-way and hybrid. Each frame goes over the internet when the backend is reachable and over VHF otherwise.

- **Uplink (driver to dispatch):** status frames (`0xA0`-`0xA3`), ready-mix pour frames (`0xD0`-`0xD3`), automatic Position Beacons (`0xB0`), and Ticket ACK frames (`0xC1`). `LOADED` frames from dump trucks carry the net tonnage and scale ticket number the driver entered. `POUR_COMPLETE` frames from ready-mix trucks carry the volume poured, the volume returned, a return reason and an optional signee name.
- **Pour and return tracking:** ready-mix drivers report arrival on site, pour start, pour complete and return to plant. The Kiro Crew Agent links each report to a Delivery Ticket, completes the ticket, bills site waiting time as demurrage, records returned concrete at the plant, and flags suspect volumes for dispatcher review.
- **Downlink (dispatch to driver):** Delivery Tickets, sent over the internet when the driver is online. Otherwise the Transmit Station sends them as fragmented `0xC0` frames over VHF.
- **Backend:** a custom Node server (`server.ts`) hosts Next.js, the WebSocket/SSE sync server, the Kiro Crew Agent, and the schedulers. All state is in MySQL 8.x, accessed through Drizzle ORM and `mysql2`.
- **Interface:** both apps share one design system (see UI Design System). The visual direction is industrial operations software, in the family of fleet, rail and aviation consoles and rugged in-cab terminals. One TypeScript token module generates every colour, size and motion value. The Driver App is a high-contrast, large-target in-cab screen with Day and Night themes. The Dispatch Dashboard is a dense, dark, multi-panel console with a persistent Alert Area and an offline vector map (Req 41-50).
- **Language:** TypeScript throughout (the workspace has no source yet, and Requirements 3.7, 12.5 and 13.5 mandate TypeScript). The protocol module is the single source of truth for encoder, decoder, ingest and tests.

### Key design decisions

| Decision | Rationale |
|---|---|
| Custom `server.ts` instead of `next start` | Next.js route handlers cannot host a WebSocket upgrade, because they never see the raw HTTP `upgrade` event or the socket. The sync server also needs process-wide singletons (agent timers, ticket retry scheduler, radio buffer, config watcher) that must not be tied to the lifecycle of a route module. Requirements 7.1, 7.2, 11.7, 14.17 and 31.16 depend on these. |
| Frame bytes are the unit of transport | The internet path POSTs the same unmodified bytes that go over the air (Req 16.6). One decoder, one validator and one Frame ID derivation serve both channels. |
| Position Beacons and ticket downlinks are not rows of `frames` | Beacons go to `positions` (30 day retention, Req 28), so `frames` stays small. Ticket Downlink frames are never ingested (Req 3.26, 32.22). |
| Out-of-bounds `LOADED` tonnage is accepted, not rejected | A radio frame rejected by the backend cannot be resent by the driver, so rejecting it loses the status report, the demurrage timer start and the hydration start. The backend now accepts the frame, records the haul as `ESTIMATED`, and raises a Tonnage Review Alert for the dispatcher. This replaces the HTTP 400 behaviour (Req 30.1, 30.2, 30.17, 30.18). |
| Suspect `POUR_COMPLETE` volumes are accepted, not rejected | Same reasoning as the tonnage decision. A rejected radio frame cannot be resent, and it would lose the completion, the hydration cancel and the return report. The backend stores the frame, records the volumes, and raises a Volume Review Alert. Only structural errors return 400 (Req 36.6). Dispatcher volume corrections are rejected with 400 when invalid, because the dispatcher can re-enter them (Req 38.6). |
| One Pour Record per Ticket ID, built from order-independent merges | ARRIVED, POURING and COMPLETE frames can arrive in any order over two channels. Arrival and pour start times merge with `min`, the completion fields follow the latest frame timestamp, and the Ticket Status only moves forward, so any delivery order gives the same final record (Req 36.2-36.5, 36.11, 36.12). |
| Hydration ends on `POUR_COMPLETE`, not on `DUMPED_AT_HOPPER` | A ready-mix truck has no `DUMPED_AT_HOPPER` button. The concrete is out of the drum when the pour completes (Req 11.4, 36.4). |
| Agent rules run inside the ingest transaction | The frame row and every resulting state change commit or roll back together (Req 14.8, 14.9, 19.2). Broadcast events are collected during the transaction and published after commit. |
| Tonnage and inventory stored as integer tenths | Avoids floating point drift in sums, deltas and the correction arithmetic (Req 10.7, 30.5). |
| One TypeScript token module, Radix primitives, CSS Modules | A token module that generates CSS variables lets a lint rule ban every raw colour, size and radius, and lets a unit test check contrast. Radix gives accessible behaviour with no visual opinion, so every pixel is GhostLink's own. CSS Modules keep styles in plain CSS that Stylelint can inspect. A utility-class framework or a styled stock kit would hide values outside the token module (Req 41.3-41.6). |
| MapLibre GL with a self-hosted PMTiles tileset | The map must work on a LAN with no internet. One static `.pmtiles` file served with HTTP Range requests by the existing Node server needs no tile server process and no third-party service (Req 47.1, 47.2). |
| DSP in plain classes, worklets as thin wrappers | `AfskModulator` and `AfskDemodulator` are pure classes that Vitest runs in Node, so Requirement 12 round trips need no browser. |

---

## Architecture

```mermaid
flowchart LR
  subgraph DRIVER["Driver phone (browser PWA)"]
    UI["Driver App UI<br/>status buttons by Vehicle Class, Haul Entry, Pour Complete Entry, Directions, Ticket view"]
    TS["Transport Selector<br/>onLine + Reachability Check"]
    OB[("IndexedDB<br/>Outbox, pending beacon slot, tickets")]
    BS["Beacon Scheduler<br/>+ Channel Activity Detector"]
    TR["Ticket Receiver<br/>reassembly, dedupe, auto ACK"]
    TX["TX Encoder worklet"]
    RX["RX Decoder worklet"]
    UI --> TS
    BS --> TS
    TR --> TS
    TS <--> OB
    TS -->|VHF| TX
    RX --> TR
  end

  subgraph RF["VHF path (both directions)"]
    CAB["Cab radio"]
    REP["VHF Repeater"]
    DRAD["Dispatch radio"]
  end

  TX -->|audio cable| CAB
  CAB <-->|VHF| REP
  REP <-->|VHF| DRAD
  CAB -->|speaker out| RX

  subgraph DISPATCH["Dispatch dashboard (browser, LAN)"]
    DEC["RX Decoder worklet + CAD"]
    ENC["TX Encoder worklet<br/>(Transmit Station role)"]
    DASH["Dashboard UI<br/>fleet, map, alerts, billing, tickets, pours, returned concrete, tonnage and volume correction, volume summaries, channel display"]
  end

  DRAD -->|speaker out| DEC
  ENC -->|audio out| DRAD

  subgraph SERVER["server.ts (custom Node server)"]
    NEXT["Next.js App Router<br/>pages + REST route handlers"]
    WS["ws WebSocket + SSE sync server"]
    AGENT["Kiro Crew Agent<br/>(rules, in ingest transaction)"]
    SCHED["Schedulers<br/>ticket retry, hydration, no-contact, retention, radio buffer flush"]
    TDS["Ticket Downlink Sender"]
    BUF["Radio Frame Buffer (memory)"]
    DBL["Database Layer<br/>Drizzle + mysql2 pool"]
    NEXT --> AGENT
    AGENT --> DBL
    TDS --> DBL
    SCHED --> AGENT
    SCHED --> TDS
    BUF --> DBL
    NEXT --- WS
  end

  MYSQL[("MySQL 8.x<br/>InnoDB, utf8mb4")]
  DBL --> MYSQL

  TS -->|"HTTP POST /api/frames (INTERNET)"| NEXT
  TS -.->|"GET /api/health"| NEXT
  NEXT -->|"SSE /api/tickets/stream, poll /api/tickets/pending"| TR
  DEC -->|"POST /api/frames/radio (RADIO)"| NEXT
  DASH <-->|"WebSocket /ws (SSE fallback)"| WS
  WS -->|"tx.cmd frames to build"| ENC
  ENC -->|"tx.done / tx.failed"| WS
```

### Process model

`server.ts` creates one `http.Server`. A single request handler delegates to `next().getRequestHandler()`. The server attaches an `upgrade` listener for path `/ws` only, backed by `ws` (`noServer: true`), so Next.js dev HMR upgrades keep working. A service container is created once and stored on `globalThis.__ghostlink`. Route handlers read it through `getServices()`. This is needed because Next.js may bundle each route separately, and module-level singletons would otherwise be duplicated.

```typescript
// server.ts (outline)
const app = next({ dev, hostname, port });
await app.prepare();
const services = await createServices();           // db pool, agent, sender, schedulers, sync hub
(globalThis as any).__ghostlink = services;
const server = http.createServer((req, res) => handle(req, res));
const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  if (new URL(req.url!, "http://x").pathname !== "/ws") return;   // leave Next HMR alone
  wss.handleUpgrade(req, socket, head, (ws) => services.sync.attach(ws, req));
});
services.startSchedulers();                        // retry, hydration, no-contact, retention, buffer flush
server.listen(port);
```

The server starts even when MySQL is down. In that state ingest returns 503, radio frames go to the Radio Frame Buffer, and migrations plus scheduler restoration run when the pool first connects (Req 14.12, 14.15, 14.17).

### Layering

```
protocol (pure)  ->  modem (pure DSP + worklet wrappers)  ->  driver / dashboard clients
protocol (pure)  ->  server/ingest -> server/agent (rules over AgentRepo) -> db (DrizzleRepo)
```

`AgentRepo` is a transaction-scoped repository interface. Production uses `DrizzleRepo` (MySQL). Property tests use `InMemoryRepo`, and the same contract tests run against both when `MYSQL_TEST_URL` is set.

---

## Frame Protocol v0x02

All multi-byte integers are big-endian. Floats are IEEE 754 binary32 big-endian. `src/protocol/types.ts` is the single source of truth.

### Frame layout

| Offset | Size | Field | Notes |
|---|---|---|---|
| 0 | 1 | `version` | `0x02`. Any other value is rejected (Req 3.6, 3.8, 20.6). |
| 1 | 8 | `callSign` | ASCII `[A-Z0-9-]`, null-padded on the right. |
| 9 | 2 | `source` | `0x0001` TAPANA_QTZ, `0x0002` MARACAS_LMS, `0x0000` for downlink. |
| 11 | 2 | `destination` | `0x0010` BLOCK_PLANT, `0x0020`-`0x0024` CONCRETE_PLANT_1..5, `0x0000` for downlink. |
| 13 | 1 | `status` | See status table. |
| 14 | 4 | `lat` | float32. `0.0` means no fix. |
| 18 | 4 | `lon` | float32. `0.0` means no fix. |
| 22 | 4 | `timestamp` | uint32 Unix seconds. |
| 26 | 2 | `seq` | uint16 Sequence Number, wraps 65535 to 0, one counter per call sign. |
| 28 | 1 | `payloadLen` | 0-255. |
| 29 | `payloadLen` | `payload` | Layout depends on `status`. |
| 29 + `payloadLen` | 2 | `crc16` | CRC-16/CCITT-FALSE over all preceding bytes. |

Header is 29 bytes, so frame length is `31 + payloadLen`. The minimum is 31 bytes and the maximum is 29 + 255 + 2 = **286 bytes** (Req 3.20). At 1200 baud a 286-byte frame is about 2400 bits with stuffing and flags, roughly 2.0 s plus the 0.3 s preamble.

### Status codes and payloads

| Code | Name | Direction | Payload |
|---|---|---|---|
| `0xA0` | LOADED | up | Empty (length 0), or tonnage payload (below). A dump truck always sends the tonnage payload (Req 3.16). A ready-mix truck sends length 0. |
| `0xA1` | EN_ROUTE | up | Empty. |
| `0xA2` | DUMPED_AT_HOPPER | up | Empty. |
| `0xA3` | RETURNING | up | Empty. |
| `0xB0` | POSITION_BEACON | up | 4 bytes (below). |
| `0xC0` | TICKET_DOWNLINK | down | 8-255 bytes (below). Never accepted by ingest. |
| `0xC1` | TICKET_ACK | up | 5 bytes (below). |
| `0xD0` | ARRIVED_ON_SITE | up | 5-byte ticket reference (below). |
| `0xD1` | POUR_STARTED | up | 5-byte ticket reference. |
| `0xD2` | POUR_COMPLETE | up | 11 + N bytes, N = 0-32 (below). |
| `0xD3` | RETURNED_TO_PLANT | up | 5-byte ticket reference. |

**Accepted status list (Req 3.13):**

| Receiver | Accepts |
|---|---|
| AFSK Decoder (`parseFrame` with `mode: "decode"`) | `0xA0`-`0xA3`, `0xB0`, `0xC0`, `0xC1`, `0xD0`-`0xD3` |
| Ingest Endpoint (`parseFrame` with `mode: "ingest"`) | `0xA0`-`0xA3`, `0xB0`, `0xC1`, `0xD0`-`0xD3`. `0xC0` is rejected (Req 3.26). |

Any other status code is rejected by the decoder and by ingest. A `0xD0`-`0xD3` frame whose payload does not match its layout is rejected by both (Req 3.33). Volume values are never a structural error (Req 36.6).

The codes `0xD0`-`0xD3` are sent by ready-mix trucks only. The header carries the call sign, the selected route (`source`, `destination`), the current GPS fix, and a `seq` from the same per-call-sign counter as status frames, with version `0x02` and the field order above (Req 3.32).

**`0xD0`, `0xD1`, `0xD3` ticket reference payload (5 bytes, Req 3.29):**

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | `ticketId` uint32. `0` means the Driver App holds no ticket for the frame. |
| 4 | 1 | `revision` uint8. `0` when `ticketId` is `0`. |

Frame length is 36 bytes.

**`0xD2` POUR_COMPLETE payload (11 + N bytes, Req 3.30):**

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | `ticketId` uint32 (`0` when no ticket is active) |
| 4 | 1 | `revision` uint8 |
| 5 | 2 | `pouredTenths` uint16, Volume Poured in tenths of m³ (0.0 to 6553.5) |
| 7 | 2 | `returnedTenths` uint16, Volume Returned in tenths of m³ |
| 9 | 1 | `reasonCode` Return Reason Code |
| 10 | 1 | `signeeLen` N, 0-32 |
| 11 | N | `signee` UTF-8 bytes of the Signee Name |

Payload length is 11 + N, so frame length is 42 to 74 bytes (maximum 74, Req 3.30). The parser requires `payloadLen == 11 + N`, `N <= 32`, and a `signee` that decodes as valid UTF-8. Nothing else about the values is a protocol rule. The encoder is a pure function of the entry, so the bytes are identical for the internet Transport and the VHF Transport (Req 3.34).

**Return Reason Code table (Req 3.31, 13.26):**

| Code | Name | Default display label |
|---|---|---|
| `0x00` | `NONE` | none (reserved for a Volume Returned of zero) |
| `0x01` | `CUSTOMER_REFUSED` | Customer refused |
| `0x02` | `SITE_NOT_READY` | Site not ready |
| `0x03` | `EXCESS_ORDER` | Excess order |
| `0x04` | `REJECTED_QUALITY` | Rejected, quality |
| `0x05` | `HYDRATION_EXPIRED` | Hydration expired |
| `0x06` | `OTHER` | Other |

The parser treats every other byte value (`0x07`-`0xFF`) as structurally valid. The backend and the Driver App decide what counts as "in the return reason list" by looking the code up in the System Configuration.

**`0xB0` beacon payload (4 bytes, Req 3.11):**

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | `speedKmh` uint8, rounded, capped at 255 |
| 1 | 2 | `headingDeg` uint16, 0-359 |
| 3 | 1 | `lastStatus`: `0xA0`-`0xA3`, `0xD0`-`0xD3`, or `0x00` if no Status Transmission since the call sign was selected |

The header `source` and `destination` carry the selected route, and `seq` comes from the same per-call-sign counter as status frames (Req 3.12).

**`0xA0` LOADED tonnage payload (3 + N bytes, Req 3.15):**

| Offset | Size | Field |
|---|---|---|
| 0 | 2 | `tonnageTenths` uint16 (0.0 to 6553.5 t) |
| 2 | 1 | `ticketLen` N, 0-16 |
| 3 | N | `scaleTicket` ASCII `[A-Za-z0-9-]` |

A non-zero payload that does not parse exactly (length mismatch, N over 16, bad character) is rejected (Req 3.17). Tonnage bounds are not a protocol rule. They are a backend business rule (see Out-of-bounds tonnage).

**`0xC0` TICKET_DOWNLINK payload (Req 3.19, 3.20):**

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | `ticketId` uint32 (1..4294967295) |
| 4 | 1 | `revision` (1..255) |
| 5 | 1 | `fragIndex` (0-based) |
| 6 | 1 | `fragCount` (1..255) |
| 7 | 1..248 | `fragment` bytes of the Ticket Body |

Payload length is 8 to 255 bytes. In the header, `callSign` is the target, `source` and `destination` are `0x0000`, `lat` and `lon` are `0.0`, `timestamp` is the transmit time, and `seq` is drawn from the persisted per-target-call-sign downlink counter.

**`0xC1` TICKET_ACK payload (5 bytes, Req 3.24):** `ticketId` (4) + `revision` (1). The header carries the driver's call sign and current GPS fix, and `seq` comes from the driver's counter.

### Ticket Body (Req 3.21)

| Field | Encoding |
|---|---|
| `action` | 1 byte: `0x00` issue/update, `0x01` cancel |
| `batchTime` | uint32 Unix seconds |
| `siteLat`, `siteLon` | float32 each |
| `volumeTenths` | uint16 (tenths of m³) |
| `mixDesign` | 1 length byte (0-16) + ASCII |
| `customer` | 1 length byte (0-64) + UTF-8 |
| `jobSite` | 1 length byte (0-64) + UTF-8 |
| `notes` | 1 length byte (0-255) + UTF-8 (configured maximum, default 120) |

The optional Batching Plant is stored on the dashboard only and is not part of the Ticket Body (Req 31.1). The largest body is 15 + 17 + 65 + 65 + 256 = 418 bytes. With Fragment Size 16 that is 27 fragments, within the 255 limit.

### CRC-16/CCITT-FALSE

Polynomial `0x1021`, init `0xFFFF`, no input or output reflection, xorout `0x0000`, appended big-endian. Check value for ASCII `"123456789"` is `0x29B1`.

```typescript
export function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
```

A 16-bit CRC detects every error burst of 16 bits or fewer, so every single-byte corruption is detected. It cannot give distinct values for all pairs of different frames (65536 values), which matters for Property 3.

### Frame ID

```typescript
export const frameId = (callSign: string, seq: number, ts: number) =>
  `${callSign}:${String(seq).padStart(5, "0")}:${ts}`;   // e.g. "TRK07:00042:1718000000", at most 25 chars
```

The call sign is read with trailing `0x00` removed. The separator keeps the ID unambiguous. The ID derives only from header fields, so the encoder, the decoder, the server and both channels compute the same value (Req 3.9, 3.27, 19.1). Downlink frames compute an ID the same way but it is never stored.

### Fragmentation and reassembly

```typescript
// split: pure, deterministic
function fragment(body: Uint8Array, fragSize: number): Uint8Array[] {
  assert(fragSize >= 16 && fragSize <= 248);
  const out: Uint8Array[] = [];
  for (let o = 0; o < body.length; o += fragSize) out.push(body.subarray(o, o + fragSize));
  return out;                       // concat(out) === body, ascending index
}
```

`Reassembler` (Driver App, keyed by `ticketId:revision`) works as follows:

1. Ignore every frame that is not `0xC0` or whose call sign differs from the stored one. Nothing is stored, shown or ACKed (Req 33.6).
2. Discard a fragment whose revision is lower than the highest revision held or displayed for that `ticketId` (Req 33.11).
3. When a fragment has a higher revision than the held partial for the same `ticketId`, discard the old partial and start a new one (Req 33.9).
4. When `fragCount` differs from the held entry's `fragCount`, discard the held fragments and the new fragment (Req 33.8).
5. Store `fragment` at `fragIndex` and ignore a repeated index. The body is complete when indices `0..fragCount-1` are all present, and it is the concatenation in index order (Req 3.23).
6. Discard a partial held longer than the reassembly timeout (default 600 s), checked on every receipt and on a 30 s timer (Req 33.9).
7. On completion, parse the body and pass the ticket to the display and dedupe logic.

### Wire format over audio

```
[ preamble: 360 bit periods = 300 ms of alternating tones ]
[ 0x7E flag ] [ frame bytes + CRC, LSB first, HDLC bit-stuffed ] [ 0x7E flag ] [ 0x7E flag ]
```

- Bits are NRZI coded: a `0` toggles the tone, a `1` keeps it. All-zero preamble bits therefore produce alternating mark/space tones (Req 1.5).
- Mark (`1`-level) is 1200 Hz and space is 2200 Hz.
- The start-of-frame delimiter is the `0x7E` flag. After five consecutive `1` bits in the body, the encoder inserts a `0` (stuffing), and the decoder removes it. A sequence of seven `1` bits or an abort is treated as frame loss.
- The decoder accepts a frame only when it sees a flag, then at least 31 and at most 286 de-stuffed whole bytes, then a closing flag, with a valid CRC and version `0x02`.

---

## AFSK Encoder and Decoder

### Encoder (`AfskModulator`, wrapped by `afsk-encoder.worklet.ts`)

```typescript
class AfskModulator {
  constructor(private sampleRate: number, private amplitude = 0.8) {}
  // phase accumulators persist across the whole transmission and across render quanta
  private phase = 0; private bitPhase = 0; private tone: 0 | 1 = 1;
  load(frameBytes: Uint8Array): void;           // builds the bit queue: preamble, flags, stuffed body, NRZI
  render(out: Float32Array): boolean;           // fills 128-sample quantum; returns false when finished
  abort(): void;                                // zero output from next quantum
}
```

- **Phase continuity (Req 1.3):** one phase accumulator advances by `2π·f/sampleRate` per sample. Only `f` changes at a bit boundary, never the phase, so there are no discontinuities.
- **Bit timing:** `samplesPerBit = sampleRate/1200` is non-integer (for example 36.75 at 44.1 kHz). A fractional `bitPhase` accumulator decides when each bit ends, so no bit-rate error builds up.
- **Amplitude:** the output is `amplitude · sin(phase)` with `amplitude = 0.8`, so |x| ≤ 0.8 ≤ 1.0 (Req 12.3). A 5 ms raised-cosine ramp at start and end avoids clicks that would key the radio badly.
- **Sample rate:** the `AudioContext` is created with the device native rate and `sampleRate` is passed to the processor through `processorOptions` (Req 1.1).
- **Start latency (Req 1.4):** the Transport Selector posts `{type:"tx", bytes}` to the already-running worklet node. The processor begins at the next 128-sample quantum, which is under 3 ms at 44.1 kHz.
- **Abort (Req 23.7):** `{type:"abort"}` zeroes output at the next quantum. The Driver App then starts the status frame, well within 50 ms.
- **Initialisation failure (Req 1.6):** if `audioWorklet.addModule` or node creation throws, the Driver App enters `AUDIO_FAULT`, shows the audio subsystem error and disables transmission.
- **Reuse (Req 1.7):** the same module loads in the Dispatch Dashboard for the Transmit Station.

### Decoder (`AfskDemodulator`, wrapped by `afsk-decoder.worklet.ts`)

1. **Tone detection:** each sample is mixed with quadrature references at 1200 Hz and 2200 Hz. Each I/Q pair is integrated by a sliding window of `round(sampleRate/1200)` samples. The discriminator is `|mark|² − |space|²`, and its sign is the raw tone.
2. **Clock recovery (Req 2.2):** a digital PLL with a 32-bit phase counter advances `2³²/(sampleRate/1200)` per sample. On each discriminator sign change (tone transition) the counter is nudged toward the bit boundary with inertia 0.74 while locked and 0.50 while searching. The tone is sampled at mid-bit.
3. **NRZI decode:** same tone as the previous bit gives `1`, changed tone gives `0`.
4. **Framing (Req 2.3):** a shift register looks for `0x7E`. After a flag the decoder collects bits, removes stuffing, packs LSB-first bytes, and on the next flag evaluates the candidate. Preamble bits (all zeros) never form a flag, so they only train the PLL.
5. **Validation (Req 2.4, 3.6, 3.13, 3.14, 3.17, 3.25):** length, version, CRC, status code and payload structure are checked by the shared `parseFrame`. A failure emits `{type:"discard", reason}`. A pass emits `{type:"frame", bytes}` to the main thread within one quantum of the closing flag (Req 2.5).
6. **Capture settings:** `getUserMedia({audio:{echoCancellation:false, noiseSuppression:false, autoGainControl:false}})`. Browser voice processing would destroy the tones.

Noise tolerance (Req 2.7) is checked by a seeded statistical test that adds white noise at 10 dB SNR to 1000 encoded frames at 44.1 kHz and 48 kHz and asserts a frame error rate of at most 1%. This is an example test and not a universal property.

### Channel Activity Detector (`ChannelActivityDetector`)

- Runs in the decoder worklet. Every 20 ms it computes broadband RMS and the 1200/2200 Hz Goertzel energy of the incoming audio.
- After microphone permission is granted, a 500 ms warm-up seeds the noise floor from the 25th percentile of the window RMS values (and seeds the tone ring the same way). During warm-up only AFSK makes the channel busy, and quiet time is not counted.
- After warm-up the RMS floor is the 20th percentile of the window RMS values over the last 3 seconds, updated on every window whether busy or not. Steady noise therefore raises the floor within 3 seconds and cannot hold the channel busy. A percentile is used instead of the minimum so one quiet window (a dropout, a trough of AGC level wander, a lull in low-frequency room noise) cannot set a floor that ordinary windows exceed by 3 times.
- A window counts as AFSK, independent of the floor, when at least 25% of its power is in the 1200 Hz and 2200 Hz Goertzel bins (with RMS above the 1e-4 minimum floor), or when it looks like a constant-envelope carrier: crest factor (peak over RMS) of at most 1.6 and a zero-crossing rate between 1100 Hz and 2300 Hz. The carrier test is needed because random-data AFSK puts only about 4% of its power in the two 20 ms Goertzel bins.
- The channel is **busy** when a window is AFSK, or when its RMS exceeds `floor × 3` in two consecutive windows (an isolated over-threshold window is ignored), and stays busy until the signal has stayed below those thresholds for `quietPeriodMs` (default 2000, Req 13.17, 13.24).
- Trade-off: a steady single tone between 1100 Hz and 2300 Hz meets the carrier test and holds the channel busy. A non-AFSK sound that is continuously loud for more than 3 seconds becomes the new floor and stops counting as busy.
- The detector is **available** only while microphone permission is granted and the app is not emitting audio. Otherwise it reports `unavailable` and the Beacon Scheduler uses Beacon Jitter (Req 23.3, 23.4).
- The same module serves the Driver App (beacons and ACKs) and the Transmit Station (ticket downlinks).

---

## Components and Interfaces

### Driver App

#### Modules

| Module | Responsibility |
|---|---|
| `SessionStore` | Call sign (`ghostlink_call_sign`), last route, last tonnage (`ghostlink_last_tonnage`), beacon paused flag (`ghostlink_beacon_paused`), per-call-sign Sequence Number (`ghostlink_seq_<callSign>`) in localStorage. |
| `FrameAssembler` | Builds status, LOADED, beacon and ACK frames. Increments and persists the Sequence Number before returning. Sets lat/lon to `0.0` when no fix and flags the UI (Req 5.4). |
| `TransportSelector` | Chooses internet or VHF (below). |
| `Outbox` | IndexedDB stores `outbox` (keyed by Frame ID), `beaconSlot` (single record), `tickets`, `partials`. |
| `TxQueue` | Serialises audio output. Priority: STATUS (including confirmed LOADED and every `0xD0`-`0xD3` frame) > TICKET_ACK > BEACON. Only a status can abort a beacon in flight. |
| `BeaconScheduler` | Pure core `step(state, event) -> {state, effects}` plus a thin runtime with an injected clock, RNG and CAD. |
| `TicketReceiver` | `Reassembler`, dedupe, persistence, auto ACK, SSE subscription and polling. |
| `RxController` | Owns microphone permission, starts and stops the decoder, pauses decoding during any TX (Req 33.2, 33.24). |
| `GeoService` | `watchPosition`, fix age, `ACQUIRING`/`FIX`/`NO FIX`, Wake Lock. |
| `Directions` | Haversine distance and bearing, ETA, deep link builder. |
| `ButtonSet` | Maps the Vehicle Class of the stored call sign to its status buttons (below). |
| `TicketRefStore` | Holds the Active Ticket (from the ticket store) and the Last Poured Ticket (`ghostlink_last_poured` record in IndexedDB), and supplies the ticket reference for `0xD0`, `0xD1`, `0xD3` frames. |
| `PourEntryStore` | IndexedDB store `pourEntries`, keyed by Ticket ID, with the confirmed Volume Poured, Volume Returned, Return Reason Code and Signee Name (Req 35.13). |
| `PourValidation` | Pure functions `defaultReturned`, `validatePourEntry` (Req 35.3-35.10). |
| `ThemeController` | Resolves the active theme (`driver-day` or `driver-night`) from the stored mode, the ambient light sensor and the local time, and sets `data-theme` on `<html>` (UI Design System, Req 45.3-45.6). |
| `FeedbackService` | Shows the pressed and confirmation states and fires the 50 ms haptic pulse when the setting is on (Req 45.10-45.12). |

#### Transport Selector

```typescript
type Transport = "INTERNET" | "VHF";
interface SendResult { transport: Transport; delivered: boolean }

async function send(frame: EncodedFrame, deps: Deps): Promise<SendResult> {
  if (isBeacon(frame)) await deps.beaconSlot.put(frame); else await deps.outbox.put(frame);   // Req 18.1, 26.1
  if (navigator.onLine && await reachable(deps.cfg.reachabilityTimeoutMs)) {                    // Req 16.1-16.3
    const r = await postFrame(frame.bytes, deps.cfg.internetSendTimeoutMs);                     // Req 16.6
    if (r.status === 200) { await deps.remove(frame); return { transport: "INTERNET", delivered: true }; } // 16.11, 18.2
    // network error, timeout, 5xx incl. 503 -> fall through (16.7-16.9, 14.16)
    // 4xx: frame is invalid or rejected; see Error Handling
  }
  await deps.txQueue.emitAudio(frame);                                                          // Req 16.4, 16.5
  if (isBeacon(frame)) await deps.beaconSlot.clear(frame);                                      // Req 26.5
  return { transport: "VHF", delivered: false };   // stays in Outbox until HTTP 200 (18.3)
}
```

Rules:

- `reachable()` is a `GET /api/health` with `AbortController` at `reachabilityTimeoutMs` (default 2000). Any successful HTTP response counts as reachable, including a body that reports the database as unavailable. The POST then returns 503 and the frame falls back to VHF.
- A 400 from ingest is a permanent rejection. The frame is removed from the Outbox and is not sent over VHF, because the backend would reject it again.
- `isBeacon` is true only for `0xB0`. A `LOADED` frame with a tonnage, every `0xD0`-`0xD3` frame and every `0xC1` frame go to the Outbox (Req 18.9). Because the Ingest Endpoint never answers 400 for volume values, a confirmed `POUR_COMPLETE` is never dropped from the Outbox for a volume reason.
- Outbox re-send runs only when `autoResend` is enabled, `navigator.onLine` becomes true and a reachability check passes. It sends frames in ascending timestamp order, removes each on 200, and keeps it on any failure (Req 18.4-18.8). A pending beacon older than the Stale Beacon Age is dropped instead of re-sent (Req 26.6).
- A VHF send of a beacon waits for the eligibility rules of Requirement 23. A VHF send of a Ticket ACK applies only the CAD/jitter rules and the status guard, not the VHF floor (Req 33.19).
- The Transport Indicator is updated when the transport is chosen (in progress) and fixed when the send completes (Req 17.1-17.4).

#### Beacon Scheduler

State: `{ beaconing: 'ACTIVE'|'PAUSED'|'SUSPENDED'|'STOPPED', lastAssembledAt, lastVhfStartAt, pending?: Beacon, statusTxInProgress, speed?, lastFix }`.

| Event | Behaviour |
|---|---|
| call sign selected | `ACTIVE`, start `watchPosition`, acquire Wake Lock (Req 22.1, 24.1, 24.4). |
| interval due | Interval is the Moving Beacon Interval if speed is unavailable or at or above 5 km/h, else the Stationary Beacon Interval (Req 22.2-22.4). If the latest fix is older than the maximum GPS fix age, skip and wait for the next interval (Req 24.2). Otherwise assemble a beacon, persist the new Sequence Number, replace the pending slot, and submit it to the Transport Selector. |
| selector chooses INTERNET | Send at once. No floor, CAD check or jitter (Req 23.1). |
| selector chooses VHF | Eligible when `now ≥ lastVhfStartAt + vhfFloor`, no Status Transmission is in progress, and either CAD reports quiet for `quietPeriodMs` or the random jitter (0 to `maxJitter`) has elapsed. On becoming eligible, replace the pending beacon with one assembled from the current fix (Req 23.9). If that beacon is older than the Stale Beacon Age, discard it (Req 26.3). |
| status tapped | Schedule unchanged. Update `lastStatus` for later beacons (Req 22.9). If a beacon is being emitted, abort it and start the status within 50 ms. The aborted beacon counts as a VHF start for the floor. A pending beacon waits for the status to finish (Req 23.5-23.7). |
| pause tapped | `PAUSED`, discard the pending beacon (Req 25.2). Persist `ghostlink_beacon_paused`. |
| resume tapped | `ACTIVE`, assemble a beacon at once (Req 25.3). |
| page hidden / visible | `SUSPENDED`, then `ACTIVE`. On return, assemble a beacon at once if an interval has elapsed (Req 24.8, 24.9). |
| Change Driver / logout | `STOPPED`, discard the pending beacon, release Wake Lock, clear the `watchPosition` watch, and delete tickets and partial bodies of the previous call sign (Req 25.8, 33.23). |

The pure `step` function takes time and random jitter as inputs, which makes Properties 12, 13 and 14 testable without timers.

#### Driver App state machine

The app runs four parallel regions. The status buttons of the call sign's Vehicle Class are available in every state except while a Status Transmission is in progress (Req 5.7, 15.3, 23.8, 25.4, 33.21).

```mermaid
stateDiagram-v2
  [*] --> Boot
  Boot --> AudioFault: worklet init fails
  Boot --> CallSignSelect: no stored call sign
  Boot --> Ready: stored call sign
  CallSignSelect --> Ready: tap call sign
  Ready --> CallSignSelect: Change Driver
  AudioFault --> [*]

  state Ready {
    [*] --> Main
    Main --> HaulEntry: tap LOADED (dump truck)
    HaulEntry --> Main: confirm (valid) / cancel
    HaulEntry --> HaulEntry: invalid entry (stay, show message)
    Main --> PourEntry: tap POUR_COMPLETE (ready-mix, ticket or persisted entry exists)
    Main --> NoTicketNotice: tap POUR_COMPLETE (ready-mix, no ticket, no persisted entry)
    NoTicketNotice --> Main: cancel
    NoTicketNotice --> Main: confirm (send ticket 0 frame)
    PourEntry --> Main: confirm (valid) / cancel
    PourEntry --> PourEntry: invalid entry (stay, show message)
    Main --> Directions: tap Directions
    Directions --> Main: tap dismiss
    Main --> CancelNotice: cancel revision of Active Ticket
    CancelNotice --> Main: tap dismiss
  }
```

Parallel regions inside `Ready`:

```mermaid
stateDiagram-v2
  state "Tx region" as T {
    [*] --> TxIdle
    TxIdle --> StatusTx: status/LOADED confirmed
    TxIdle --> AckTx: ticket displayed
    TxIdle --> BeaconTx: beacon eligible (VHF)
    BeaconTx --> StatusTx: status tapped (abort beacon)
    StatusTx --> TxIdle: done
    AckTx --> TxIdle: done
    BeaconTx --> TxIdle: done
  }
  state "Beaconing region" as B {
    [*] --> ACTIVE
    ACTIVE --> PAUSED: tap pause
    PAUSED --> ACTIVE: tap resume
    ACTIVE --> SUSPENDED: page hidden
    SUSPENDED --> ACTIVE: page visible
    ACTIVE --> STOPPED: Change Driver
    PAUSED --> STOPPED: Change Driver
  }
  state "Rx region" as R {
    [*] --> RxOn
    RxOn --> RxMutedTx: any audio TX
    RxMutedTx --> RxOn: TX complete
    RxOn --> PermDenied: mic denied
    PermDenied --> RxOn: tap "Enable VHF tickets"
  }
```

**Haul Entry Screen (Req 29):**

- Opens only for a dump truck tapping LOADED. Every other status, and LOADED on a ready-mix truck (empty payload), goes straight to assembly (Req 29.13).
- Prefill: `ghostlink_last_tonnage`, else the call sign's nominal tonnage. Source selector is preselected from the stored route and shows the material name (Req 29.3, 29.4).
- Validation `validateEntry(tenths, bounds)`: accept if and only if the value is a positive multiple of 0.1 t within `[min, max]`, inclusive. Scale ticket accepted if and only if it matches `^[A-Za-z0-9-]{0,16}$`. On failure the screen stays open, shows the entered value and the permitted range, and sends nothing (Req 29.10, 29.11).
- Confirm: request a GPS fix (max age 30 s, timeout 10 s), assemble `LOADED` with the tonnage payload and the selected source code, persist `ghostlink_last_tonnage`, store the selected source as the route source, and pass the frame to the Transport Selector (Req 29.7-29.9). Prefilled valid values need one tap (Req 29.6).
- Beacons continue while the screen is open (Req 29.14).
- Keypad targets are at least 56 CSS px.

**Status buttons by Vehicle Class (Req 5.1, 5.11):**

```typescript
const DUMP_BUTTONS = [0xA0, 0xA1, 0xA2, 0xA3] as const;                       // LOADED, EN_ROUTE, DUMPED_AT_HOPPER, RETURNING
const READY_MIX_BUTTONS = [0xA0, 0xA1, 0xD0, 0xD1, 0xD2, 0xA3, 0xD3] as const; // LOADED, EN_ROUTE, ARRIVED_ON_SITE, POUR_STARTED, POUR_COMPLETE, RETURNING, RETURNED_TO_PLANT
export const buttonsFor = (kind: "DUMP" | "READY_MIX") => (kind === "DUMP" ? DUMP_BUTTONS : READY_MIX_BUTTONS);
```

`ButtonSet` reads `kind` from the Vehicle Class of the stored call sign in the config. A dump truck shows four buttons and a ready-mix truck shows seven, in lifecycle order, with no `DUMPED_AT_HOPPER` button. Tap handling is a single dispatch on the code:

| Button | Handling |
|---|---|
| `LOADED`, dump truck | Haul Entry Screen (Req 29), tonnage payload. |
| `LOADED`, ready-mix | Plain status frame, payload length 0 (Req 29.13). |
| `EN_ROUTE`, `DUMPED_AT_HOPPER`, `RETURNING` | Plain status frame with empty payload. |
| `ARRIVED_ON_SITE`, `POUR_STARTED` | Frame with the ticket reference of the Active Ticket, or `0`/`0` when none (Req 5.12). |
| `POUR_COMPLETE` | Pour Complete Entry Screen (below). |
| `RETURNED_TO_PLANT` | Frame with the ticket reference of the Last Poured Ticket, or `0`/`0` when none. After the frame is passed to the Transport Selector, the Last Poured Ticket is cleared (Req 5.12, 5.14). |

All plain and reference-bearing frames use the GPS request and assembly rules of Req 5.2-5.5 and count as Status Transmissions (buttons disabled while one is in progress, Req 5.7).

**Active Ticket and Last Poured Ticket (Req 33.25, 33.26, 5.12-5.14):**

| Event | Active Ticket | Last Poured Ticket |
|---|---|---|
| Ticket displayed (non-cancel, highest revision) | replaced by the new ticket | unchanged |
| Cancellation revision for the Active Ticket | cleared, Directions destination restored | unchanged |
| Pour Complete confirmed | cleared, Directions destination restored | set to the confirmed ticket |
| `RETURNED_TO_PLANT` passed to the Transport Selector | unchanged | cleared |
| Change Driver | stored tickets deleted | cleared, `pourEntries` deleted |

The Last Poured Ticket is stored as `{ticketId, revision}` in IndexedDB so that it survives a restart between the pour and the return.

**Pour Complete Entry Screen (Req 35):**

- Target: `target = activeTicket ?? lastPouredTicket`. `entry = pourEntries[target.ticketId]` when a target exists.
- Opens on `POUR_COMPLETE` when a target or a persisted entry exists. The `POUR_COMPLETE` frame is withheld until the driver confirms (Req 35.1). If neither exists, the screen shows the "no ticket is active, dispatch will enter the volumes" notice, and confirm sends ticket `0`/`0`, poured `0`, returned `0`, reason `NONE` (Req 35.15).
- Prefill: the persisted `entry` when one exists (Req 35.14), else the ticket volume of the Active Ticket as Volume Poured and `defaultReturned` as Volume Returned, which is `0.0` for the prefilled value (Req 35.3). A persisted entry is re-sent as a new frame with a new Sequence Number and the current timestamp.
- Layout: ticket volume, keypad with 56 CSS px targets, Volume Returned with an Override control, one-tap return reason buttons from the config list, an optional Signee Name field, confirm and cancel (Req 35.2).
- The Volume Returned follows the Volume Poured until the driver overrides it, and then it stays fixed (Req 35.5, 35.6). Recompute runs synchronously on each key press, so it is well under 100 ms.
- Reason buttons appear with none preselected while the Volume Returned is above `0.0` and the driver must pick one. At `0.0` the reason is `NONE` and the buttons are hidden (Req 35.7, 35.8).

```typescript
/** integer tenths; exact, never uses floating point */
export const defaultReturned = (ticketTenths: number, pouredTenths: number) =>
  Math.max(0, ticketTenths - pouredTenths);

export function validatePourEntry(i: {
  ticketTenths: number | null;      // null when no ticket (frame with ticket 0 is sent without validation)
  pouredTenths: number; returnedTenths: number; reasonCode: number;
  signee: string; toleranceTenths: number; reasonCodes: ReadonlySet<number>;
}): { ok: true } | { ok: false; message: string; maxTotalTenths: number } {
  const bad = (m: string) => ({ ok: false as const, message: m, maxTotalTenths: (i.ticketTenths ?? 0) + i.toleranceTenths });
  if (!Number.isInteger(i.pouredTenths) || !Number.isInteger(i.returnedTenths) || i.pouredTenths < 0 || i.returnedTenths < 0) return bad("volume");
  if (i.ticketTenths !== null && i.pouredTenths + i.returnedTenths > i.ticketTenths + i.toleranceTenths) return bad("total");
  if (i.returnedTenths > 0 && (i.reasonCode === 0 || !i.reasonCodes.has(i.reasonCode))) return bad("reason");
  if (new TextEncoder().encode(i.signee).length > 32) return bad("signee");
  return { ok: true };
}
```

- Volume values are parsed from the keypad as decimal strings with at most one fraction digit and converted to integer tenths by string manipulation, so `0.1 + 0.2` style errors cannot occur (Req 35.4). A value with more than one fraction digit is not accepted by the keypad.
- When the poured volume exceeds the ticket volume, `defaultReturned` shows `0.0` instead of a negative number, and the total check still applies. The exact equality `returned = ticket − poured` is therefore stated for `0 ≤ poured ≤ ticket` (Req 12.29).
- On invalid entry the screen stays open and shows the entered values, the ticket volume and the permitted maximum total (`ticket + tolerance`), and sends nothing (Req 35.10).
- On confirm with valid values: request a GPS fix (Req 5.3-5.4), write `pourEntries[ticketId]` to IndexedDB, set the Last Poured Ticket and clear the Active Ticket (restoring the Directions destination, Req 33.25), assemble the `0xD2` frame with the ticket reference of the target and pass it to the Transport Selector. The entry is persisted before the frame is queued, so a crash after confirm still lets the driver re-send (Req 35.13, 35.14). Cancel closes the screen with no side effects (Req 35.12).
- Beacons continue while the screen is open (Req 35.16). The confirmed frame is a Status Transmission for Requirements 5, 17 and 18 (Req 35.17). `toleranceTenths` and `reasonCodes` come from the cached System Configuration (Req 35.18).

**Ticket display and ACK (Req 33):** see Ticket Receiver below.

**Directions (Req 15):**

```typescript
export function haversine(a: LatLon, b: LatLon): { distanceM: number; bearingDeg: number } {
  const R = 6371008.8, φ1 = rad(a.lat), φ2 = rad(b.lat), Δφ = φ2 - φ1, Δλ = rad(b.lon - a.lon);
  const h = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  const distanceM = 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return { distanceM, bearingDeg: distanceM === 0 ? 0 : (deg(Math.atan2(y, x)) + 360) % 360 };
}
export const etaSeconds = (distanceM: number, speedMs?: number) =>
  speedMs && speedMs > 0 ? distanceM / speedMs : undefined;     // Req 15.10
```

- Destination: the Active Ticket's coordinates if one exists, otherwise the selected route destination's configured Site Coordinates (Req 15.4, 15.5, 15.15, 33.16).
- Online (`navigator.onLine` and a reachability check): show a Navigation Deep Link. Google Maps `https://www.google.com/maps/dir/?api=1&origin={lat},{lon}&destination={lat},{lon}&travelmode=driving` is the default. Apple Maps (`https://maps.apple.com/?saddr=…&daddr=…&dirflg=d`) is offered on iOS and Waze (`https://waze.com/ul?ll={lat},{lon}&navigate=yes`) as an alternative (Req 15.6, 15.7).
- Offline: distance, a compass arrow rotated by `bearing − deviceHeading`, and ETA from the current speed, all computed on-device (Req 15.8, 15.9). If speed is zero or unavailable, ETA reads "unavailable".
- No coordinates for the destination: show a message and withhold the link and the offline view (Req 15.11).
- GPS telemetry and VHF transmission continue while the screen is open (Req 15.12), and dismiss is one tap (Req 15.13).

**Microphone permission (Req 33.1-33.3):** `RxController` requests permission on call sign selection and on launch with a stored call sign. On denial it shows a persistent "VHF ticket receipt is off" banner with a single-tap "Enable" control and continues with internet delivery. Status buttons, beacons and the Outbox are unaffected. The CAD reports unavailable, so VHF beacons and ACKs use jitter.

#### Ticket Receiver

```typescript
interface TicketReceiver {
  onRadioFrame(f: ParsedFrame): void;           // 0xC0 only, call sign must match
  onInternetTicket(t: DeliveryTicket): void;    // from SSE or poll
}
```

Common path for a completed or pushed ticket `(id, rev)` (Req 33.10-33.17):

1. `held = highest revision stored for id`.
2. If `rev < held`: discard silently, no ACK (Req 33.11).
3. If `(id, rev)` is already stored: do not display again, but send an ACK (Req 33.12).
4. Otherwise store in IndexedDB, replace the Active Ticket, display once, then assemble a `0xC1` frame without any driver action (GPS fix per Req 5.3-5.4, next Sequence Number, persist it) and pass it to the Transport Selector (Req 33.13, 33.14). The ticket is stored in IndexedDB before the ACK is sent.
5. If the action is cancel and the ticket is the Active Ticket: show a cancellation notice naming customer and job site, clear the Active Ticket, restore the Directions destination to the route destination, and send the ACK for the cancel revision (Req 33.17). Dismiss is one tap (Req 33.18).

Transport: while `navigator.onLine` and a reachability check pass, hold an `EventSource` on `/api/tickets/stream?callSign=…` with automatic reconnect. If the SSE connection cannot be established, poll `/api/tickets/pending` every `ticketPollIntervalSec` (default 15) (Req 33.4, 33.5). The poll also sets Driver Presence on the server.

The ticket view uses text of at least 24 CSS px and needs no typing (Req 33.15).

### Dispatch Dashboard

| Component | Responsibility |
|---|---|
| `SyncClient` | `/ws` WebSocket with fallback to `/api/events` SSE. On disconnect shows a disconnected indicator and reconnects every 5 s (Req 7.4). Receives the snapshot first, then incremental events. |
| `RadioReceiver` | Runs the decoder worklet. Valid `0xA*`, `0xB0`, `0xC1` and `0xD*` frames are POSTed to `/api/frames/radio` (Req 6.9, 27.9). `0xC0` frames are not submitted. They are reported to the server over the WebSocket (`decoder.downlinkSeen`), which logs `DOWNLINK_SEEN` (Req 32.22). Discards are reported to the server over the WebSocket (`decoder.discard`) so the session discard count is shared. Mic permission denial shows an error with a retry prompt (Req 2.6). |
| `FleetPanel` | `DataTable` of trucks. Each row shows a `StatusBadge` (token colour, icon shape and label, see the table below), last-seen time, and the `NO CONTACT` flag (Req 6.3, 28.8, 28.9, 46.4). |
| `MapPanel` | MapLibre GL map of last positions on the offline Vector Basemap, with `TruckMarker`, `SiteMarker` and the `NO CONTACT` marker style. Beacons move the marker and do not change the status color (Req 27.1, 27.2, 47.1-47.5). |
| `FrameList` | Frames sorted by timestamp descending with call sign, source, destination, status, coordinates, received time and Channel (Req 6.1). |
| `CountersBar` | Valid status frames, discarded frames, and per-Channel counts for status frames, beacons and Ticket ACKs, kept separate (Req 6.6, 6.7, 27.4, 32.21). |
| `ChannelDisplay` | Shows for each frame the Channel (`RADIO` or `INTERNET`) it first arrived on, the Transmit Station state, and the CAD state of the dispatch radio. |
| `AlertsPanel` (the Alert Area, always visible, see Dashboard layout) | Active low-stock, hydration warning/expiry, Tonnage Review, Volume Review, and `UNDELIVERED` ticket alerts, each with acknowledge (Req 8.4, 8.5, 11.6, 30.18, 31.13, 36.7). A Volume Review alert shows call sign, Ticket ID, ticket volume, Volume Poured, Volume Returned, the Volume Tolerance, the raising condition, and a link that opens the `VolumeCorrectionDialog` for the ticket. It is marked resolved when a correction is applied or the dispatcher acknowledges it. |
| `InventoryPanel` | Per-plant quartzite and limestone levels. |
| `BillingLog` | Demurrage events with all fields (Req 9.5). Loading events show the loading site. Site Demurrage events show the Ticket ID, the job site name as the site, the Site Free Time, the On-Site Wait, the excess minutes and the charge (Req 9.8, 39.6). |
| `TonnageLog` | Entries with tonnage, source (`ENTERED`/`ESTIMATED`), scale ticket, corrected indicator, audit list in ascending time order, cumulative per source-destination pair for the operational day with the `ESTIMATED` portion (Req 10.3, 10.5, 10.6, 30.12). |
| `TonnageCorrectionDialog` | New tonnage (0.1 t), dispatcher name. Generates a `correctionId` (UUID v4) when opened and reuses it on retry (Req 30.4, 30.7). |
| `HydrationPanel` | Remaining time per ready-mix call sign, refreshed every minute from `expires_at` (Req 11.2). |
| `TicketForm` | Create and update form with all fields of Req 31.1, including the optional Batching Plant drop-down (`CONCRETE_PLANT_1`-`5` or empty), and client-side validation mirrored from the server. |
| `TicketList` | Columns of Req 31.12 plus, for each ticket with a Pour Record, ordered volume, Volume Poured, Volume Returned, Return Reason, On-Site Wait, Pour Duration, Site Demurrage charge and a corrected indicator (Req 39.1). An `UNDELIVERED` alert, resend, and mark Arrived/Pouring or Completed. Status actions are offered only where the transition is legal. |
| `TicketDetail` | Latest revision, revision history, delivery attempts, and the Pour Record with ordered, poured and returned volumes, arrival, pour start, pour complete and return times, the Signee Name, On-Site Wait, Pour Duration, Site Demurrage, and the Volume Audit Entries in ascending time order (Req 38.8, 39.1). Hosts the `VolumeCorrectionDialog`. |
| `VolumeCorrectionDialog` | New Volume Poured and Volume Returned (0.1 m³), an optional return reason selector from the config list, dispatcher name. Generates a `correctionId` (UUID v4) when opened and reuses it on retry. Client validation mirrors Req 38.6 (Req 38.1, 38.4). |
| `ReturnedConcretePanel` | Table of Returned Concrete Records with Ticket ID, plant code, volume, return reason, return time and Disposition. Records in `PENDING` are highlighted at the top. Each row has a Disposition control (`REUSED`, `WASTED`, `CREDITED`) and a dispatcher name field (Req 37.4, 37.5). |
| `VolumeSummaryPanel` | Daily summary per Batching Plant (with `UNASSIGNED`) and per customer name, each row showing the sum of ordered, poured and returned volume, in m³ with one decimal. Refreshes from the `pour` and `returned` broadcasts (Req 39.2-39.5). |
| `TransmitStationToggle` | Enables this client as the single Transmit Station. The server disables the previous one (Req 32.8). |

**Status colours (Req 6.3, 44.2, 44.3):** each load status has a hue family, a distinct icon shape and a text label. The hues are Design Tokens (`--color-status-<name>`, values per theme in the UI Design System) and no component names a colour. `StatusBadge` always renders colour, icon and label together.

| Status | Hue family | Token | Icon shape | Label (config term) |
|---|---|---|---|---|
| `LOADED` | green | `--color-status-loaded` | `status-loaded` (arrow into a bed) | Loaded |
| `EN_ROUTE` | blue | `--color-status-en-route` | `status-en-route` (right arrow) | En Route |
| `DUMPED_AT_HOPPER` | yellow | `--color-status-dumped` | `status-dumped` (tipped bed over hopper) | Dumped at Hopper |
| `RETURNING` | grey | `--color-status-returning` | `status-returning` (U-turn arrow) | Returning |
| `ARRIVED_ON_SITE` | orange | `--color-status-arrived` | `status-arrived` (site flag) | Arrived on Site |
| `POUR_STARTED` | purple | `--color-status-pour-started` | `status-pour-started` (chute with flow) | Pour Started |
| `POUR_COMPLETE` | teal | `--color-status-pour-complete` | `status-pour-complete` (drum with check) | Pour Complete |
| `RETURNED_TO_PLANT` | brown | `--color-status-returned` | `status-returned` (plant with return arrow) | Returned to Plant |

The colour comes from `trucks.last_status`, which a Position Beacon never changes (Req 27.2). The purple hue is a flat fill for one status. Req 42.1 bans purple, indigo and violet gradient backgrounds and gradient text, and the lint rules ban every gradient.

**Transmit Station client:** on `tx.cmd {attemptId, frames[]}` from the server it plays the frames in order through the `AfskModulator`. For each frame it runs the courtesy protocol:

1. Wait while the radio audio input is busy (receiving a frame or CAD busy) (Req 32.10).
2. When idle for `quietPeriodMs`, wait a random Downlink Backoff in `[0, maxDownlinkBackoffMs]`. If activity is detected during the wait, restart the wait from the end of that activity (Req 32.11).
3. Emit the frame audio, then repeat for the next frame.

It then reports `tx.done {attemptId, endedAt}`, or `tx.failed {attemptId, reason}` for no audio permission or an encoder fault. Frames are pre-built by the server (call sign, sequence numbers, CRC), so the persisted downlink counter (Req 32.7) stays server-side.

### Server modules

| Module | Responsibility |
|---|---|
| `IngestService` | `ingest(bytes, channel, receivedAt)` validation, transaction, post-commit publish. |
| `KiroCrewAgent` | Deterministic rule set over `AgentRepo` (below), including pour tracking, returned concrete, and volume corrections. |
| `VolumeReportService` | Read-side queries for `/api/pours`, `/api/returned-concrete`, `/api/reports/volumes`, and the dashboard volume summaries. Uses the operational day (below). |
| `TicketService` | Create, update, cancel, status change, list, validation. |
| `TicketDownlinkSender` | Delivery attempts, retry scheduler, ACK handling (below). |
| `SyncHub` | WebSocket and SSE clients, snapshot, broadcast, Transmit Station registry, Driver Presence. |
| `RadioFrameBuffer` | Bounded in-memory FIFO plus flush loop. |
| `Scheduler` | One timer wheel for ticket retries, hydration warning/expiry, no-contact sweep (10 s), position retention (daily), buffer flush (5 s probe while degraded). |
| `ConfigProvider` | Loads `config/system-config.ts`, validates, hot-reloads on file change. |
| `Db` | Pool, retry/backoff, migrations, health. |

#### Ingest pipeline

```mermaid
sequenceDiagram
  participant C as Client (Driver App or dashboard)
  participant R as Route handler
  participant I as IngestService
  participant D as MySQL (one transaction)
  participant H as SyncHub
  C->>R: POST /api/frames (bytes)  [or /api/frames/radio]
  R->>I: ingest(bytes, channel)
  I->>I: parseFrame: CRC, version, status, payload
  alt invalid
    I-->>R: 400 (state unchanged)
  else valid
    I->>D: BEGIN
    I->>D: INSERT frames/positions ... ON DUPLICATE KEY UPDATE dup_count=dup_count+1
    alt affectedRows = 2 (duplicate)
      I->>D: ROLLBACK (nothing else written)
      I-->>R: 200 duplicate
    else affectedRows = 1 (new)
      I->>D: truck last_seen, position, agent rules
      I->>D: COMMIT
      I->>H: publish events (after commit)
      I-->>R: 200 accepted
    end
  end
  Note over I,D: connection error: retry with backoff within budget, then 503 (or buffer if radio)
```

`INSERT … ON DUPLICATE KEY UPDATE dup_count = dup_count + 1` gives a deterministic result. MySQL reports 1 affected row for an insert and 2 for an update that changed a value. The `mysql2` default `FOUND_ROWS` flag does not change that for changed rows. The duplicate's row lock also makes two simultaneous arrivals of one Frame ID (internet plus radio) serialise, so only one applies agent changes.

**Validation order in `parseFrame`:** length (31-286) → version → CRC → status code allowed → payload shape for that status (including the `0xD0`-`0xD3` layouts, Req 3.33). For ingest, status `0xC0` is rejected (Req 3.26). Errors map to HTTP 400 with `{error, field}`.

**Out-of-bounds tonnage (Req 30.1, 30.2):** tonnage bounds are not checked in `parseFrame`. After parsing, `IngestService` checks the call sign's Vehicle Class bounds. An out-of-bounds `LOADED` frame is processed like any other. The frame row stores `tonnage_in_bounds = 0`, the status and demurrage/hydration timers start normally, and the agent writes a `TONNAGE_REVIEW` alert (call sign, reported tonnage, bounds, frame ID) in the same transaction. The response is 200. When the linked `DUMPED_AT_HOPPER` arrives, the haul is recorded as `ESTIMATED` (nominal tonnage), the alert is linked to the new tonnage log entry, and a dispatcher fixes it through the normal correction flow (Req 30.17, 30.18). The Driver App still prevents out-of-bounds entry (Req 29.10), so this path only handles a misconfigured app, config drift between driver and server, or corruption that still passes the CRC. A `LOADED` call sign missing from the config is rejected with 400 (unknown call sign), as is any frame whose call sign is not provisioned.

**Suspect pour volumes (Req 36.6):** `parseFrame` checks only the `0xD2` layout. Volume sums, the return reason list, ticket linkage and ticket cancellation are business checks made by the agent inside the transaction. A `POUR_COMPLETE` that fails any of them is stored, applied, and paired with a `VOLUME_REVIEW` alert in the same transaction, and the response is 200. A `0xD2` frame therefore never produces 400 because of its volume values (Req 12.30).

**Operational day:** the day boundary for daily tonnage and volume summaries is local midnight in UTC−04:00 (Trinidad has no daylight saving), set by `server.operationalDayOffsetMinutes` (default −240, a design addition). Timestamps stay in UTC in MySQL. `VolumeReportService` converts the offset with `DATE(CONVERT_TZ(...))` or the equivalent `DATE_ADD(ts, INTERVAL offset MINUTE)`.

---

## UI Design System

This section covers Requirements 41-50 and the colour rule of Requirement 6.3. Both apps are Next.js client UIs that share one token module, one component set and one set of quality gates.

### Visual direction

GhostLink looks like the software in a rail control room, an airline operations centre or a fleet telematics console, and like the terminal bolted into a quarry truck. The traits that follow from that:

- **Flat and framed.** Panels are separated by 1 px rules on a graphite ground, not by cards with shadows. Corners are square or nearly square (0-6 px).
- **Colour carries meaning.** The neutral palette is grey with one lime accent. Chromatic colour appears only for load status, severity, `NO CONTACT` and delivery state, and it always comes with an icon shape and a text label.
- **Dense and numeric.** Tables use 28 px rows, monospace call signs and codes, tabular figures and right-aligned numbers. The dashboard shows five panels at once and has no empty margins for decoration.
- **Big and blunt in the cab.** The Driver App uses 64 px buttons, 24 px primary text, 7:1 contrast and no hover states.
- **No marketing surface.** No hero, no greeting, no gradient, no glass, no illustration, no emoji. The first screen is the working screen.

### Design tokens

**Single source.** `src/design/tokens.ts` holds every visual value as typed constants. `scripts/build-tokens.ts` generates `src/design/tokens.css` from it (`npm run tokens`, run by `predev`, `prebuild` and `pretest`). The generated file is committed, and CI fails when regenerating it changes the file (Req 41.1). Both apps import `tokens.css` once from the root layout and `tokens.ts` for the few values that scripts need (the map style, the status table, the contrast tests) (Req 41.2).

```typescript
// src/design/tokens.ts (excerpt)
export type ThemeName = "driver-day" | "driver-night" | "dash-dark" | "dash-light";

export const neutral = {                 // graphite (dark end) to steel (light end)
  "1000": "#07090A", "950": "#0B0F12", "925": "#0F1316", "900": "#101417", "875": "#14191D",
  "850": "#171C20", "800": "#1F262B", "750": "#232B30", "700": "#2C353B", "650": "#33404A",
  "600": "#47535C", "550": "#5B6770", "500": "#6B7882", "400": "#A3AEB6", "300": "#C5CCD1",
  "250": "#D9DEE1", "200": "#E6EAED", "150": "#E9ECEE", "100": "#F4F5F6", "050": "#F7F8F9", "000": "#FFFFFF",
} as const;
export const lime = { "300": "#C2DD2E", "400": "#A9C226", "700": "#4F6A00", "800": "#3E5600", "900": "#2B3A00" } as const; // the one brand accent hue

export interface ThemeTokens {
  color: Record<ColorToken, string>;           // semantic colours, see the theme tables
  map: Record<MapToken, string>;               // basemap colours (dashboard themes only)
}
export const themes: Record<ThemeName, ThemeTokens> = { /* values in the tables below */ };

export const scale = {
  type:      { xs: [12, 16], sm: [13, 18], md: [14, 20], lg: [16, 22], xl: [20, 26], "2xl": [24, 30], "3xl": [32, 38], "4xl": [44, 50] },  // [px, line-height px]
  space:     [0, 2, 4, 8, 12, 16, 24, 32, 48, 64],     // --space-0 .. --space-9
  radius:    { 0: 0, 1: 2, 2: 4, 3: 6 },               // plus --radius-lamp: 50%, StatusLamp only
  border:    { 1: 1, 2: 2, 3: 3 },
  elevation: { none: "none", "overlay-1": "0 2px 4px", "overlay-2": "0 4px 8px" },   // blur at most 8 px; colour comes from --color-shadow
  motion:    { instant: 0, fast: 80, base: 120, slow: 200 },   // ms, 200 is the maximum
  size:      { statusButton: 64, target: 48, keypadKey: 56, gap: 12, rowCompact: 28, rowMax: 32, focusWidth: 3, focusOffset: 2 },
  icon:      { sm: 16, md: 20, lg: 24, xl: 32, xxl: 40 },
} as const;

export const CONTRAST_PAIRS: readonly ContrastPair[] = [ /* fg token, bg token, minimum ratio, theme filter */ ];
export function contrastRatio(fg: string, bg: string): number { /* WCAG 2.x relative luminance */ }
export function toCssVariables(): string { /* used by build-tokens.ts */ }
```

**Generated CSS shape.** Scale tokens go on `:root`. Colour tokens go on one block per theme, selected by the `data-theme` attribute on `<html>`:

```css
:root { --font-sans: var(--ff-plex-sans), sans-serif; --font-mono: var(--ff-plex-mono), monospace;
        --text-md: 14px; --text-md-lh: 20px; --space-4: 12px; --radius-1: 2px; --motion-base: 120ms; /* ... */ }
:root[data-theme="driver-night"] { color-scheme: dark; --color-bg: #07090A; --color-surface: #101417; /* ... */ }
@media (prefers-reduced-motion: reduce) { :root { --motion-fast: 0ms; --motion-base: 0ms; --motion-slow: 0ms; } }
```

**Neutral palette and accent.** The primitives above are the only neutral greys. The accent is one hue, Signal Lime, in five steps. It marks focus, selection, primary buttons and site markers, and never marks a status.

**Semantic colours per theme** (Req 44.1, 44.4, 44.5, 49.3). Ratios in brackets are against `--color-surface`, except where stated.

| Token | Driver Day | Driver Night | Dashboard Dark | Dashboard Light |
|---|---|---|---|---|
| `--color-bg` | `#F4F5F6` | `#07090A` | `#0F1316` | `#E9ECEE` |
| `--color-surface` | `#FFFFFF` | `#101417` | `#171C20` | `#F7F8F9` |
| `--color-surface-raised` | `#FFFFFF` | `#171C20` | `#1F262B` | `#FFFFFF` |
| `--color-surface-pressed` | `#C5CCD1` | `#2C353B` | `#2C353B` | `#C5CCD1` |
| `--color-surface-hover` | not used | not used | `#1F262B` | `#E9ECEE` |
| `--color-text` | `#0B0F12` (19.2) | `#D9DEE1` (13.7) | `#E6EAED` (14.2) | `#14191D` (16.6) |
| `--color-text-muted` | `#33404A` (10.6) | `#A3AEB6` (8.2) | `#A3AEB6` (7.6) | `#47535C` (7.4) |
| `--color-border` (controls) | `#5B6770` (5.8) | `#6B7882` (4.1) | `#6B7882` (3.8) | `#6B7882` (4.3) |
| `--color-border-subtle` (dividers, exempt) | `#C5CCD1` | `#232B30` | `#2C353B` | `#C5CCD1` |
| `--color-accent` | `#3E5600` (8.3) | `#A9C226` (9.2) | `#C2DD2E` (11.2) | `#4F6A00` (5.8) |
| `--color-on-accent` (on accent) | `#FFFFFF` (8.3) | `#0A0D05` (9.7) | `#10150A` (12.1) | `#FFFFFF` (6.2) |
| `--color-focus` | `#0B0F12` (19.2) | `#A9C226` (9.2) | `#C2DD2E` (11.2) | `#2B3A00` (11.6) |
| `--color-marker-glyph` | not used | not used | `#0F1316` | `#FFFFFF` |
| `--color-marker-outline` | not used | not used | `#E6EAED` | `#14191D` |
| `--color-shadow` | not used | not used | `rgb(0 0 0 / 0.55)` | `rgb(0 0 0 / 0.25)` |

Contrast targets: `--color-text` and `--color-text-muted` at least 4.5:1 against `bg`, `surface`, `surface-raised` and `surface-pressed` in every theme. In Driver Day and Driver Night, `--color-text` and the button label colour reach at least 7:1 on every surface they sit on (Req 44.5). Non-text tokens (`border`, `accent`, `focus`, every status colour) reach at least 3:1 against `bg`, `surface` and `surface-raised` (Req 44.4). The actual ratios are computed by `CONTRAST_PAIRS` and checked by Property 56, and the figures above are rounded results of that computation.

Night Mode luminance (Req 45.6): the largest Night fills are `#07090A`, `#101417` and `#171C20`, and the brightest colour is `#D9DEE1` text. Day Mode fills are `#FFFFFF` and `#F4F5F6`. No Night token is `#FFFFFF`, and `--color-text` (`#D9DEE1`, relative luminance 0.72) is only used for glyphs and rules, never for a fill larger than a status label.

**Status colours per theme** (Req 6.3, 44.2, 44.3). Each cell is the value and, in brackets, the lowest contrast against `bg`, `surface` and `surface-raised`. The icon and label rules are in the Dispatch Dashboard status table.

| Token | Driver Day | Driver Night | Dashboard Dark | Dashboard Light |
|---|---|---|---|---|
| `status-loaded` (green) | `#12683A` (6.3) | `#4CC585` (7.9) | `#3DBA72` (6.2) | `#1B7F47` (4.2) |
| `status-en-route` (blue) | `#1553A0` (6.9) | `#68AEF0` (7.3) | `#4D9DE8` (5.3) | `#1F63B5` (5.0) |
| `status-dumped` (yellow) | `#7A5F00` (5.6) | `#E8CB4A` (10.7) | `#E8C93A` (9.4) | `#8A6D00` (4.1) |
| `status-returning` (grey) | `#4D5963` (6.6) | `#A9B3BA` (8.0) | `#9AA5AD` (6.1) | `#5C6872` (4.8) |
| `status-arrived` (orange) | `#9E4A06` (5.6) | `#F29A4A` (7.8) | `#F08C32` (6.2) | `#B4560A` (4.1) |
| `status-pour-started` (purple) | `#5E37A3` (7.5) | `#B79AEE` (7.3) | `#A987E8` (5.3) | `#6F45B8` (5.5) |
| `status-pour-complete` (teal) | `#07695F` (6.0) | `#3CCABD` (8.5) | `#2CBFB1` (6.7) | `#0B7F76` (4.1) |
| `status-returned` (brown) | `#6E4527` (7.6) | `#C99467` (6.5) | `#B98156` (4.6) | `#7E5230` (5.6) |
| `severity-info` | `#1553A0` (6.9) | `#68AEF0` (7.3) | `#4D9DE8` (5.3) | `#1F63B5` (5.0) |
| `severity-warning` | `#7A5F00` (5.6) | `#E8CB4A` (10.7) | `#E8C93A` (9.4) | `#8A6D00` (4.1) |
| `severity-critical` | `#B01A0C` (6.4) | `#FF7A6E` (6.8) | `#FF6B5E` (5.5) | `#C21F10` (5.1) |
| `no-contact` | `#0B0F12` (17.6) | `#D9DEE1` (12.7) | `#E6EAED` (12.7) | `#14191D` (14.9) |

`--color-delivery-pending`, `-delivered` and `-undelivered` are aliases of `severity-info`, `status-loaded` and `severity-critical`. `no-contact` is drawn as a dashed outline with the signal-off icon, so it is a pattern and not a colour. The status colours are never used for text on a status fill. A `StatusBadge` draws its icon and a 4 px edge in the status colour and sets its label in `--color-text`, so label contrast is the `--color-text` contrast.

**Basemap tokens** (dashboard themes only, consumed by the map style generator):

| Token | Dashboard Dark | Dashboard Light |
|---|---|---|
| `map-land` | `#14191D` | `#E6EAED` |
| `map-water` | `#0E2A3A` | `#B7CEDB` |
| `map-park` | `#17221C` | `#D7E3D2` |
| `map-building` | `#1F262B` | `#D3D9DD` |
| `map-road-minor` / `map-road-major` | `#2C353B` / `#4A5760` | `#FFFFFF` / `#FFFFFF` |
| `map-road-casing` | `#0F1316` | `#9AA6AE` |
| `map-boundary` | `#6B7882` (3.9 on land) | `#5B6770` (4.8 on land) |
| `map-label` (halo `bg`) | `#C5CCD1` (10.9 on land) | `#14191D` (14.6 on land) |
| `map-water-label` | `#7FA6BF` (5.7 on water) | `#244A60` (at least 5.0 on water) |

**Type scale** (Req 43.3). Sizes are CSS px. Line heights are px.

| Token | Size / line | Used for |
|---|---|---|
| `--text-xs` | 12 / 16 | Table column captions in caps, map labels, timestamps |
| `--text-sm` | 13 / 18 | Table cells, panel text |
| `--text-md` | 14 / 20 | Dashboard body text, form fields |
| `--text-lg` | 16 / 22 | Panel titles, dialog text, Driver App secondary text |
| `--text-xl` | 20 / 26 | Driver status button labels (700 weight), Driver App ticket text |
| `--text-2xl` | 24 / 30 | Driver App primary labels: call sign, current status, route, ticket view |
| `--text-3xl` | 32 / 38 | Driver App clock, dashboard clock |
| `--text-4xl` | 44 / 50 | Keypad entry value (tonnage, volume) |

Weights: 400, 500, 600, 700. Letter spacing is 0 except column captions in caps, which use 0.04em.

**Spacing scale.** `--space-0` 0, `-1` 2, `-2` 4, `-3` 8, `-4` 12, `-5` 16, `-6` 24, `-7` 32, `-8` 48, `-9` 64 px. The Driver App touch values are named: `--size-status-button` 64 (`space-9`), `--size-target` 48 (`space-8`), `--size-keypad-key` 56, `--gap-target` 12 (`space-4`). Dashboard rows use `--size-row-compact` 28 and `--size-row-max` 32.

**Radius** (Req 42.6). `--radius-0` 0 (panels, tables), `--radius-1` 2 px (inputs, small buttons, badges), `--radius-2` 4 px (status buttons, keypad keys), `--radius-3` 6 px (dialogs, menus). `--radius-lamp` is `50%` and only `StatusLamp.module.css` may use it.

**Border.** `--border-1` 1 px (panel rules, table lines), `--border-2` 2 px (control outlines, pressed state), `--border-3` 3 px (focus ring, selected-row edge).

**Elevation** (Req 42.7). `--elevation-none`, `--elevation-overlay-1` (`0 2px 4px`, menus and tooltips), `--elevation-overlay-2` (`0 4px 8px`, dialogs). The largest blur is 8 px. Only overlay components may set `box-shadow`. Panels and sticky headers separate with a 1 px rule.

**Motion** (Req 45.13). `--motion-fast` 80 ms (colour changes, pressed state), `--motion-base` 120 ms (menu and dialog open), `--motion-slow` 200 ms (the longest allowed). Easing is `cubic-bezier(0.2, 0, 0, 1)`. Allowed animated properties are `opacity`, `background-color`, `border-color` and small `transform` offsets. No `animation-iteration-count` above 1 is allowed, so loading placeholders are static. Pressed state and theme switch use 0 ms.

**Layout tokens** (dashboard grid, so the console needs no raw pixel values in CSS):

| Token | Wide profile (1600 px and wider) | Compact profile (below 1600 px) |
|---|---|---|
| `--layout-col-a` (map, inventory) | `720px` | `500px` |
| `--layout-col-b` (fleet, tickets) | `1fr` | `1fr` |
| `--layout-col-c` (alerts, logs) | `440px` | `304px` |
| `--layout-header` / `--layout-footer` | `40px` / `24px` | `40px` / `24px` |
| `--layout-gap` | `8px` | `8px` |
| row ratios A / B / C (top : bottom) | 62:38 / 54:46 / 56:44 | `400px:1fr` / `300px:1fr` / `400px:1fr` |

**File locations.**

| File | Content |
|---|---|
| `src/design/tokens.ts` | Source of all values, contrast helpers, `CONTRAST_PAIRS` |
| `src/design/status.ts` | `LOAD_STATUS_VISUALS`, `SEVERITY_VISUALS`, `DELIVERY_VISUALS` (colour token, icon id, label key) |
| `src/design/tokens.css` | Generated CSS custom properties |
| `src/design/global.css` | Reset, `[data-theme]` background, focus ring, reduced-motion rule, `.num` tabular class |
| `src/design/fonts.ts` | `next/font/local` declarations |
| `scripts/build-tokens.ts`, `scripts/build-map-style.ts` | Generators |
| `docs/ui-review-checklist.md` | UI Review Checklist |

### Component architecture

**Stack.** React with CSS Modules. Each component has a `.module.css` that reads only `var(--…)` values. Behaviour comes from Radix UI headless primitives (`@radix-ui/react-dialog`, `-dropdown-menu`, `-tabs`, `-select`, `-tooltip`, `-toggle`, `-toggle-group`, `-switch`, `-scroll-area`, `-visually-hidden`) and TanStack Table plus TanStack Virtual for the data table behaviour. Radix ships no styles, so every visual value is GhostLink's own (Req 41.4, 41.6). No stock kit is installed. `tests/design/deps.test.ts` fails when `package.json` lists `@mui/*`, `bootstrap`, `react-bootstrap`, `@chakra-ui/*`, `antd` or `@shadcn/*`, and a lint rule bans imports from a `components/ui/*` shadcn path (Req 41.5). No utility-class framework is used, because it hides values from Stylelint.

**Custom components** (all in `src/ui/`, all with a Style Guide entry):

| Component | App | Built on | Notes |
|---|---|---|---|
| `StatusButton` | Driver | `<button>` | 64 px minimum, status icon, 20 px bold label, states `idle`, `pressed`, `disabled`, `confirmed` |
| `StatusBadge` | Both | `<span>` | Icon shape, label and 4 px edge in the status colour. Sizes `sm` and `lg` |
| `StatusLamp` | Both | `<span>` | Round 10 px lamp for connection and transport state, paired with text |
| `SeverityBadge` | Dashboard | `<span>` | `info` circle, `warning` triangle, `critical` octagon, label `INFO`, `WARNING`, `CRITICAL` |
| `IndicatorStrip` | Driver | `<div>` | Transport Indicator, GPS state, Beaconing State with the 48 px pause/resume button |
| `Keypad` | Driver | `<button>` grid | 56 px keys, 12 px gaps, decimal point, backspace, tenths-only input |
| `TicketCard` | Driver | `<section>` | Active Ticket summary with the Directions button |
| `Button` | Both | `<button>` | Variants `primary` (accent), `secondary` (outline), `danger` (critical outline). Radius 1 |
| `Field`, `TextInput`, `NumberInput` | Dashboard | `<input>` | Label above, unit suffix, error text under the field |
| `Select`, `Menu`, `Tabs`, `Tooltip`, `Dialog`, `Toggle` | Both | Radix | Styled wrappers in `src/ui/primitives/` |
| `DataTable` | Dashboard | TanStack Table, Virtual | Sortable columns, sticky header, row height 28 px, `kind: "number"` columns right-aligned |
| `Panel`, `PanelHeader`, `PanelState` | Dashboard | `<section>` | 1 px frame, title, last-update time, designed empty, loading, error and offline states |
| `AlertArea`, `AlertRow` | Dashboard | `<section>`, live regions | Persistent, ordered by severity, acknowledge control |
| `ConnectionIndicator` | Dashboard | `StatusLamp` | `ONLINE`, `OFFLINE` with time of last update |
| `ShortcutHelp` | Dashboard | Radix Dialog | Opened by `?` |
| `ThemeToggle` | Both | Radix Toggle | Driver: DAY/NIGHT. Dashboard: DARK/LIGHT |
| `TruckMarker`, `SiteMarker` | Dashboard | SVG in a MapLibre marker element | Shapes and states in Offline map |
| `Icon` and `src/ui/icons/custom/*` | Both | SVG | One stroke weight |
| `Num` | Both | `<span class="num">` | Tabular figures, unit suffix, used for every number |
| `CallSign`, `Code` | Both | `<span>` | Monospace uppercase |

**Prohibited patterns and enforcement** (Req 42, 50.6, 50.7). Every rule below is part of `npm run lint` or a Playwright test and fails the build. The checklist repeats each item for the reviewer.

| Pattern (Req) | Static rule | Runtime check |
|---|---|---|
| Purple, indigo or violet gradient, gradient text (42.1) | Stylelint bans any value containing `gradient(` and `background-clip: text`. ESLint rule `no-raw-visuals` bans gradient strings in TSX | The purple status hue exists only as a flat token. Visual regression |
| Backdrop blur, frosted glass (42.2) | Stylelint bans `backdrop-filter`, `-webkit-backdrop-filter` and `filter: blur()` | Playwright scan of computed styles for `backdrop-filter` other than `none` on every element in every screen |
| Blobs, orbs, mesh gradients (42.3) | Gradient ban, `border-radius` token rule, and a test that `public/` holds only fonts, tiles, glyphs and the map style | Visual regression, checklist |
| Emoji (42.4) | ESLint `no-emoji` over strings, JSX text, JSON labels and CSS `content`, using `\p{Extended_Pictographic}` and `\uFE0F` | Playwright scan of all rendered text nodes with the same expression |
| Hero, landing page, greeting (42.5) | ESLint `no-placeholder-copy` bans `welcome`, `hello`, `hi,`, `get started` in user-facing strings. The route allowlist is `/` (a two-link launcher), `/driver`, `/dashboard`, `/styleguide`, `/api/*` | Checklist |
| Radius outside 0/2/4/6 px (42.6) | Stylelint `border-radius` value must be `var(--radius-0..3)`, and `var(--radius-lamp)` only in `StatusLamp.module.css` | Property 58, Property 59 |
| Shadow blur above 8 px, elevation on non-overlays (42.7) | Stylelint `box-shadow` must be `var(--elevation-*)` and only in overlay component modules | Property 58 |
| Lorem ipsum, placeholder or stock copy (42.8) | `no-placeholder-copy` bans `lorem`, `ipsum`, `placeholder` text, `John Doe`, `example.com`, `sample` and the `placeholder` attribute | Checklist |
| Sparkle or generic AI icon (42.9) | `icon-registry-only` bans icon imports outside `src/ui/icons`. A unit test rejects registry names matching `spark\|magic\|wand\|bot\|brain\|stars\|\bai\b` | Checklist |
| Centered single-column main screen (42.10) | None | Playwright layout test at 1920x1080 and 1366x768: five `[data-panel]` regions visible, at least three distinct column offsets, and `scrollHeight <= innerHeight` |
| System default font family (42.11) | Stylelint `font-family` must be `var(--font-sans)` or `var(--font-mono)`. ESLint bans inline `fontFamily` | Playwright with CDP `CSS.getPlatformFontsForNode` on every text node: every platform font is `IBM Plex Sans` or `IBM Plex Mono` |
| Raw colour, size, radius or shadow (41.3, 50.6) | Stylelint `color-no-hex` and `declaration-property-value-allowed-list` for `color`, `background*`, `border*`, `outline*`, `fill`, `stroke`, `font-size`, `margin*`, `padding*`, `gap`, `border-radius`, `box-shadow`, `transition*`. ESLint `no-raw-visuals` covers inline `style` and string literals | Property 59 tests the same predicate |

Layout CSS (`grid-template-*`, `width`, `height`) takes values from layout and size tokens, `fr`, `%`, `auto`, `0` and `100%`. Raw `px` is rejected outside `src/design/`.

### Typography

- **Families.** IBM Plex Sans (text) and IBM Plex Mono (codes), both under the SIL Open Font License. The licence texts sit next to the files in `assets/fonts/`.
- **Self-hosting.** `src/design/fonts.ts` loads `.woff2` files from `assets/fonts/` with `next/font/local`. Next.js copies them to `/_next/static/media/` and serves them from the GhostLink server, so no request leaves the LAN (Req 43.1). Files: Sans 400, 500, 600, 700 and Mono 400, 500, 700, each subset to Latin plus `U+00B3`, `U+00B7`, `U+2013`, `U+2014`, `U+2190-2193` and `U+2212` (`m³`, middle dot, dashes, arrows, minus sign).

```typescript
// src/design/fonts.ts
import localFont from "next/font/local";
export const plexSans = localFont({
  src: [400, 500, 600, 700].map((w) => ({ path: `../../assets/fonts/IBMPlexSans-${w}.woff2`, weight: String(w), style: "normal" })),
  variable: "--ff-plex-sans", display: "block", preload: true,
});
export const plexMono = localFont({
  src: [400, 500, 700].map((w) => ({ path: `../../assets/fonts/IBMPlexMono-${w}.woff2`, weight: String(w), style: "normal" })),
  variable: "--ff-plex-mono", display: "block", preload: true,
});
```

  `display: "block"` keeps text invisible for a short period instead of drawing a system font. The generic keyword at the end of `--font-sans` is the CSS terminator and is never drawn, which the CDP font check verifies (Req 42.11).
- **Numbers (Req 43.4).** Every number goes through `Num` or the `formatQuantity` helper, which sets `font-variant-numeric: tabular-nums slashed-zero`. Ticket IDs, coordinates, times and countdowns use Plex Mono. A Playwright check walks every text node that contains a digit and asserts a monospace family or a tabular-nums setting.
- **Codes (Req 43.5).** `CallSign` and `Code` render in Plex Mono with the string already upper-cased by `formatCode()`, not only by `text-transform`, so copied text is uppercase too. They cover Call Signs, route sources and destinations (`TAPANA_QTZ`) and load status labels in buttons, badges and table cells.
- **Table alignment (Req 43.6).** `DataTable` column definitions carry `kind: "number" | "text" | "code" | "time"`. A column with `kind: "number"` gets `text-align: right` from the component, and its header is right-aligned too. Alignment cannot be set per column by hand.
- **Driver sizes (Req 45.14).** Primary labels use `--text-2xl` (24 px) or larger. Status button labels use `--text-xl` (20 px) at weight 700. A `tests/design` check reads `scale.type` and asserts `2xl >= 24` and `xl >= 20`.

### Driver App layouts

**Screens.** `CallSignSelect`, `Main` (one-touch), `HaulEntry`, `PourEntry`, `NoTicketNotice`, `Directions`, `CancelNotice`, `TicketView`, `MenuSheet`, `AudioFault`. Each is registered in `src/design/screens.ts` for the checklist, axe and visual regression gates.

**Main screen, portrait, 360x640 CSS px, ready-mix truck** (7 buttons). Padding 12 px on all sides. Rows are separated by 12 px.

```
+--------------------------------------------+
| RM-07                [ NIGHT ]  [ MENU ]   |  Header 48 px. Call sign 2xl mono. Two 48x48 buttons.
+--------------------------------------------+
| [>] EN ROUTE                      14:32:07 |  Status block 64 px. Status icon + label (2xl),
|     TAPANA_QTZ > CONCRETE_PLANT_1          |  route in mono lg, time of last status.
+--------------------------------------------+
| TX [VHF]   GPS [FIX 4 s]   BEACON [ACTIVE] |  Indicator strip 48 px. TX = Transport Indicator,
|                                    [PAUSE] |  Pause/Resume is a 48 px target.
+--------------------------------------------+
| TICKET 10482 r2   KAMAL CONSTRUCTION       |  Ticket card 64 px, xl text.
| 6.0 m³ ARIMA            [ DIRECTIONS ]     |  Directions button 48 px high.
+--------------------------------------------+
| [> LOADED        ] [> EN ROUTE      ]      |  Button grid. 2 columns of 162 px.
| [> ARRIVED ON    ] [> POUR STARTED  ]      |  Rows 64 px, gaps 12 px.
|   SITE                                     |
| [> POUR COMPLETE ] [> RETURNING     ]      |
| [> RETURNED TO PLANT                ]      |  Last button spans two columns.
+--------------------------------------------+
```

Height budget: 12 + 48 + 12 + 64 + 12 + 48 + 12 + 64 + 12 + (4 x 64 + 3 x 12 = 292) + 12 = 588 px, so 52 px remain at the 640 px minimum height (Req 45.8). For a dump truck (4 buttons) the grid is 2x2 and its two rows share the remaining height, about 166 px each. Buttons grow in height and never shrink below 64 px.

**Main screen, landscape, 640x360.** Two columns: summary 252 px, button grid 352 px (two 170 px columns), 12 px gap. The summary column budget is 48 (header) + 12 + 64 (status) + 12 + 32 (TX, GPS) + 12 + 48 (beacon) + 12 + 64 (ticket) = 304 px of 336 px. The grid needs 4 x 64 + 3 x 12 = 292 px of 336 px.

```
+----------------------------------+--------------------------------+
| RM-07          [NIGHT] [MENU]    | [> LOADED       ] [> EN ROUTE   ]|
|                                  | [> ARRIVED ON   ] [> POUR       ]|
| [>] EN ROUTE            14:32:07 | [  SITE         ] [  STARTED    ]|
|     TAPANA_QTZ > CONCRETE_PL_1   | [> POUR COMPLETE] [> RETURNING  ]|
| TX [VHF]      GPS [FIX 4 s]      | [> RETURNED TO PLANT            ]|
| BEACON [ACTIVE]         [PAUSE]  |                                  |
| TICKET 10482 r2  6.0 m³          |                                  |
| KAMAL CONSTRUCTION [DIRECTIONS]  |                                  |
+----------------------------------+--------------------------------+
```

`HaulEntry` and `PourEntry` reuse the two-column split in landscape: values and keypad on the right (56 px keys, 12 px gaps), context on the left. In portrait they stack. The confirm and cancel buttons are 64 px and 48 px high respectively and sit at the bottom edge.

**Button states.**

| State | Look | Trigger |
|---|---|---|
| Idle | `surface-raised` face, 2 px `border`, status icon in the status colour, label in `text` | Default |
| Pressed | `surface-pressed` face, 3 px `accent` border, 0 ms transition | `pointerdown`. Rendered in the same frame as the event, which keeps it under 100 ms (Req 45.10) |
| Disabled | `surface` face, `text-muted` label, dashed `border`, no icon colour | A Status Transmission is in progress (Req 5.7) |
| Confirmed | The status block turns into the confirmation line below for 5 s | The frame is handed to the Transport Selector (Req 45.11) |

A button activates on `pointerup` inside the same button, so a finger that slides off cancels the tap. `touch-action: manipulation` removes the double-tap delay. There is no hover style in the Driver App (Req 45.7).

**Confirmation state (Req 45.11, 45.12).**

```
| [v] SENT: LOADED / VHF            14:32:07 |   status block 64 px, accent edge, aria-live="polite"
|     SENDING OVER VHF, WAITING FOR CHANNEL  |
```

The text names the status label and the Transport Indicator value (`INTERNET` or `VHF`). `FeedbackService` calls `navigator.vibrate(50)` once at that moment when the API exists and `ghostlink_vibration` is not `off`. The Vibration setting is a switch in `MenuSheet` (default on). After 5 s the block returns to the current status view with the time of the last send.

**Menu sheet** (Radix Dialog, bottom sheet in portrait, side sheet in landscape, 48 px rows): Directions, Theme (`AUTO`, `DAY`, `NIGHT`), Vibration (on/off), Change Driver.

**Day and Night mode** (Req 45.3-45.6). `ThemeController` keeps a mode `auto | day | night` in `localStorage` key `ghostlink_theme_mode` (default `auto`) and sets `data-theme="driver-day"` or `"driver-night"` on `<html>`.

```typescript
export function resolveTheme(i: {
  mode: "auto" | "day" | "night";
  lux?: number;                       // latest AmbientLightSensor reading, undefined when the sensor is missing
  previous: "day" | "night";
  nowLocal: string;                   // "HH:mm" in America/Port_of_Spain
  cfg: { sunriseLocal: string; sunsetLocal: string; toNightBelow: number; toDayAbove: number };
}): "day" | "night" {
  if (i.mode !== "auto") return i.mode;
  if (i.lux !== undefined) return i.lux < i.cfg.toNightBelow ? "night" : i.lux > i.cfg.toDayAbove ? "day" : i.previous;   // hysteresis
  return i.nowLocal >= i.cfg.sunriseLocal && i.nowLocal < i.cfg.sunsetLocal ? "day" : "night";                           // time fallback
}
```

- **Ambient light sensor.** Used where `AmbientLightSensor` exists and permission is granted. Readings are sampled at 1 Hz, and a change applies after the reading stays across a threshold for `holdSec` (default 5 s). Defaults are night below 10 lux and day above 50 lux. Most phones do not expose the sensor to web pages, so the time fallback is the common path.
- **Time fallback.** Local time in America/Port_of_Spain against `ui.sunriseLocal` and `ui.sunsetLocal` from the System Configuration (defaults 06:00 and 18:30), re-evaluated every 60 s and when the page becomes visible.
- **Manual toggle.** The header button shows the theme it will switch to. A tap sets mode `day` or `night` to the opposite of the current theme, applies it in the same frame with no transition, and writes `ghostlink_theme_mode`. `MenuSheet` offers `AUTO` to return to automatic mode.
- **First paint.** An inline script in `<head>` reads `ghostlink_theme_mode` and the clock and sets `data-theme` before the first paint, so there is no flash of the wrong theme. `<meta name="theme-color">` follows the theme.

### Dispatch Dashboard layout

**Main console at 1920x1080** (wide profile). No page scroll. Each panel scrolls inside its own frame. Widths: 720 + 8 + 744 + 8 + 440 = 1920 px. Heights: header 40, footer 24, body 1016.

```
+------------------------------------------------------------------------------------------------------------------+
| GHOSTLINK DISPATCH   14:32:07 AST (UTC-4)        [ONLINE]  RADIO  TX STATION: THIS BROWSER      [DARK|LIGHT] [?] |  40
+--------------------------------------+---------------------------------------+-----------------------------------+
| MAP                      UPDATED 14:32| FLEET                    UPDATED 14:32| ALERTS  CRIT 2  WARN 3  INFO 0    |
|                                      | CALL SIGN  STATUS        LAST   t/m³  | [!] CRITICAL  UNDELIVERED  10482  |
|   [ ] DT-03        (^) TAPANA QTZ    | DT-03      > EN ROUTE    14:31  18.5 t| [!] CRITICAL  NO CONTACT   DT-11  |
|        [<>] RM-07                    | DT-11      ! NO CONTACT  14:12  21.0 t| [^] WARNING   LOW STOCK    QTZ    |
|                  (O) BLOCK PLANT     | RM-07      > EN ROUTE    14:32   6.0 m³| [^] WARNING   HYDRATION    RM-02  |
|   (v) ARIMA SITE                     | RM-02      ~ POUR START  14:29   4.5 m³| [^] WARNING   VOLUME REVIEW 10477 |
|                                      | ...                                   |        (each row: age, [ACK])     |
|                                  620 | 540                                   |                               560 |
+--------------------------------------+---------------------------------------+-----------------------------------+
| INVENTORY                  VOLUMES   | TICKETS                               | LOGS: FRAMES|BILLING|TONNAGE|    |
| BLOCK PLANT  QTZ 412.5 t  LMS 98.0 t | ID     CUSTOMER   m³   STATE   DELIV  | RETURNED|HYDRATION                |
| PLANT 1      QTZ 205.0 t  LMS 77.5 t | 10482  KAMAL      6.0  SENT    UNDEL  | 14:32:07 DT-03 RADIO A1 EN ROUTE  |
| PLANT 2 ...  ordered/poured/returned | 10481  ARIMA CO   4.5  POURING DELIV  | 14:31:55 RM-07 INTERNET D0 ...    |
| 388                                  | 468                                   | 448                               |
+--------------------------------------+---------------------------------------+-----------------------------------+
| FRAMES OK 1,204  DISCARDED 7  RADIO 311  INTERNET 893  BEACONS 2,310  ACKS 41                        LAST SYNC 14:32:07 |  24
+------------------------------------------------------------------------------------------------------------------+
```

**Main console at 1366x768** (compact profile). Columns 500 + 8 + 546 + 8 + 304 = 1366 px. Body 704 px. The Alert Area keeps the top of the right column, and the Logs tabs stay below it with a shorter height.

```
+----------------------------------------------------------------------------------------------+
| GHOSTLINK DISPATCH  14:32:07 AST  [ONLINE]  RADIO  TX: THIS BROWSER        [DARK|LIGHT]  [?] |  40
+--------------------------+-----------------------------------+-------------------------------+
| MAP                      | FLEET                             | ALERTS  CRIT 2 WARN 3 INFO 0 |
|                          | CALL SIGN  STATUS       LAST  qty | [!] UNDELIVERED   10482       |
|                      400 |                               300 | [!] NO CONTACT    DT-11       |
|                          |                                   |                           400 |
+--------------------------+-----------------------------------+-------------------------------+
| INVENTORY | VOLUMES      | TICKETS                           | LOGS (tabs)                   |
|                      292 |                               396 |                           296 |
+--------------------------+-----------------------------------+-------------------------------+
| FRAMES OK 1,204  DISCARDED 7  RADIO 311  INTERNET 893                       LAST SYNC 14:32:07 |  24
+----------------------------------------------------------------------------------------------+
```

The Inventory/Volumes panel is two side-by-side sub-panels in the wide profile and tabs in the compact profile. Below 800 px viewport width the panels stack in one column with page scrolling, for reflow at 400% zoom (WCAG 1.4.10). That layout is not the main screen at working sizes.

**Panel anatomy.** `Panel` = 32 px header (title in caps `--text-xs` weight 600, last-update time on the right, panel actions) + body. Frame is a 1 px `border-subtle` rule. Radius 0. No shadow. The panel title is the accessible name of the region. Each panel carries `data-panel="map|fleet|alerts|tickets|inventory|volumes|logs"`.

**Table conventions (Req 46.4, 43.6, 48.4, 48.5).**

- Header row 32 px, sticky, `--text-xs` caps. Body rows 28 px (`--size-row-compact`), never above 32 px.
- Sortable columns toggle ascending, descending and default order on click or `Enter`, with `aria-sort` and a chevron icon. Each table has a default sort: fleet by status urgency then call sign, tickets by batch time descending, frames by time descending.
- Number columns are right-aligned, tabular, and every value carries its unit as a muted suffix (`18.5 t`, `6.0 m³`). A non-breaking space separates number and unit.
- Time cells show 24-hour local `HH:mm:ss`. Date cells use `YYYY-MM-DD`.
- Code columns (call sign, route codes, status) are monospace uppercase and left-aligned.
- Row selection is a 3 px `accent` left edge plus `surface-hover`. Rows have 1 px `border-subtle` separators and no zebra stripes.
- The table is a keyboard grid: arrow keys move the active row, `Enter` opens the detail, `Home` and `End` jump. Large tables (frames, positions) are virtualised.

**Alert Area** (Req 46.5-46.7, 49.6). Always on the main screen, in the top of the right column.

- Ordered by severity (`critical`, `warning`, `info`) and then by age, oldest first. The header shows one count per severity.
- Each row: `SeverityBadge`, age (`4 min`), alert type in caps, subject (call sign, Ticket ID or plant), one line of detail, and an `ACK` button. Volume Review and Tonnage Review rows also have an `OPEN` button that opens the correction dialog.
- A row stays until it is resolved by the system (for example a Volume Correction applied, an ACK arriving for an `UNDELIVERED` ticket, a truck's frame arriving after `NO CONTACT`) or acknowledged by the dispatcher. Alerts are never shown only as toasts. The design has no toast component.
- Acknowledged alerts move to a collapsed "ACKNOWLEDGED" section at the bottom, with their time.
- Severity comes from a pure function `severityOf(alertType)`:

| Alert type | Severity |
|---|---|
| `UNDELIVERED` ticket, `NO_CONTACT`, `HYDRATION_EXPIRY` | `critical` |
| `HYDRATION_WARNING`, `LOW_STOCK`, `TONNAGE_REVIEW`, `VOLUME_REVIEW`, `NO_TX_STATION` | `warning` |
| (reserved, no current type) | `info` |

- Live regions: `AlertArea` holds two visually hidden regions, `role="alert"` (assertive) for `critical` and `role="status"` (polite) for `warning` and `info`. A new alert writes one sentence there, for example "Critical: Ticket 10482 is undelivered after 5 attempts."

**Keyboard shortcuts** (Req 46.8, 49.2). Single keys are ignored while an input, select, textarea or dialog has focus. Each focus shortcut moves focus to the panel's grid and shows the focus ring.

| Key | Action |
|---|---|
| `1` | Focus the Alert Area |
| `2` | Focus the fleet table |
| `3` | Focus the ticket list |
| `4` | Focus the map (then arrow keys pan, `+` and `-` zoom) |
| `N` | New ticket |
| `A` | Acknowledge the selected alert |
| `D` | Toggle dark and light theme |
| `/` | Focus the fleet filter |
| `?` | Open the shortcut help overlay |
| `Esc` | Close the dialog or overlay |
| Arrows, `Enter`, `Home`, `End` | Move through and open rows in the focused grid |

`ShortcutHelp` is a Radix Dialog that lists this table. The focus shortcuts, `N`, `A`, `D` and `?` cover Req 46.8.

**Panel states** (Req 46.9-46.11). `PanelState` renders one of four states, each a text message that names the panel and the condition, and a next action where one exists. The loading state is a static placeholder with the layout of the real content (header bars and row bars using `surface-hover`), never a spinner alone.

| Panel | Empty | Error | Offline |
|---|---|---|---|
| Map | `MAP: no truck has reported a position. Positions appear after the first beacon.` | `MAP: the map style or tiles failed to load. Reload the page; check /tiles/trinidad.pmtiles on the server.` | `MAP: no connection to the server. Showing positions from 14:32:07.` |
| Fleet | `FLEET: no call signs are provisioned. Add call signs to the System Configuration.` | `FLEET: the fleet list could not be read. Retry in 5 s.` | `FLEET: no connection to the server. Showing data from 14:32:07.` |
| Alert Area | `ALERTS: no active alerts.` | `ALERTS: the alert list could not be read. Check the server. Alerts are not being shown.` | `ALERTS: no connection to the server. New alerts will not appear until the connection returns.` |
| Tickets | `TICKETS: no open tickets. Press N to create one.` | `TICKETS: the ticket list could not be read. Retry in 5 s.` | `TICKETS: no connection to the server. Showing data from 14:32:07.` |
| Inventory | `INVENTORY: no haul has been recorded today.` | `INVENTORY: levels could not be read. Retry in 5 s.` | `INVENTORY: no connection to the server. Showing levels from 14:32:07.` |
| Volumes | `VOLUMES: no pour has been completed today.` | `VOLUMES: the daily summary could not be read. Retry in 5 s.` | `VOLUMES: no connection to the server. Showing data from 14:32:07.` |
| Logs (each tab) | `FRAMES: no frame has been received in this session.` (same pattern per tab) | `FRAMES: the log could not be read. Retry in 5 s.` | `FRAMES: no connection to the server. Showing data from 14:32:07.` |

When the Sync Server connection is lost (Req 46.11), the header shows `ConnectionIndicator` in the `OFFLINE` state, and every `PanelHeader` replaces its "UPDATED" time with the time of the last update it received. Panels keep their last data and show the offline line above it.

**Themes (Req 46.3).** `data-theme="dash-dark"` is the default. The `ThemeToggle` and `D` key switch to `dash-light`. The choice is stored in `ghostlink_dash_theme` in `localStorage` (per browser), applied by the same inline head script, and also switches the map style.

### Offline map

- **Stack.** MapLibre GL JS with the `pmtiles` protocol plugin. The source is `pmtiles:///tiles/trinidad.pmtiles`, a same-origin URL. The custom Node server serves the file with `Accept-Ranges: bytes` and `206 Partial Content` for `Range` requests (see REST API). With the internet down and the LAN up, the map renders from the same file (Req 47.1, 47.2). No `https://` tile or style URL appears anywhere in the code. A Playwright test blocks every non-origin request and loads the map.
- **Tileset.** One PMTiles archive of Trinidad (and Tobago), built from an OpenStreetMap extract with Planetiler to the zoom range 0-15, layers: water, landuse and parks, buildings, roads (class, name), places, boundaries. Estimated size is 100-200 MB, an estimate to confirm when the file is built. `scripts/fetch-tiles.ts` documents the build and the checksum. The file is not committed to git and is excluded from the Next.js bundle. The map shows the attribution "© OpenStreetMap contributors" in a 12 px control, as the licence requires.
- **Glyphs and style.** Label glyphs are SDF `.pbf` ranges of IBM Plex Sans 500 and IBM Plex Mono 700 in `public/map/glyphs/`, generated at build time. `scripts/build-map-style.ts` writes `public/map/style-dark.json` and `style-light.json` from the `map-*` tokens, so the basemap uses the same palette as the panels. `MapPanel` calls `map.setStyle` when the theme changes.
- **Style rules.** Land and water use flat fills. Roads use `map-road-*` with a thin casing and no glow. Labels use `map-label` with a 1.5 px `bg` halo and a size from the type scale (12 px roads and places, 14 px towns). No hillshade, no gradient, no 3D buildings. Reduced motion sets `duration: 0` for `easeTo` and `fitBounds`.
- **Controls.** Zoom in, zoom out and "Fit fleet" are 32 px `Button`s inside the panel. Pan and zoom by keyboard on the focused map. The map has an `aria-label`, and the fleet table is its text equivalent.

**Truck markers** (Req 47.3). One `TruckMarker` per call sign, at the last position from a status frame or beacon. Shape is by Vehicle Class. The fill is the load status colour of the current theme (`--color-status-*`). The outline is 2 px `--color-marker-outline`. Inside is the custom `dump-truck` or `mixer-truck` glyph in `--color-marker-glyph`. A short tick shows the heading of the last beacon. The label is the Call Sign in Plex Mono 700 12 px with a halo, below the marker.

| Vehicle Class | Shape (28 px) |
|---|---|
| Ready-mix class | Hexagon |
| First dump class, in config order | Square |
| Second dump class | Diamond |
| Third dump class | Pentagon |
| Fourth dump class | Triangle |

`markerShapeFor(vehicleClass, classes)` is a pure function. `validateConfig()` rejects a config with more than four dump classes, because a fifth class would have no distinct shape.

**NO CONTACT marker** (Req 47.5). The fill becomes `--color-surface`, the outline becomes a dashed 2 px `--color-severity-critical`, the glyph is the `signal-off` icon, and a second label line reads `NO CONTACT 14:12` with the time of the last position.

**Site markers** (Req 47.4). Outline-only markers in `--color-accent` with a 2 px line, a text label with the site name, and no status colour.

| Site type | Marker shape | Glyph |
|---|---|---|
| Quarry (`TAPANA_QTZ`, `MARACAS_LMS`) | Triangle, point up | `quarry` |
| Plant (`BLOCK_PLANT`, `CONCRETE_PLANT_1`-`5`) | Circle | `silo` |
| Customer Pour Site of an open Delivery Ticket | Pin (teardrop) | `site-flag` |

A Customer Pour Site marker exists while a ticket for that site is in `CREATED`, `SENT`, `ACKNOWLEDGED` or `ARRIVED/POURING`, and carries the Ticket ID as its second label line.

### Iconography and copy

- **One set.** `lucide-react` icons, only through `src/ui/icons/registry.ts`, an explicit allowlist of the icons in use. `Icon` fixes the stroke at 1.75 on a 24-unit grid with `stroke-linecap="square"` and `stroke-linejoin="miter"` and takes its size from `--icon-*`. Colour is `currentColor`. Used general icons: `arrow-right`, `check`, `x`, `chevron-up`, `chevron-down`, `chevron-right`, `menu`, `sun`, `moon`, `navigation`, `map-pin`, `radio-tower`, `wifi`, `satellite`, `pause`, `play`, `clock`, `search`, `refresh-cw`, `plus`, `pencil`, `send`, `ticket`, `keyboard`, `crosshair` (Req 48.1).
- **Custom icons** (Req 48.2), drawn on the same 24-unit grid at the same stroke weight, square caps: `dump-truck`, `mixer-truck`, `quarry`, `hopper`, `silo`. Also custom: `site-flag`, `signal-off`, the three severity shapes (`severity-info` circle, `severity-warning` triangle, `severity-critical` octagon) and the eight load status icons listed in the status table.
- **Icon-only controls** carry an `aria-label` through the `Icon` and `IconButton` props, and `IconButton` requires `label` in its type (Req 49.4).
- **Copy rules** live in `src/copy/terms.ts` and `src/copy/format.ts` (Req 48.3-48.6):

| Rule | Implementation |
|---|---|
| Status labels use the System Configuration terms | `ui.statusLabels` in the config: Loaded, En Route, Dumped at Hopper, Returning, Arrived on Site, Pour Started, Pour Complete, Returned to Plant. `formatCode()` upper-cases them for display |
| Units with every quantity | `formatQuantity(tenths, "t" \| "m³")` returns `18.5 t` or `6.0 m³` with one decimal and a non-breaking space. A bare number is not rendered |
| 24-hour local time | `formatLocalTime(utcMs)` uses `Intl.DateTimeFormat("en-GB", { timeZone: "America/Port_of_Spain", hourCycle: "h23" })` and never shows AM or PM |
| Time zone in reports | Every report and export header reads `Time zone: America/Port_of_Spain (UTC-04:00)` |
| Money | `TTD 12.50`, from integer cents |
| One term per concept | `terms.ts` exports one string per Glossary concept (`ticket`, `call sign`, `pour`). A test fails when a banned synonym appears in `src/` strings (for example `docket`, `driver ID`, `job order`) |
| Message pattern | Object, condition, action: `Ticket 10482 is undelivered after 5 attempts. Resend the ticket or call the driver.` and `GPS has no fix. Move to open sky. Frames send with position 0.0, 0.0.` |

### Accessibility

- **Target.** WCAG 2.2 AA for both apps (Req 49.1). The Driver App also reaches AAA for primary text contrast (7:1, SC 1.4.6) and for target size (SC 2.5.5, 44 px) through its 64, 56 and 48 px targets.
- **Focus (Req 49.3).** Every focusable element shows `:focus-visible` with a 3 px `--color-focus` outline and a 2 px offset, which is at least 3:1 against each surface (Property 56). Sticky headers use `scroll-padding-top` so a focused row is not hidden (SC 2.4.11).
- **Keyboard (Req 49.2).** Every dashboard function is reachable with a logical tab order: header, panels in reading order (alerts, fleet, tickets, map, inventory, logs), dialogs with focus trap and restore from Radix. Skip links: "Skip to Alert Area", "Skip to fleet table". Tables are `role="grid"` with a roving `tabindex`.
- **Names and landmarks (Req 49.4).** Regions have an accessible name from the panel title. Icon-only controls have an `aria-label`. Status and severity are conveyed by text and shape as well as colour.
- **Live regions (Req 49.6).** Described under Alert Area. The Driver App confirmation line is `aria-live="polite"`.
- **Reduced motion (Req 49.5).** The `prefers-reduced-motion: reduce` block sets every motion duration to 0 ms, and map camera moves use `duration: 0`.
- **Zoom and orientation.** The viewport meta allows pinch zoom. The Driver App works in both orientations (SC 1.3.4). Under 800 px the dashboard stacks panels for 400% zoom reflow (SC 1.4.10).
- **Forced colours.** Borders and focus outlines use `CanvasText` and `Highlight` under `forced-colors: active`.
- **Authentication and redundant entry.** Call sign selection is a tap on a list with no memory test (SC 3.3.8). Prefilled haul and pour values avoid re-entry (SC 3.3.7).
- **Automated check (Req 49.7).** `@axe-core/playwright` runs on every screen in every theme, with tags `wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa`, and fails on any `serious` or `critical` violation.

### Quality gates

**UI Review Checklist** (Req 50.1, 50.2). `docs/ui-review-checklist.md` has one pass/fail item for each testable criterion of Requirements 42-49 (65 criteria: 11, 6, 5, 14, 11, 5, 6 and 7). Each item has the ID `UI-<requirement>.<criterion>` (for example `UI-45.2`), the check, and how it is verified (`lint`, `axe`, `visual`, `layout`, `manual`).

```markdown
| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint, text scan | [ ] |
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [ ] |
| UI-46.9 | Panel has designed empty, loading, error and offline states with text naming panel and condition | manual, styleguide | [ ] |
```

A screen is complete only when its record `docs/ui-review/<screen-id>.md` (a copy of the checklist with every item ticked and the date) exists. `scripts/check-ui-review.ts` reads the screen registry `src/design/screens.ts`, fails when a registered screen has no record or a record with an unticked item, and `tests/design/checklist.test.ts` fails when the checklist lacks an item for any criterion of Requirements 42-49 found in `requirements.md`. Both run in `npm run verify`. Every UI task in `tasks.md` ends with the sub-step "pass the UI Review Checklist for this screen".

**Gates in CI** (`npm run verify` = tokens check, lint, unit and property tests, build, Playwright):

| Gate | Fails the build when |
|---|---|
| ESLint and Stylelint (Req 50.6, 50.7) | A hard-coded colour, font size, radius, shadow, gradient, blur, emoji, placeholder text or unregistered icon appears outside `src/design/` |
| axe-core via Playwright (Req 50.8, 50.9) | Any serious or critical violation on any screen in any theme |
| Visual regression (Req 50.3-50.5) | A screenshot differs from its approved baseline by more than `maxDiffPixelRatio: 0.002` |
| Layout tests | A main screen scrolls at 1920x1080 or the Driver App needs scrolling at 360x640 or 640x360 |
| Network test | A page requests a host other than the GhostLink server |
| Checklist script | A registered screen lacks a fully ticked record |

**Visual regression matrix.** Driver App: every screen x {Day, Night} x {portrait 360x640, landscape 640x360}. Dashboard: every screen x {dark, light} at 1920x1080, and the main console also at 1366x768. Baselines are in `tests/e2e/__screenshots__/`.

**Style Guide** (Req 50.10, 50.11). `src/app/styleguide/page.tsx` renders every token (colour swatches with contrast ratios from `contrastRatio`, type scale, spacing, radius, elevation, motion) and every custom component in each theme and each state (idle, pressed, focus, disabled, loading, empty, error, offline), with each theme in its own `data-theme` wrapper so one screenshot covers all themes. The page calls `notFound()` when `process.env.NODE_ENV === "production"`, and `server.ts` also answers `/styleguide` with 404 before Next.js sees the request in production. A Playwright test starts the production build and asserts 404.

### What the tests cover

Properties 56-64 cover the logic that can be stated for all inputs: token contrast, status visual uniqueness, token value bounds, the token-only lint predicate, the generated CSS, the Driver layout budget, alert ordering, formatting and theme resolution. The remaining UI criteria describe appearance, wording and interaction feel (for example Req 42.1-42.5, 42.8-42.10, 45.7, 45.10-45.13, 46.1-46.3, 46.9-46.11, 47.1-47.5, 49.2-49.7). They are covered by the UI Review Checklist, the lint rules, axe-core runs, layout checks and visual regression screenshots, and are not stated as properties.

---

## Kiro Crew Agent

The agent is a set of deterministic functions that take `(frame, state)` and write through `AgentRepo` inside the ingest transaction. No LLM is involved. The configuration is read per frame from `ConfigProvider`, so a config update applies to later frames without a restart (Req 13.6).

```typescript
interface AgentRepo {
  getTruck(callSign: string): Promise<Truck | undefined>;
  upsertTruck(t: TruckPatch): Promise<void>;
  addInventory(plant: PlantCode, agg: Aggregate, deltaTenths: number): Promise<number>;   // returns new level
  insertTonnageLog(e: NewTonnageEntry): Promise<number>;
  insertDemurrage(e: DemurrageEvent): Promise<void>;
  startHydration(t: HydrationTimer): Promise<void>; cancelHydration(callSign: string): Promise<void>;
  insertAlert(a: NewAlert): Promise<number>;
  findQualifyingTicket(callSign: string, loadedAt: Date): Promise<TicketRow | undefined>;
  // pour tracking, returned concrete, volume corrections (Req 36-38)
  getTicketLatest(ticketId: number): Promise<TicketRow | undefined>;                    // latest revision
  getTicketRevision(ticketId: number, revision: number): Promise<TicketRow | undefined>;
  lockPour(ticketId: number): Promise<PourRecord | undefined>;                          // SELECT ... FOR UPDATE
  upsertPour(p: PourRecordPatch): Promise<PourRecord>;                                  // INSERT ... ON DUPLICATE KEY UPDATE on ticket_id
  setTicketStatusForward(ticketId: number, to: TicketStatus): Promise<boolean>;         // never regresses (below)
  clearTicketRetries(ticketId: number): Promise<void>;
  upsertSiteDemurrage(e: SiteDemurrage): Promise<void>;                                  // unique on ticket_id
  getReturnedConcrete(ticketId: number): Promise<ReturnedConcrete | undefined>;
  upsertReturnedConcrete(r: ReturnedConcretePatch): Promise<ReturnedConcrete>;           // unique on ticket_id
  insertVolumeAudit(a: NewVolumeAudit): Promise<void>;
  findVolumeAuditByCorrectionId(id: string): Promise<VolumeAudit | undefined>;
  resolveVolumeAlerts(ticketId: number): Promise<void>;
  // tickets, positions, corrections: see schema
}
```

Entry point `applyFrame(frame, ctx)` dispatches on status:

| Status | Rules applied |
|---|---|
| `0xB0` | Position row and `trucks.last_seen_at` only. All other state is untouched (Req 27.2, 27.3). The truck's current position is updated only if the beacon timestamp is not older than the stored position timestamp (Req 27.7). |
| `0xC1` | Delivery acknowledgement (Ticket Delivery Service). Updates `last_seen_at`. No inventory, demurrage, tonnage, hydration or alert logic, and `last_status` is unchanged (Req 32.20, 32.21). |
| `0xA0` LOADED | Set `trucks.last_status`. Dump truck: start the demurrage timer (`loaded_at`, loading site from `source`) and store `open_loaded_frame_id` (Req 9.1). Ready-mix truck: start the hydration timer. If out of bounds, raise `TONNAGE_REVIEW`. |
| `0xA1` EN_ROUTE | Set `last_status`. Dump truck with a `loaded_at`: compute demurrage, then clear `loaded_at` so a repeated EN_ROUTE cannot charge twice (Req 9.2, 9.3). |
| `0xA2` DUMPED | Set `last_status`. Dump truck: inventory and tonnage rules. A ready-mix truck has no such button. A `0xA2` from a ready-mix call sign only sets `last_status` and does not touch the hydration timer, inventory or tonnage. |
| `0xA3` RETURNING | Set `last_status` only. |
| `0xD0` ARRIVED_ON_SITE, `0xD1` POUR_STARTED | Pour tracking: link, merge the time, move the ticket forward, compute On-Site Wait and Site Demurrage. Set `last_status`. |
| `0xD2` POUR_COMPLETE | Pour tracking: record volumes, complete the ticket, cancel retries, cancel hydration, raise a Volume Review Alert when suspect, sync returned concrete. Set `last_status`. |
| `0xD3` RETURNED_TO_PLANT | Pour tracking: record the return time and plant, sync returned concrete. Set `last_status`. |

Frames `0xD0`-`0xD3` never touch inventory or tonnage, and only `0xD2` touches the hydration timer (Req 36.13). They update `last_seen_at` and the position like other status frames.

Status frames also update `last_seen_at` and, when lat/lon are not both `0.0`, the position (subject to the same ordering rule).

### Inventory and tonnage (Req 8, 10)

For a `DUMPED_AT_HOPPER` from a dump truck:

1. `linked = trucks.open_loaded_frame_id`, the most recent `LOADED` of that call sign. Consume it by clearing the field, so a second DUMPED with no new LOADED has no linked frame.
2. If `linked` exists, carries a tonnage, and has `tonnage_in_bounds = 1`: `tonnage = linked.tonnageTenths`, `source = ENTERED`, scale ticket from the linked frame.
3. Otherwise: `tonnage = nominalTenths(callSign)` from the config (call sign entry, else Vehicle Class) and `source = ESTIMATED`. This covers an empty-payload `LOADED` and an out-of-bounds `LOADED`.
4. The aggregate type comes from the linked frame's source code when linked, otherwise from the DUMPED frame's source. `TAPANA_QTZ` is quartzite and `MARACAS_LMS` is blue limestone (Req 8.2). The destination plant is the DUMPED frame's destination.
5. In one step: insert the tonnage log entry (unique on the DUMPED frame ID) and `addInventory(destination, aggregate, +tonnage)`. Use the same `tonnage` and `source` for both (Req 10.7).
6. Evaluate low stock: if the new level is below the plant/aggregate threshold and no `ACTIVE` low-stock alert exists for that pair, insert one with plant, aggregate, level and threshold (Req 8.3).
7. If a `TONNAGE_REVIEW` alert is attached to the linked frame, set its `tonnage_log_id` to the new entry.

### Loading demurrage (Req 9.1-9.6)

`waitSec = enRouteFrame.timestamp − loaded_at`. `excessMin = ceil((waitSec − freeMinutes·60) / 60)`. If `excessMin > 0`: `chargeCents = excessMin × round(ratePerMinuteTTD·100)`, and insert an event with call sign, loading site, free time, actual wait, excess minutes and charge. Free time and rate come from the loading site's config. No event is written when the wait is within the allowance. Charges are stored in integer cents.

### Hydration (Req 11)

On a ready-mix `LOADED` at time `t`:

1. `ticket = findQualifyingTicket(callSign, t)`: latest revision of a ticket for that call sign with status `SENT` or `ACKNOWLEDGED` and `batch_time ≤ t`, taking the latest `batch_time` when several qualify.
2. `base = ticket ? ticket.batchTime : t`, `expiresAt = base + maxConcreteAge`, `warnAt = expiresAt − warningThreshold`. Upsert the timer row (one per call sign).
3. If `expiresAt ≤ now` insert a `HYDRATION_EXPIRY` alert at once. Else if `warnAt ≤ now` insert a `HYDRATION_WARNING` alert at once (Req 11.9).
4. The scheduler fires warning and expiry at `warnAt` and `expiresAt` and marks the timer row so each event is written once. On startup the scheduler reloads active timers and re-arms them with the correct remaining time (Req 11.7).
5. **End of the countdown (Req 11.4, 11.5):** the timer ends when a `POUR_COMPLETE` (`0xD2`) frame is processed for the call sign, as described in Pour tracking. `cancelHydration` is `UPDATE hydration_timers SET state = 'CANCELLED' WHERE call_sign = ? AND state = 'ACTIVE'`, so it changes at most one row and a repeated call has no effect. A timer that reaches `expiresAt` while still `ACTIVE` becomes `EXPIRED` and writes the expiry alert once. A `DUMPED_AT_HOPPER` frame no longer ends a ready-mix countdown. A `POUR_COMPLETE` that arrives after the timer is already `EXPIRED` leaves the expiry alert in place.

### Corrections (Req 30)

`applyCorrection({ correctionId, tonnageLogId, newTenths, dispatcher })`, one transaction:

1. Validate: dispatcher is 1-64 characters, `newTenths` within the bounds of the entry's call sign class and a multiple of 0.1 t. Else 400.
2. `SELECT … FROM tonnage_log WHERE id = ? FOR UPDATE`. Missing returns 404. The row lock serialises concurrent corrections of one entry.
3. If `tonnage_corrections` or `correction_ids` already holds the `correction_id` for this entry, return the first result unchanged (stored in `result_snapshot`). Nothing else changes (Req 30.7). If it was first used on another tonnage entry, return 409 and change nothing (Req 30.19). A `correction_ids` row of kind `VOLUME` returns 400 naming `correctionId`.
4. If `newTenths == current`, insert a `correction_ids` row (`correction_id`, kind `TONNAGE`, entry id, `result_snapshot`, `recorded_at` UTC) and return 200 without an audit row or inventory change (Req 30.8, 30.7). The unique index `uq_correction_ids_id` rolls the transaction back if another transaction recorded the same ID first.
5. Update the entry (`tonnage_tenths`, `tonnage_source = ENTERED`, `corrected = 1`), insert the audit row (dispatcher, `corrected_at` UTC, old, new, result snapshot), and `addInventory(plant, aggregate, new − old)`.
6. Re-evaluate low stock (Req 30.10) and resolve any attached `TONNAGE_REVIEW` alert.
7. Commit. Any failure rolls the transaction back (Req 30.6). Publish the corrected entry and the inventory level after commit (Req 30.13).

The application DB user has only `INSERT` and `SELECT` on `tonnage_corrections` and `correction_ids`, so audit rows cannot be modified or deleted (Req 30.11).

### Pour tracking (Req 36)

`applyPourFrame(f, ctx)` runs for `0xD0`-`0xD3`, in the ingest transaction, after the common step that stores the frame row, sets `trucks.last_status` and `last_seen_at`, and updates the position. It parses the payload (`ticketId`, `revision`, and for `0xD2` the volumes, reason code and signee).

**Linking (Req 36.1).** A frame links to the ticket with the frame's Ticket ID when that ID is not `0`. `latest = getTicketLatest(ticketId)` may be absent (unknown ticket). The Pour Record exists for every non-zero Ticket ID that a frame names, including an unknown one, because `pour_records.ticket_id` has no foreign key. A frame with Ticket ID `0` creates no Pour Record: the frame row, the load status, the hydration cancel (for `0xD2`) and the Volume Review Alert are the only effects. `pour.ticketRevision` holds the highest revision named by any linked frame, and `pour.orderedTenths` is the `volume_tenths` of that revision (of the latest revision when the named one is not stored, and `0` for an unknown ticket).

**Ticket Status never regresses (Req 36.2-36.5).** `setTicketStatusForward` is the only function the agent uses to change `ticket_status`, and it applies the following table to the latest revision row:

| Target | Applied only when the current status is |
|---|---|
| `ARRIVED_POURING` | `CREATED`, `SENT`, `ACKNOWLEDGED` |
| `COMPLETED` | `CREATED`, `SENT`, `ACKNOWLEDGED`, `ARRIVED_POURING` |

`CANCELLED` and `COMPLETED` are never changed by a pour frame, so a late `ARRIVED_ON_SITE` or `POUR_STARTED` cannot move a `COMPLETED` ticket back, and a frame for a `CANCELLED` ticket still records its times and volumes (Req 36.5).

**Per-status rules** (all merges are order independent):

| Frame | Effect on the Pour Record and ticket |
|---|---|
| `ARRIVED_ON_SITE` | `arrived_at = min(arrived_at, f.timestamp)`, create the record when absent. Forward to `ARRIVED_POURING`. Recompute timings. |
| `POUR_STARTED` | `pour_started_at = min(pour_started_at, f.timestamp)`, create the record when absent. Forward to `ARRIVED_POURING`. Recompute timings. |
| `POUR_COMPLETE` | Completion rules below. |
| `RETURNED_TO_PLANT` | `returned_at = min(returned_at, f.timestamp)` and, when `returned_at` moved to this frame, `return_plant_code` = this frame's destination if it is `CONCRETE_PLANT_1`-`5`, else null. Create the record when absent. Run `syncReturnedConcrete`. |

**Timings (Req 36.8).** After any time changes, `onSiteWaitSec = max(0, pour_started_at − arrived_at)` when both are set, and `pourDurationSec = max(0, pour_complete_at − pour_started_at)` when both are set, in whole seconds. Both are derived from the stored times, so delivery order does not matter.

**Completion (Req 36.4, 36.11, 36.12).** For `POUR_COMPLETE` with a recorded `pour_complete_at` `T0` (null when none):

| Case | Action |
|---|---|
| `T0` is null (first completion) | Store poured, returned, reason, signee, `pour_complete_at = f.timestamp`, and `channel`. Run the suspect checks (below). Forward the ticket to `COMPLETED`. Call `clearTicketRetries(ticketId)`. Call `cancelHydration(callSign)`. When the record already held volumes from a dispatcher Volume Correction (Req 38.7) and any of poured, returned or reason changes, write a Volume Audit Entry with the call sign as actor. |
| `f.timestamp > T0` (driver re-entry) | Replace poured, returned, reason, signee and `pour_complete_at` with the frame values. Run the suspect checks. When poured, returned or reason changes, write one Volume Audit Entry with actor kind `DRIVER`, the call sign as actor, and the old and new values. Do **not** call `setTicketStatusForward`, `clearTicketRetries` or `cancelHydration` again (Req 36.11). |
| `f.timestamp <= T0` | Store the frame row only. The Pour Record is unchanged (Req 36.12). |

The first-completion branch also runs when the frame cannot be linked (Ticket ID `0`, unknown ticket): the hydration countdown of the call sign is still cancelled, which is the only state change besides the frame row and the alert. Because `cancelHydration` only updates an `ACTIVE` timer, the countdown ends once however many `POUR_COMPLETE` frames arrive, in any order (Req 36.4, 12.33). Because the stored values come from the frame with the greatest timestamp, any arrival order of frames with distinct timestamps gives the same Pour Record (Req 12.34).

**Suspect checks and the Volume Review Alert (Req 36.6).** For each `POUR_COMPLETE` that updates the Pour Record (first completion or re-entry), the agent collects conditions:

| Condition | True when |
|---|---|
| `OVER_TOLERANCE` | `poured + returned > ticketVolume + toleranceTenths`, where `ticketVolume` is `volume_tenths` of the revision named in the frame, or of the latest revision when that revision is not stored |
| `UNLINKED` | Ticket ID is `0` or names no stored ticket |
| `TICKET_CANCELLED` | the linked ticket has Ticket Status `CANCELLED` |
| `REASON_INVALID` | `returned > 0` and the reason code is `0x00` or not in the configured return reason list |

When the set is not empty, the agent inserts one `VOLUME_REVIEW` alert for the frame (unique on type and frame ID), carrying the call sign, Ticket ID (null when `0`), ticket volume, poured, returned, tolerance, and the list of conditions. The volumes are recorded either way. The frame is accepted and the response is 200 (Req 36.6). The alert becomes `RESOLVED` when a Volume Correction is applied to the ticket or `ACKNOWLEDGED` when a dispatcher acknowledges it (Req 36.7). Volumes carried by a frame with Ticket ID `0` stay on the frame row and in the alert detail, because there is no Pour Record to hold them. A dispatcher can create the record later by a correction on the right ticket (Req 38.7).

**Site Demurrage (Req 9.7, 9.8, 36.9).** After timings are recomputed and `onSiteWaitSec` is set:

```typescript
const freeSec = cfg.pour.siteFreeMinutes * 60;
const excessMin = Math.ceil((onSiteWaitSec - freeSec) / 60);          // same rounding as loading demurrage
if (excessMin > 0) {
  const chargeCents = excessMin * Math.round(cfg.pour.siteRatePerMinuteTTD * 100);
  await repo.upsertSiteDemurrage({ ticketId, callSign, site: ticket?.jobSite ?? "UNKNOWN",
    freeMinutes: cfg.pour.siteFreeMinutes, waitSeconds: onSiteWaitSec, excessMinutes: excessMin, chargeCents });
}
```

The row is keyed by Ticket ID, so at most one Site Demurrage event exists per ticket. If a later out-of-order frame changes `onSiteWaitSec`, the same row is updated in place and re-broadcast, and a row whose excess falls to zero keeps a zero charge and is hidden by the billing log. No row is written when the wait is within the Site Free Time.

**Returned concrete (Req 37, 36.16).** `syncReturnedConcrete(pour)` runs after every change to `returned_tenths`, `reason_code` or `returned_at`, whichever frame or correction caused it:

```typescript
const rec = await repo.getReturnedConcrete(pour.ticketId);
if (rec) {
  await repo.upsertReturnedConcrete({ ticketId, volumeTenths: pour.returnedTenths, reasonCode: pour.reasonCode });  // disposition untouched (Req 37.3)
} else if (pour.returnedTenths > 0 && pour.returnedAt) {                                                           // Req 37.1
  const plant = pour.returnPlantCode ?? ticket?.batchingPlant ?? "UNASSIGNED";                                     // Req 37.2
  await repo.upsertReturnedConcrete({ ticketId, plantCode: plant, volumeTenths: pour.returnedTenths,
    reasonCode: pour.reasonCode, returnedAt: pour.returnedAt, disposition: "PENDING" });
}
```

`returned_concrete.ticket_id` is unique and the insert is `INSERT … ON DUPLICATE KEY UPDATE` on the volume and reason only, so the record is created exactly once whether `RETURNED_TO_PLANT` or `POUR_COMPLETE` is processed first, and a repeat of either frame creates nothing new (Req 37.1, 12.31). The plant code is fixed when the record is created. When a record exists and its volume is changed to `0` by a correction or re-entry, the record stays with volume `0`.

**Broadcast (Req 36.14, 37.8).** The agent collects `pour`, `ticket`, `returned` and `alert` events during the transaction, and `SyncHub` publishes them after commit.

### Returned concrete disposition (Req 37.5, 37.6)

`setDisposition({ id, disposition, dispatcher })`: validate that `disposition` is `REUSED`, `WASTED` or `CREDITED` and that `dispatcher` has 1-64 characters, otherwise 400 with no change. Then `UPDATE returned_concrete SET disposition = ?, disposition_by = ?, disposition_at = UTC_TIMESTAMP(3) WHERE id = ?` (404 when missing) and broadcast the record. Setting the same Disposition again is allowed and changes nothing except the actor and time.

### Volume corrections (Req 38)

`applyVolumeCorrection({ correctionId, ticketId, newPouredTenths, newReturnedTenths, newReasonCode?, dispatcher })`, one transaction:

1. Validate before any write: both volumes are integers `>= 0` (multiples of 0.1 m³), `poured + returned <= ticketVolume + toleranceTenths` using the latest revision's volume, `returned == 0` forces the reason to `NONE`, `returned > 0` requires a reason in the configured list (an omitted reason keeps the current one when it is valid), and `dispatcher` has 1-64 characters. A violation returns 400 naming the field and changes nothing, because the dispatcher can re-enter the correction (Req 38.6). An unknown ticket returns 404.
2. `SELECT … FROM tickets WHERE ticket_id = ? ORDER BY revision DESC LIMIT 1 FOR UPDATE`, then `lockPour(ticketId)`. The ticket row lock also serialises the creation of a missing Pour Record (Req 38.7), and the pour row lock serialises concurrent corrections and driver re-entries of one ticket.
3. If `volume_audit` or `correction_ids` already holds `correction_id`, return the stored `result_snapshot` without changes. A reused `correctionId` on a different ticket, or recorded by a tonnage correction, returns 409 (Req 38.4).
4. If the Pour Record exists and the new poured, returned and reason equal the current values, insert a `correction_ids` row (kind `VOLUME`, ticket id, `result_snapshot`, `recorded_at` UTC) and return 200 with no audit entry (Req 38.5, 38.4).
5. Otherwise update the Pour Record (poured, returned, reason, `corrected = 1`), or create it when absent with empty times, `ordered_tenths` from the latest revision, and leave the Ticket Status unchanged (Req 38.7). Insert the `volume_audit` row (`correction_id`, actor kind `DISPATCHER`, dispatcher name, `at` UTC, old values or nulls, new values, `result_snapshot`). Run `syncReturnedConcrete`. Call `resolveVolumeAlerts(ticketId)`.
6. Commit. Any failure rolls back everything (Req 38.3). Publish the `pour` and `returned` events after commit (Req 38.9).

The application DB user has only `INSERT` and `SELECT` on `volume_audit`, so audit entries cannot be modified or deleted (Req 38.8). A driver re-entry with a later timestamp (Req 36.11) can overwrite a dispatcher's corrected values. The audit trail records both changes.

### No-contact (Req 28.8, 28.9)

```typescript
export const isNoContact = (lastSeen: Date | undefined, now: Date, timeoutSec: number) =>
  lastSeen !== undefined && (now.getTime() - lastSeen.getTime()) / 1000 > timeoutSec;
```

Used by `/api/fleet`, by the 10 s server sweep (which broadcasts flag changes), and by the dashboard clock. Any frame, beacon or Ticket ACK sets `last_seen_at` to the server receive time, which clears the flag.

---

## Ticket Delivery Service

`TicketService` owns ticket CRUD and legal state transitions. `TicketDownlinkSender` owns delivery.

### Ticket state rules (Req 31)

| Action | Allowed from | Result |
|---|---|---|
| create | none | revision 1, `CREATED`, `PENDING` |
| first attempt starts | `CREATED` | `SENT` |
| ACK for latest revision | `CREATED`, `SENT` | `ACKNOWLEDGED`, `DELIVERED` |
| mark `ARRIVED/POURING` (dispatcher) | `SENT`, `ACKNOWLEDGED` | `ARRIVED/POURING` |
| mark `COMPLETED` (dispatcher) | `SENT`, `ACKNOWLEDGED`, `ARRIVED/POURING` | `COMPLETED` |
| mark `COMPLETED` on a `COMPLETED` ticket | `COMPLETED` | success, ticket unchanged (Req 31.8). This also covers a dispatcher override of a ticket the agent already completed (Req 34.8) |
| `ARRIVED_ON_SITE` / `POUR_STARTED` frame (agent) | `CREATED`, `SENT`, `ACKNOWLEDGED` | `ARRIVED/POURING`. Any other status is unchanged (Req 36.2, 36.3, 36.5) |
| `POUR_COMPLETE` frame (agent) | `CREATED`, `SENT`, `ACKNOWLEDGED`, `ARRIVED/POURING` | `COMPLETED`. `COMPLETED` and `CANCELLED` are unchanged (Req 36.4, 36.5) |
| update | `CREATED`, `SENT`, `ACKNOWLEDGED` | revision + 1, `CREATED`, `PENDING` |
| cancel | any except `COMPLETED`, `CANCELLED` | revision + 1 (action cancel), `CANCELLED`, `PENDING` |
| anything else, or revision already 255 | | 409, ticket unchanged |

### Delivery algorithm

```mermaid
stateDiagram-v2
  [*] --> PENDING: revision stored / resend
  PENDING --> PENDING: attempt n starts (n <= max), retry timer armed
  PENDING --> DELIVERED: Ticket ACK for latest revision
  PENDING --> UNDELIVERED: retry interval expires after attempt max
  UNDELIVERED --> PENDING: dispatcher resend (attempt count reset)
  UNDELIVERED --> DELIVERED: late Ticket ACK for latest revision
```

```typescript
async function runAttempt(ticketId: number): Promise<void> {
  const t = await repo.latest(ticketId);
  if (!t || t.deliveryState !== "PENDING") return;              // ACKed, superseded or exhausted
  if (t.attemptCount >= cfg.maxAttempts) { await markUndelivered(t); return; }   // Req 32.16
  const n = t.attemptCount + 1;
  const presence = hub.hasPresence(t.callSign);                  // open SSE or poll within 2 x poll interval
  const prev = await repo.attempt(t, n - 1);
  const transport: Transport =
    presence && prev?.transport !== "INTERNET" ? "INTERNET" : "VHF";   // Req 32.2, 32.5
  if (n === 1 && t.ticketStatus === "CREATED") await setStatus(t, "SENT");   // Req 31.5
  const att = await repo.insertAttempt(t, n, transport);         // attempt_no, transport, started_at, result
  if (transport === "INTERNET") {
    hub.pushTicket(t.callSign, t);  att.result = "PUSHED";       // poll consumers see it via /pending
    schedule(t, now() + cfg.retryIntervalSec);
  } else {
    const st = hub.transmitStation();
    if (!st || !st.audioGranted) { att.result = "FAILED_NO_STATION"; hub.notice(...); schedule(t, now() + cfg.retryIntervalSec); return; }   // Req 32.9
    const frames = await buildDownlinkFrames(t);                 // fragment + seq from persisted counter, CRC
    st.send({ type: "tx.cmd", attemptId: att.id, frames });      // result set by tx.done / tx.failed
  }
}
```

- `schedule(t, at)` stores `next_retry_at` on the ticket row and arms the timer. For a VHF attempt, the retry interval starts at the `tx.done` time ("after the end of an attempt"). If `tx.done` has not arrived within the retry interval after the command, the attempt is recorded as `TIMEOUT` and counts toward the maximum.
- When the timer fires: if the latest revision is still `PENDING`, and `attemptCount < maxAttempts`, start another attempt. If `attemptCount == maxAttempts`, set `UNDELIVERED` (Req 32.15, 32.16). The sender never starts a fresh attempt after an ACK arrives, because the ACK transaction clears `next_retry_at` and the timer re-checks `deliveryState`.
- A new revision calls `cancelRetries(ticketId)` before the first attempt of the new revision (Req 32.18). A first attempt starts within 2 s of storing a revision, through `setImmediate` after commit (Req 32.1).
- **ACK handling** (inside the ingest transaction, Req 32.13, 32.14): load the latest revision row `FOR UPDATE`. If the call sign matches the ticket's target and the ACK revision equals the latest revision, set `delivery_state = DELIVERED`, store `acked_at` and `ack_channel`, set `ACKNOWLEDGED` if the status was `CREATED` or `SENT`, and clear `next_retry_at`. This also applies from `UNDELIVERED` (Req 32.17). Otherwise (lower revision, unknown ID, wrong call sign) write an `event_log` row and leave the ticket unchanged.
- **Resend** (Req 31.14): reset `attempt_count` to 0, set `PENDING`, and start an attempt within 2 s.
- **Restart** (Req 31.16): `ticket_pending_retries` is the set of latest revisions in `PENDING` with `next_retry_at`. The scheduler re-arms each with the remaining time, firing immediately if overdue.
- **Driver Presence** is in memory: `Map<callSign, {sse:number, lastPollAt}>`. It is lost on restart. The first attempt after restart then goes over VHF if no driver has reconnected, and the next retry can use the internet if one has.

### Downlink frame construction

`buildDownlinkFrames(t)` encodes the Ticket Body, splits it using `fragmentSizeBytes`, takes `count` consecutive Sequence Numbers from `ticket_downlink_counters` (`SELECT … FOR UPDATE`, then update `next_seq = (next_seq + count) mod 65536`), sets `timestamp` to the build time, and computes CRC per frame. The result is an array of full frame byte arrays in fragment order.

---

## Data Models

### Database Layer

- `mysql2/promise` pool: `createPool({ host, port, user, password, database, connectionLimit: cfg.db.poolSize, charset: "utf8mb4", timezone: "Z", dateStrings: false })`. Every new connection runs `SET time_zone = '+00:00'`.
- Credentials: `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, read in `db/pool.ts`. The System Configuration contains none of them (Req 13.9, 13.10, 14.10).
- All tables: `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`. All timestamps are `DATETIME(3)` in UTC (Req 14.2, 14.3).
- **Retry/backoff (Req 14.12):** `withRetry(fn)` retries only connection-class errors (`ECONNREFUSED`, `ETIMEDOUT`, `PROTOCOL_CONNECTION_LOST`, `ER_CON_COUNT_ERROR`). Delay for attempt k is `min(maxDelay, initialDelay · 2^k)`, up to `maxAttempts`. Defaults 100 ms, 1000 ms, 3 attempts, so the total wait is about 0.7 s and fits inside the 5 s internet send timeout. A whole-transaction retry (up to 3 times) also covers `ER_LOCK_DEADLOCK`. Constraint errors are never retried.
- **Failure behaviour:** if retries are exhausted, the Ingest Endpoint returns 503, the REST queries return 503, `/api/health` reports `db: "unavailable"`, and the radio path buffers (below).
- **Migrations (Req 14.5):** `drizzle-kit generate` creates SQL files in `drizzle/`. `server.ts` applies them at startup with `migrate()` from `drizzle-orm/mysql2/migrator`, wrapped in `withRetry`. CI runs `drizzle-kit check`.
- **Pour and returned concrete migration (Req 14.5, 31.3, 36.15, 37.7):** one migration generated by `drizzle-kit` (named `pour_returned_concrete`) creates `pour_records`, `returned_concrete` and `volume_audit` with the unique indexes `uq_pour_ticket`, `uq_returned_ticket` and `uq_volume_correction_id`, adds `tickets.batching_plant` (nullable `ENUM`), adds `demurrage_events.kind`, `ticket_id` and `updated_at` plus the unique `ticket_id` index (existing rows get `kind = 'LOADING'` through the column default), makes `demurrage_events.frame_id` nullable, adds `alerts.ticket_id` and `alerts.detail`, and widens the `alerts.type` enum with `VOLUME_REVIEW`. Every statement is additive, so the migration is safe on a populated database and needs no data backfill.
- **Correction IDs migration (Req 30.7, 30.8, 38.4, 38.5):** one migration generated by `drizzle-kit` (named `correction_ids`) creates `correction_ids` with the unique index `uq_correction_ids_id`.
- **Privileges:** the application user receives `INSERT` and `SELECT` only on `tonnage_corrections`, `volume_audit` and `correction_ids`. It receives `SELECT`, `INSERT` and `UPDATE` on `pour_records` and `returned_concrete`, and no `DELETE` on either.
- **Restart (Req 14.13):** `pour_records`, `returned_concrete` and `volume_audit` hold all state the agent needs, and no pour state lives in memory. The only pour-related timer is the hydration countdown, which the scheduler restores from `hydration_timers` as before.
- **Radio Frame Buffer (Req 14.17, 14.18):** an in-memory FIFO of `{bytes, receivedAt}` capped at `radioBufferMaxFrames` (a design addition, default 5000). On overflow the oldest entry is dropped and an `event_log` line is written when the DB returns. `/api/frames/radio` returns 202 `{buffered:true}`. A flush loop probes `SELECT 1` every 5 s while degraded, then ingests the buffer in order with the original `receivedAt`, stopping at the first connection error and keeping the remainder.

### Schema (Drizzle, abridged)

```typescript
// src/server/db/schema.ts
import { mysqlTable, bigint, int, smallint, tinyint, varchar, char, double, datetime, mysqlEnum,
         uniqueIndex, index, json, customType, boolean } from "drizzle-orm/mysql-core";

const varbinary = (name: string, length: number) =>
  customType<{ data: Buffer }>({ dataType: () => `varbinary(${length})` })(name);
const dt = (name: string) => datetime(name, { mode: "date", fsp: 3 });

export const frames = mysqlTable("frames", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  frameId: varchar("frame_id", { length: 32 }).notNull(),
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  status: tinyint("status", { unsigned: true }).notNull(),            // 0xA0-0xA3, 0xC1, 0xD0-0xD3
  sourceCode: smallint("source_code", { unsigned: true }).notNull(),
  destCode: smallint("dest_code", { unsigned: true }).notNull(),
  lat: double("lat").notNull(), lon: double("lon").notNull(),
  seq: smallint("seq", { unsigned: true }).notNull(),
  frameTs: dt("frame_ts").notNull(),
  channel: mysqlEnum("channel", ["RADIO", "INTERNET"]).notNull(),     // channel of first receipt, never updated
  receivedAt: dt("received_at").notNull(),
  netTonnageTenths: int("net_tonnage_tenths", { unsigned: true }),     // LOADED with payload
  scaleTicket: varchar("scale_ticket", { length: 16 }),
  tonnageInBounds: boolean("tonnage_in_bounds"),                       // null when no tonnage
  payload: varbinary("payload", 255),
  raw: varbinary("raw", 286).notNull(),
  dupCount: int("dup_count", { unsigned: true }).notNull().default(0),
}, (t) => ({
  uqFrameId: uniqueIndex("uq_frames_frame_id").on(t.frameId),
  byCallTs: index("ix_frames_call_ts").on(t.callSign, t.frameTs),
  byTs: index("ix_frames_ts").on(t.frameTs),
}));

export const positions = mysqlTable("positions", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  frameId: varchar("frame_id", { length: 32 }).notNull(),
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  lat: double("lat").notNull(), lon: double("lon").notNull(),
  speedKmh: smallint("speed_kmh", { unsigned: true }).notNull(),
  headingDeg: smallint("heading_deg", { unsigned: true }).notNull(),
  lastStatus: tinyint("last_status", { unsigned: true }).notNull(),
  sourceCode: smallint("source_code", { unsigned: true }).notNull(),
  destCode: smallint("dest_code", { unsigned: true }).notNull(),
  frameTs: dt("frame_ts").notNull(),
  channel: mysqlEnum("channel", ["RADIO", "INTERNET"]).notNull(),
  receivedAt: dt("received_at").notNull(),
  dupCount: int("dup_count", { unsigned: true }).notNull().default(0),
}, (t) => ({
  uqFrameId: uniqueIndex("uq_positions_frame_id").on(t.frameId),
  byCallTs: index("ix_positions_call_ts").on(t.callSign, t.frameTs),
  byTs: index("ix_positions_ts").on(t.frameTs),                       // retention delete
}));

export const tonnageLog = mysqlTable("tonnage_log", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  dumpFrameId: varchar("dump_frame_id", { length: 32 }).notNull(),     // DUMPED_AT_HOPPER frame
  loadedFrameId: varchar("loaded_frame_id", { length: 32 }),           // linked LOADED, null if none
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  sourceCode: smallint("source_code", { unsigned: true }).notNull(),
  destCode: smallint("dest_code", { unsigned: true }).notNull(),
  aggregate: mysqlEnum("aggregate", ["QUARTZITE", "LIMESTONE"]).notNull(),
  tonnageTenths: int("tonnage_tenths", { unsigned: true }).notNull(),
  tonnageSource: mysqlEnum("tonnage_source", ["ENTERED", "ESTIMATED"]).notNull(),
  scaleTicket: varchar("scale_ticket", { length: 16 }),
  lat: double("lat").notNull(), lon: double("lon").notNull(),
  ts: dt("ts").notNull(),
  corrected: boolean("corrected").notNull().default(false),
}, (t) => ({ uqDump: uniqueIndex("uq_tonnage_dump_frame").on(t.dumpFrameId), byTs: index("ix_tonnage_ts").on(t.ts) }));

export const tonnageCorrections = mysqlTable("tonnage_corrections", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  correctionId: char("correction_id", { length: 36 }).notNull(),
  tonnageLogId: bigint("tonnage_log_id", { mode: "number", unsigned: true }).notNull(),
  dispatcher: varchar("dispatcher", { length: 64 }).notNull(),
  correctedAt: dt("corrected_at").notNull(),
  oldTenths: int("old_tenths", { unsigned: true }).notNull(),
  newTenths: int("new_tenths", { unsigned: true }).notNull(),
  resultSnapshot: json("result_snapshot").notNull(),                   // returned on repeated correction_id
}, (t) => ({ uqCorr: uniqueIndex("uq_corr_id").on(t.correctionId), byEntry: index("ix_corr_entry").on(t.tonnageLogId, t.correctedAt) }));

export const tickets = mysqlTable("tickets", {                         // one row per Ticket Revision (Req 31.3)
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  ticketId: bigint("ticket_id", { mode: "number", unsigned: true }).notNull(),   // 1..4294967295
  revision: tinyint("revision", { unsigned: true }).notNull(),
  action: mysqlEnum("action", ["ISSUE", "CANCEL"]).notNull(),
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  customer: varchar("customer", { length: 64 }).notNull(),
  jobSite: varchar("job_site", { length: 64 }).notNull(),
  siteLat: double("site_lat").notNull(), siteLon: double("site_lon").notNull(),
  mixDesign: varchar("mix_design", { length: 16 }).notNull(),
  volumeTenths: smallint("volume_tenths", { unsigned: true }).notNull(),
  batchTime: dt("batch_time").notNull(),
  batchingPlant: mysqlEnum("batching_plant", ["CONCRETE_PLANT_1","CONCRETE_PLANT_2","CONCRETE_PLANT_3","CONCRETE_PLANT_4","CONCRETE_PLANT_5"]),  // optional, not in the Ticket Body (Req 31.1)
  notes: varchar("notes", { length: 255 }).notNull().default(""),
  ticketStatus: mysqlEnum("ticket_status", ["CREATED","SENT","ACKNOWLEDGED","ARRIVED_POURING","COMPLETED","CANCELLED"]).notNull(),
  deliveryState: mysqlEnum("delivery_state", ["PENDING","DELIVERED","UNDELIVERED"]).notNull(),
  attemptCount: tinyint("attempt_count", { unsigned: true }).notNull().default(0),
  nextRetryAt: dt("next_retry_at"),
  ackedAt: dt("acked_at"), ackChannel: mysqlEnum("ack_channel", ["RADIO", "INTERNET"]),
  createdAt: dt("created_at").notNull(),
}, (t) => ({
  uqRev: uniqueIndex("uq_ticket_rev").on(t.ticketId, t.revision),
  byCall: index("ix_tickets_call").on(t.callSign, t.deliveryState),
  byRetry: index("ix_tickets_retry").on(t.nextRetryAt),
}));

export const ticketDeliveries = mysqlTable("ticket_deliveries", {      // Ticket Delivery Attempts (Req 32.19)
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  ticketId: bigint("ticket_id", { mode: "number", unsigned: true }).notNull(),
  revision: tinyint("revision", { unsigned: true }).notNull(),
  attemptNo: tinyint("attempt_no", { unsigned: true }).notNull(),
  transport: mysqlEnum("transport", ["INTERNET", "VHF"]).notNull(),
  startedAt: dt("started_at").notNull(), endedAt: dt("ended_at"),
  result: mysqlEnum("result", ["PUSHED","TX_PENDING","SENT","FAILED_NO_STATION","FAILED_TX","TIMEOUT"]).notNull(),
}, (t) => ({ byTicket: index("ix_deliv_ticket").on(t.ticketId, t.revision, t.attemptNo) }));

export const pourRecords = mysqlTable("pour_records", {                // one row per Ticket ID (Req 36.15)
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  ticketId: bigint("ticket_id", { mode: "number", unsigned: true }).notNull(),   // no FK: a frame may name an unknown ticket
  ticketRevision: tinyint("ticket_revision", { unsigned: true }).notNull(),      // highest revision named by a linked frame
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  orderedTenths: int("ordered_tenths", { unsigned: true }).notNull(),            // ticket volume, tenths of m³
  pouredTenths: int("poured_tenths", { unsigned: true }),                        // null until POUR_COMPLETE or a correction
  returnedTenths: int("returned_tenths", { unsigned: true }),
  reasonCode: tinyint("reason_code", { unsigned: true }),                        // Return Reason Code, 0x00-0xFF
  signeeName: varchar("signee_name", { length: 32 }),                            // at most 32 UTF-8 bytes, so at most 32 characters
  arrivedAt: dt("arrived_at"), pourStartedAt: dt("pour_started_at"), pourCompleteAt: dt("pour_complete_at"),
  returnedAt: dt("returned_at"),
  returnPlantCode: varchar("return_plant_code", { length: 16 }),                 // destination of the RETURNED_TO_PLANT frame, if a plant
  onSiteWaitSec: int("on_site_wait_sec", { unsigned: true }),
  pourDurationSec: int("pour_duration_sec", { unsigned: true }),
  channel: mysqlEnum("channel", ["RADIO", "INTERNET"]),                          // channel of the frame that set the completion values
  corrected: boolean("corrected").notNull().default(false),
  createdAt: dt("created_at").notNull(), updatedAt: dt("updated_at").notNull(),
}, (t) => ({
  uqTicket: uniqueIndex("uq_pour_ticket").on(t.ticketId),
  byComplete: index("ix_pour_complete").on(t.pourCompleteAt),                   // reports, daily summaries
  byCall: index("ix_pour_call").on(t.callSign, t.pourCompleteAt),
}));

export const returnedConcrete = mysqlTable("returned_concrete", {              // one row per Ticket ID (Req 37.7)
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  ticketId: bigint("ticket_id", { mode: "number", unsigned: true }).notNull(),
  plantCode: varchar("plant_code", { length: 16 }).notNull(),                    // CONCRETE_PLANT_1..5 or UNASSIGNED
  volumeTenths: int("volume_tenths", { unsigned: true }).notNull(),
  reasonCode: tinyint("reason_code", { unsigned: true }).notNull(),
  returnedAt: dt("returned_at").notNull(),
  disposition: mysqlEnum("disposition", ["PENDING","REUSED","WASTED","CREDITED"]).notNull().default("PENDING"),
  dispositionBy: varchar("disposition_by", { length: 64 }),
  dispositionAt: dt("disposition_at"),
}, (t) => ({
  uqTicket: uniqueIndex("uq_returned_ticket").on(t.ticketId),
  byDisp: index("ix_returned_disp").on(t.disposition, t.returnedAt),
  byPlant: index("ix_returned_plant").on(t.plantCode, t.returnedAt),
}));

export const volumeAudit = mysqlTable("volume_audit", {                        // Volume Audit Entries and applied Volume Corrections (Req 38.4, 38.8)
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  correctionId: char("correction_id", { length: 36 }),                           // null for a driver re-entry; unique when present
  ticketId: bigint("ticket_id", { mode: "number", unsigned: true }).notNull(),
  actorKind: mysqlEnum("actor_kind", ["DISPATCHER", "DRIVER"]).notNull(),
  actor: varchar("actor", { length: 64 }).notNull(),                             // dispatcher name or call sign
  at: dt("at").notNull(),
  oldPouredTenths: int("old_poured_tenths", { unsigned: true }), oldReturnedTenths: int("old_returned_tenths", { unsigned: true }), oldReasonCode: tinyint("old_reason_code", { unsigned: true }),
  newPouredTenths: int("new_poured_tenths", { unsigned: true }).notNull(), newReturnedTenths: int("new_returned_tenths", { unsigned: true }).notNull(), newReasonCode: tinyint("new_reason_code", { unsigned: true }).notNull(),
  resultSnapshot: json("result_snapshot"),                                       // returned on a repeated correction_id
}, (t) => ({
  uqCorr: uniqueIndex("uq_volume_correction_id").on(t.correctionId),             // MySQL allows many NULLs in a unique index
  byTicket: index("ix_volume_audit_ticket").on(t.ticketId, t.at),
}));

export const correctionIds = mysqlTable("correction_ids", {                      // Correction IDs that wrote no audit row (unchanged corrections) (Req 30.7, 30.8, 38.4, 38.5)
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  correctionId: char("correction_id", { length: 36 }).notNull(),
  kind: mysqlEnum("kind", ["TONNAGE", "VOLUME"]).notNull(),
  targetId: bigint("target_id", { mode: "number", unsigned: true }).notNull(),   // tonnage log entry id or ticket id
  resultSnapshot: json("result_snapshot").notNull(),                             // returned on a repeated correction_id
  recordedAt: datetime("recorded_at", { mode: "date", fsp: 3 }).notNull(),
}, (t) => ({ uqId: uniqueIndex("uq_correction_ids_id").on(t.correctionId) }));
```

### Other tables

| Table | Columns (all timestamps `DATETIME(3)` UTC) | Keys and indexes |
|---|---|---|
| `trucks` | `call_sign` PK, `vehicle_class`, `last_status`, `last_status_ts`, `last_frame_ts`, `last_seen_at` (server receive time), `last_lat`, `last_lon`, `last_position_ts`, `open_loaded_frame_id`, `loaded_at`, `loading_site` | PK `call_sign` |
| `inventory` | `plant_code`, `aggregate`, `level_tenths` (signed INT), `updated_at` | PK (`plant_code`, `aggregate`). Rows seeded from config. |
| `demurrage_events` | `id`, `kind` (`LOADING`, `SITE`), `frame_id` NULL, `ticket_id` NULL, `call_sign`, `loading_site` (loading site, or job site name for `SITE`), `free_minutes`, `wait_seconds`, `excess_minutes`, `charge_cents`, `created_at`, `updated_at` | unique `frame_id` (the EN_ROUTE frame, `LOADING` only), unique `ticket_id` (`SITE` only). MySQL permits many NULLs in a unique index, so each kind uses its own key. |
| `hydration_timers` | `call_sign` PK, `started_at`, `expires_at`, `warn_at`, `ticket_id` NULL, `warning_emitted`, `state` (`ACTIVE`,`CANCELLED`,`EXPIRED`) | index (`state`, `expires_at`) |
| `alerts` | `id`, `type` (`LOW_STOCK`,`HYDRATION_WARNING`,`HYDRATION_EXPIRY`,`TONNAGE_REVIEW`,`VOLUME_REVIEW`), `status` (`ACTIVE`,`ACKNOWLEDGED`,`RESOLVED`), `call_sign` NULL, `plant_code` NULL, `aggregate` NULL, `level_tenths` NULL, `threshold_tenths` NULL, `remaining_seconds` NULL, `frame_id` NULL, `tonnage_log_id` NULL, `ticket_id` NULL, `detail` JSON NULL (for `VOLUME_REVIEW`: ticket volume, poured, returned, tolerance, conditions), `created_at`, `acknowledged_at`, `acknowledged_by` | index (`type`, `status`), unique (`type`, `frame_id`) for the review types, index `ticket_id` |
| `ticket_downlink_counters` | `call_sign` PK, `next_seq` smallint unsigned | PK `call_sign` |
| `event_log` | `id`, `kind` (`CORRUPT_FRAME`,`ACK_REJECTED`,`DOWNLINK_SEEN`,`BUFFER_OVERFLOW`, …), `detail` JSON, `at` | index `at` |

`ticket_pending_retries` is not a table. It is the query `tickets WHERE delivery_state = 'PENDING' AND next_retry_at IS NOT NULL` over the latest revision of each ticket.

### Ticket ID assignment

When the form leaves Ticket ID blank, `TicketService` runs `SELECT COALESCE(MAX(ticket_id), 0) + 1 FROM tickets FOR UPDATE` inside the creation transaction. A duplicate-key error on `uq_ticket_rev` means the ID is in use (409 if entered, one retry if assigned).

---

## System Configuration

`config/system-config.ts` exports a typed object with `satisfies SystemConfig`, so compile-time checking applies (Req 13.5). It contains no credentials (Req 13.9). A runtime `validateConfig()` also runs on load and on hot reload and rejects a config where any nominal tonnage is outside its class bounds (Req 13.21), where the return reason list contains code `0x00`, a duplicate code, or a code above `0xFF`, or where the Volume Tolerance, Site Free Time or Site Demurrage rate is negative (Req 13.25-13.27). The volume tolerance is converted once to integer tenths (`Math.round(volumeToleranceM3 * 10)`) for all comparisons. On a reload failure the previous valid config stays active and an `event_log` row is written.

```typescript
export interface SystemConfig {
  callSigns: Record<string, { vehicleClass: string; nominalTons?: number }>;           // 13.1, 13.21
  vehicleClasses: Record<string, { kind: "DUMP" | "READY_MIX"; nominalTons: number; minTons?: number; maxTons?: number }>;
  sites: Record<SiteCode, { name: string; lat: number; lon: number }>;                 // 13.7: TAPANA_QTZ, MARACAS_LMS, BLOCK_PLANT, CONCRETE_PLANT_1..5
  loadingSites: Record<"TAPANA_QTZ" | "MARACAS_LMS", { freeMinutes: number; ratePerMinuteTTD: number }>;  // 13.2
  lowStockTons: Record<PlantCode, { QUARTZITE: number; LIMESTONE: number }>;           // 13.3
  hydration: { maxConcreteAgeMin: number; warningThresholdMin: number };               // 13.4 (default warning 30)
  db: { poolSize: number; retryMaxAttempts: number; retryInitialDelayMs: number; retryMaxDelayMs: number };  // 13.8
  transport: {
    reachabilityTimeoutMs: number;      // 13.11 default 2000
    internetSendTimeoutMs: number;      // 13.12 default 5000
    backendBaseUrl: string;             // 13.13
    autoResendOutbox: boolean;          // 13.14 default false
  };
  beacon: {
    movingIntervalSec: number;          // 13.15 default 60
    stationaryIntervalSec: number;      // 300
    stationarySpeedKmh: number;         // 5
    vhfFloorSec: number;                // 13.16 default 120
    maxJitterSec: number;               // 13.17 default 15
    cadQuietPeriodMs: number;           // 13.17, 13.24 default 2000, also used by Transmit Station and ACK
    staleAgeSec: number;                // 13.18 default 120
    maxGpsFixAgeSec: number;            // 13.18 default 30
    noContactTimeoutSec: number;        // 13.19 default 600
    positionRetentionDays: number;      // 13.20 default 30
  };
  tickets: {
    retryIntervalSec: number;           // 13.22 default 60
    maxAttempts: number;                // 5
    notesMaxBytes: number;              // 120, at most 255
    fragmentSizeBytes: number;          // 100, range 16..248
    maxDownlinkBackoffMs: number;       // 13.23 default 5000
    reassemblyTimeoutSec: number;       // 600
    pollIntervalSec: number;            // 15
    maxVolumeM3: number;                // 12.0
  };
  pour: {
    volumeToleranceM3: number;          // 13.25 default 0.5, used by Pour Complete Screen, agent, correction validation
    siteFreeMinutes: number;            // 13.27 default 30
    siteRatePerMinuteTTD: number;       // 13.27
    returnReasons: { code: number; name: string; label: string }[];   // 13.26 default 0x01..0x06; 0x00 NONE is reserved, never listed
  };
  server: { radioBufferMaxFrames: number; operationalDayOffsetMinutes: number };       // design additions: 5000, -240
  ui: {                                                                                 // Req 45.4, 48.3
    sunriseLocal: string;               // "HH:mm" America/Port_of_Spain, default "06:00"
    sunsetLocal: string;                // default "18:30"
    ambientLux: { toNightBelow: number; toDayAbove: number; holdSec: number };          // defaults 10, 50, 5
    statusLabels: Record<"LOADED" | "EN_ROUTE" | "DUMPED_AT_HOPPER" | "RETURNING" | "ARRIVED_ON_SITE" | "POUR_STARTED" | "POUR_COMPLETE" | "RETURNED_TO_PLANT", string>;
  };
}
```

**Server hot reload (Req 13.6):** `ConfigProvider` watches the file with `fs.watch`, debounces 250 ms, re-imports the module with a cache-busting query, validates, and swaps the in-memory object atomically. The agent calls `provider.get()` per frame.

**Client copy:** the Driver App needs sites, tonnage bounds, nominal tonnage, the Vehicle Class kind of each call sign (for the button set), the transport and beacon settings, the ticket settings, and the Volume Tolerance and return reason list (`pour.volumeToleranceM3`, `pour.returnReasons`) while offline. The Site Free Time and rate are server-side only and are not part of the public subset. `GET /api/config` returns a public subset (no secrets exist in the file). The client caches it in IndexedDB at each online start and falls back to the copy bundled at build time.

---

## REST API

All bodies are JSON unless noted. Every endpoint that touches MySQL returns 503 when it is unavailable.

| Method and path | Purpose | Success | Errors | Req |
|---|---|---|---|---|
| `POST /api/frames` | Ingest one frame (`application/octet-stream`, raw bytes). Channel recorded as `INTERNET`. | 200 `{status:"accepted"\|"duplicate", frameId}` | 400 bad CRC, version, status, payload, `0xC0`, unknown call sign. 503 DB down | 14.14-14.16, 16.10, 19.4, 20.1, 20.4-20.9, 27.8, 32.12 |
| `POST /api/frames/radio` | Ingest a frame decoded by the dashboard. Channel recorded as `RADIO`. | 200 as above, 202 `{buffered:true}` when buffered | 400 as above | 6.9, 14.17, 27.9 |
| `GET /api/health` | Server and DB status. | 200 `{server:"ok", db:"ok"\|"unavailable"}` | none | 14.19, 14.20, 20.2, 20.3 |
| `GET /api/fleet` | Fleet snapshot with last-seen and `noContact`. | 200 | 503 | 21.1, 28.11 |
| `GET /api/frames?limit&offset` | Frames, timestamp descending, with Frame ID and Channel. | 200 | 400, 503 | 21.2, 21.3 |
| `GET /api/reports?from&to` | Demurrage events (loading and Site Demurrage), tonnage entries, Pour Records and Returned Concrete Records in the inclusive ISO 8601 UTC range. | 200 | 400, 503 | 21.4, 21.9 |
| `GET /api/inventory` | Level per aggregate per plant. | 200 | 503 | 21.5 |
| `GET /api/alerts` | Low-stock, hydration, Tonnage Review and Volume Review alerts with acknowledgement state. | 200 | 503 | 21.6 |
| `POST /api/alerts/{id}/ack` | Acknowledge an alert. | 200 | 404, 503 | 8.5 |
| `GET /api/positions?callSign&from&to&limit&offset` | Position history, timestamp descending. | 200 | 400, 503 | 28.10, 28.12 |
| `POST /api/tonnage/{id}/corrections` | Body `{correctionId, newTonnage, dispatcher}`. | 200 updated entry | 400, 404, 409 (`correctionId` used on another entry), 503 | 30.14, 30.16 |
| `GET /api/tonnage/{id}/audit` | Audit entries, ascending time. | 200 | 404, 503 | 30.15 |
| `POST /api/tickets` | Create ticket (revision 1). | 201 | 400, 409 (ID in use), 503 | 34.1 |
| `GET /api/tickets?status&callSign&from&to&limit&offset` | Latest revision of each ticket, batch time descending, with ordered volume, Volume Poured, Volume Returned and Return Reason Code when a Pour Record exists. | 200 | 400, 503 | 34.4, 34.5 |
| `GET /api/tickets/{ticketId}` | Latest revision, history, attempts, and the Pour Record when one exists. | 200 | 404, 503 | 34.6 |
| `PUT /api/tickets/{ticketId}` | Update, new revision. | 200 | 400, 404, 409, 503 | 34.2 |
| `POST /api/tickets/{ticketId}/cancel` | Cancel, new revision. | 200 | 404, 409, 503 | 34.3 |
| `POST /api/tickets/{ticketId}/resend` | Resend an `UNDELIVERED` ticket. | 202 | 404, 409, 503 | 34.7 |
| `PATCH /api/tickets/{ticketId}/status` | Body `{status:"ARRIVED/POURING"\|"COMPLETED"}`. | 200 | 400, 404, 409, 503 | 34.8 |
| `GET /api/tickets/stream?callSign` | SSE of latest revisions in `PENDING` or `UNDELIVERED`, then new ones. | 200 `text/event-stream` | 400 | 32.3 |
| `GET /api/tickets/pending?callSign` | Same set as one JSON response. Records Driver Presence. | 200 | 400, 503 | 32.4 |
| `GET /api/pours?callSign&ticketId&from&to&limit&offset` | Pour Records by pour complete time descending. `from` and `to` are inclusive ISO 8601 UTC bounds on the pour complete time. | 200 | 400, 503 | 40.1, 40.8, 40.10 |
| `GET /api/pours/{ticketId}` | One Pour Record with ordered, poured and returned volumes, reason, signee, arrival, pour start, pour complete, On-Site Wait, Pour Duration and corrected indicator. | 200 | 404, 503 | 40.2, 40.9, 40.10 |
| `GET /api/pours/{ticketId}/audit` | Volume Audit Entries, ascending time. | 200 | 404, 503 | 40.3, 40.9, 40.10 |
| `POST /api/pours/{ticketId}/corrections` | Body `{correctionId, newPoured, newReturned, reasonCode?, dispatcher}` in m³ with one decimal. | 200 updated Pour Record | 400 (Req 38.6), 404 unknown ticket, 409 (`correctionId` used on another ticket), 503 | 40.4, 40.8, 40.9, 38.2-38.7 |
| `GET /api/returned-concrete?disposition&plant&from&to&limit&offset` | Returned Concrete Records by return time descending. | 200 | 400, 503 | 40.5, 40.8, 40.10 |
| `PATCH /api/returned-concrete/{id}/disposition` | Body `{disposition:"REUSED"\|"WASTED"\|"CREDITED", dispatcher}`. | 200 updated record | 400, 404, 503 | 40.6, 37.5, 37.6, 40.9 |
| `GET /api/reports/volumes?from&to` | Sums of ordered, poured and returned volume per operational day and Batching Plant (with `UNASSIGNED`) and per operational day and customer name, with the total Site Demurrage charge. | 200 | 400, 503 | 40.7, 40.8, 40.10, 39.2, 39.3 |
| `GET /api/config` | Public configuration subset for the Driver App. | 200 | none | 13.13, 15.14 (design addition) |
| `GET /tiles/trinidad.pmtiles` | Self-hosted Vector Basemap file. Served by `server.ts` with `Accept-Ranges: bytes`, `206` for `Range` requests, and `Cache-Control: public, max-age=86400`. | 200, 206 | 416 | 47.1, 47.2 (design addition) |
| `GET /styleguide` | Style Guide page. Exists only when `NODE_ENV` is not `production`. | 200 (development) | 404 (production) | 50.10, 50.11 |
| `PUT /api/transmit-station` | Enable the calling dashboard client as the Transmit Station. | 200 | 400 | 32.8 (design addition) |
| `WS /ws`, `GET /api/events` | Sync (WebSocket, SSE fallback). | upgrade, stream | | 7.1-7.8 |

### Sync protocol

The first message is `snapshot {fleet, inventory, alerts, tickets, counts, hydration, tonnageToday, pours, returnedConcrete, volumeSummaryToday}`. After that the server sends:

| Message | Fires on |
|---|---|
| `frame {frame, channel}` | new status frame |
| `beacon {position, channel}` | new beacon |
| `ack {ticketId, revision, channel}` | Ticket ACK |
| `ticket {ticket}` | ticket created, updated, status or delivery state change |
| `tonnage {entry}`, `inventory {plant, aggregate, level}` | new haul, correction |
| `pour {pour, ticket}` | Pour Record created or changed by a `0xD0`-`0xD3` frame or a Volume Correction, with the updated ticket (Req 36.14, 38.9) |
| `returned {record}` | Returned Concrete Record created, volume changed, or Disposition set (Req 37.8, 38.9) |
| `demurrage {event}` | loading or Site Demurrage event created or updated |
| `alert {alert}` | alert created, acknowledged or resolved |
| `noContact {callSign, flag}` | sweep |
| `counts {…}` | any counted event |
| `notice {code, message}` | broadcast to every dashboard for `NO_TRANSMIT_STATION` and `NO_AUDIO_PERMISSION` (Req 32.9) |
| `tx.cmd` | to the Transmit Station only |

Clients send `decoder.discard {reason}`, `decoder.downlinkSeen {callSign, ticketId, revision, fragIndex, receivedAt?}`, `tx.done`, `tx.failed` and `station.state {audioGranted}`. `decoder.downlinkSeen` reports a decoded `0xC0` frame. The server validates it strictly (no raw frame bytes), writes a `DOWNLINK_SEEN` row to `event_log` best-effort, and never ingests the frame (Req 32.22). Any dashboard session may send it. Flood rule: an identical report is ignored for 30 s hub-wide, and each session is limited to 30 logged reports per 60 s. Broadcast goes out after commit and in parallel with the HTTP response, so it stays within 150 ms. Events carry the server-assigned Channel of first receipt (Req 7.8). A duplicate produces no event. Session counters are server-side counts since the process started, and they are included in the snapshot.

---

## Data Flows

**Status over internet:** driver taps → assemble (seq++, persist) → Outbox put → `navigator.onLine` → `GET /api/health` → `POST /api/frames` → 200 → Outbox remove → indicator `INTERNET`. Server: validate → transaction (frame, truck, agent) → commit → broadcast.

**Status over VHF fallback:** health fails, POST times out, network error or 5xx → `TxQueue` emits AFSK → indicator `VHF` → frame stays in the Outbox. The dashboard decodes → `POST /api/frames/radio` → same transaction path with Channel `RADIO`. If the same frame later reaches `/api/frames` from the Outbox (when re-send is on), it is a duplicate. It returns 200 and changes nothing.

**Ticket over VHF:** dispatcher saves ticket → revision stored → attempt 1 (no presence) → server builds N fragment frames → `tx.cmd` to the Transmit Station → carrier/quiet/backoff per frame → audio → driver `RxController` decodes → `Reassembler` → display once → ACK frame → Transport Selector (internet, else VHF with CAD) → server ingests `0xC1` → `DELIVERED`, `ACKNOWLEDGED`, retries cancelled.

**Ticket over internet:** attempt 1 with presence → SSE push (or next poll) → display → ACK over internet. With no ACK within the retry interval, attempt 2 goes over VHF.

**Pour complete over either transport:** driver taps `POUR_COMPLETE` → Pour Complete Screen (prefilled with the ticket volume, returned `0.0`) → one tap on confirm → entry written to IndexedDB, Active Ticket cleared, Last Poured Ticket set → `0xD2` frame assembled (GPS, seq++) → Outbox put → Transport Selector sends it over the internet or emits AFSK (identical bytes on both) → dashboard POSTs a decoded frame to `/api/frames/radio`, or the Driver App POSTs to `/api/frames` → one transaction: frame row, Pour Record merged, ticket moved to `COMPLETED` once, retries cleared, hydration countdown cancelled once, optional `VOLUME_REVIEW` alert, Returned Concrete Record created when volume returned is above zero and a return time exists, Site Demurrage upserted when the on-site wait is known → commit → `pour`, `ticket`, `returned`, `alert` events broadcast.

**Return to plant:** driver taps `RETURNED_TO_PLANT` → frame carries the Last Poured Ticket reference (or `0`/`0`) → Last Poured Ticket cleared after the frame goes to the Transport Selector → server records the return time and plant, then creates or updates the Returned Concrete Record in the same transaction → dispatcher sets the Disposition from the `ReturnedConcretePanel`.

**Volume correction:** dialog creates `correctionId` → `POST /api/pours/{ticketId}/corrections` → transaction: lock the ticket and the Pour Record, check the Correction ID, update the volumes once, write the `volume_audit` row, sync the Returned Concrete Record, resolve the Volume Review alert → commit → broadcast `pour` and `returned`.

**Tonnage correction:** dialog creates `correctionId` → `POST /api/tonnage/{id}/corrections` → transaction: lock entry, apply delta once, audit row → commit → broadcast entry and inventory.

---

## Error Handling

| Condition | Behaviour | Req |
|---|---|---|
| AudioWorklet init fails | Driver App shows audio subsystem error, transmission disabled | 1.6 |
| Dashboard mic denied | Permission error and prompt to grant | 2.6 |
| Driver mic denied | Persistent VHF-receive-off banner, one-tap retry, all else continues | 33.3 |
| Decoder CRC/version/status/payload failure | Frame dropped, `CORRUPT_FRAME` event logged, discard counter incremented, fleet state unchanged | 2.4, 6.5, 3.13, 3.14, 3.17, 3.25 |
| Geolocation error or timeout | Frame sent with lat/lon `0.0` and a "no GPS fix" indicator | 5.4 |
| Beacon due with a stale fix | Skip, retry next interval | 24.2 |
| Reachability failure, network error, send timeout, 5xx incl. 503 | Fall back to VHF, frame stays in Outbox | 16.5, 16.7-16.9, 14.16 |
| Ingest 400 (CRC, version, status, payload, `0xC0`, unknown call sign) | State unchanged, Driver App drops the frame from the Outbox and does not use VHF | 20.5, 20.6, 3.26 |
| Ingest `LOADED` with out-of-bounds tonnage | 200, status recorded, haul `ESTIMATED`, Tonnage Review Alert | 30.1, 30.2, 30.17 |
| Duplicate Frame ID | 200, no state change, stored Channel unchanged | 19.3, 19.4 |
| MySQL unavailable on ingest | 503 for internet frames. Radio frames go to the Radio Frame Buffer, then flush in order | 14.15, 14.17, 14.18 |
| Transaction write failure | Roll back everything. Return 503 for connection errors and 500 otherwise | 14.9 |
| Deadlock | Retry the transaction up to 3 times | 14.9 |
| Query parameter missing, malformed or `from` later than `to` | 400 naming the field | 21.7, 28.12, 34.9 |
| Ticket field violation | 400 naming the field | 31.2 |
| Illegal ticket transition, revision 255, duplicate ticket ID | 409, ticket unchanged | 31.11, 34.10 |
| Unknown ticket or tonnage entry | 404 | 30.16, 34.10 |
| Correction with the same `correctionId` on the same entry | 200 with the first result, nothing changes | 30.7 |
| Correction with a `correctionId` first used on another tonnage entry | 409, state unchanged | 30.19 |
| Correction invalid (bounds, dispatcher name) | 400, state unchanged | 30.9 |
| No Transmit Station or no audio permission when a VHF attempt is due | Attempt recorded `FAILED_NO_STATION`, counted toward the maximum, dashboard notice | 32.9 |
| Ticket ACK with lower revision, unknown ID, or wrong call sign | Ticket unchanged, `ACK_REJECTED` event logged | 32.14 |
| All attempts used without ACK | `UNDELIVERED`, prominent alert, resend available | 32.16, 31.13 |
| Ticket Downlink Frame decoded on the dashboard | Reported over the WebSocket (`decoder.downlinkSeen`) and logged as `DOWNLINK_SEEN`, not ingested, fleet unchanged | 32.22 |
| WebSocket/SSE disconnect | Disconnected indicator, reconnect every 5 s | 7.4 |
| Config reload invalid | Previous config kept, `event_log` entry | 13.5, 13.21 |
| Wake Lock unavailable or rejected | Warning that the screen may lock and beaconing may stop | 24.6 |
| `0xD0`-`0xD3` frame with a payload that does not match its layout (length, signee length over 32, invalid UTF-8) | Decoder drops it and counts a discard. Ingest returns 400 with state unchanged | 3.33 |
| `POUR_COMPLETE` with volumes over tolerance, unknown or zero Ticket ID, cancelled ticket, or missing or unlisted return reason | 200. Frame stored, volumes recorded, Volume Review Alert raised, hydration cancelled | 36.4, 36.6 |
| `POUR_COMPLETE` for a ticket that already has a pour complete time, with an equal or earlier frame timestamp | Frame row stored, Pour Record unchanged | 36.12 |
| `POUR_COMPLETE` re-entry with a later timestamp | Values replaced, Volume Audit Entry written when poured, returned or reason changes, no second status change or hydration cancel | 36.11 |
| `ARRIVED_ON_SITE`, `POUR_STARTED` or `POUR_COMPLETE` for a `COMPLETED` or `CANCELLED` ticket | Times and volumes recorded, Ticket Status unchanged | 36.5 |
| `0xD0`-`0xD3` frame with Ticket ID `0` | Frame stored and last status set. No Pour Record is created (`0xD2` also raises a Volume Review Alert and cancels hydration) | 3.29, 36.6 |
| Driver confirms `POUR_COMPLETE` with an invalid entry | Screen stays open with a message, nothing transmitted | 35.10 |
| Driver taps `POUR_COMPLETE` with no ticket and no persisted entry | Notice that dispatch will enter the volumes, confirm sends a ticket `0` frame | 35.15 |
| Volume Correction invalid (negative, not a multiple of 0.1, over tolerance, bad reason, bad dispatcher name) | 400 naming the field, state unchanged | 38.6 |
| Volume Correction with a repeated `correctionId` | 200 with the first result, nothing changes. A `correctionId` used on another ticket returns 409 | 38.4 |
| Volume Correction equal to the current values | 200, no audit entry | 38.5 |
| Volume Correction for a ticket with no Pour Record | Record created with the submitted values and an audit entry with empty old values, Ticket Status unchanged | 38.7 |
| Disposition not `REUSED`, `WASTED` or `CREDITED`, or dispatcher name empty or over 64 characters | 400, record unchanged | 37.6 |
| Pour, returned-concrete or volume-report endpoint with a missing or malformed parameter, or `from` after `to` | 400 naming the field | 40.8 |
| Unknown ticket, Pour Record or Returned Concrete Record on the endpoints of Req 40 | 404 | 40.9 |
| MySQL unavailable on any endpoint of Req 40 | 503 | 40.10 |

---

## Directory Structure

```
server.ts                          # custom Node server
drizzle.config.ts
drizzle/                           # drizzle-kit migrations
config/system-config.ts            # typed SystemConfig (no credentials)
src/
  protocol/                        # types.ts, constants.ts, crc16.ts, frame.ts (encode/parse), frame-id.ts,
                                   # loaded-payload.ts, beacon-payload.ts, pour-payload.ts, ticket-ref-payload.ts, return-reasons.ts,
                                   # ticket-body.ts, fragment.ts, reassembler.ts
  modem/                           # modulator.ts, demodulator.ts, nrzi-hdlc.ts, channel-activity.ts,
                                   # afsk-encoder.worklet.ts, afsk-decoder.worklet.ts, modem-host.ts
  geo/                             # haversine.ts, deeplink.ts
  server/
    container.ts                   # services on globalThis
    config-provider.ts
    db/                            # pool.ts, retry.ts, migrate.ts, schema.ts, drizzle-repo.ts, memory-repo.ts
    ingest/                        # ingest-service.ts, radio-buffer.ts
    agent/                         # crew-agent.ts, inventory.ts, demurrage.ts, site-demurrage.ts, hydration.ts, corrections.ts,
                                   # pour-tracking.ts, returned-concrete.ts, volume-corrections.ts, alerts.ts
    reports/                       # volume-report.ts, operational-day.ts
    tickets/                       # ticket-service.ts, ticket-validation.ts, downlink-sender.ts, presence.ts
    sync/                          # sync-hub.ts, messages.ts
    scheduler.ts
  driver/                          # session-store.ts, frame-assembler.ts, transport-selector.ts, outbox.ts,
                                   # tx-queue.ts, beacon-scheduler.ts, ticket-receiver.ts, rx-controller.ts,
                                   # geo-service.ts, directions.ts, haul-validation.ts, button-set.ts, pour-validation.ts,
                                   # pour-entry-store.ts, ticket-ref-store.ts, ui/
  dashboard/                       # sync-client.ts, radio-receiver.ts, transmit-station.ts, fleet-state.ts, ui/
  design/                          # single source of visual values (Req 41)
    tokens.ts                      # palette, themes, type, space, radius, elevation, motion, status map, contrast helpers
    status.ts                      # LOAD_STATUS_VISUALS, SEVERITY_VISUALS, DELIVERY_VISUALS (colour token, icon, label)
    tokens.css                     # GENERATED by scripts/build-tokens.ts, committed, checked in CI
    fonts.ts                       # next/font/local declarations for IBM Plex Sans and IBM Plex Mono
    global.css                     # reset, [data-theme] blocks use tokens.css, focus ring, reduced-motion rule
  ui/                              # shared custom components, each with a CSS Module
    primitives/                    # Radix wrappers: dialog.tsx, menu.tsx, tabs.tsx, select.tsx, tooltip.tsx, toggle.tsx, scroll-area.tsx
    StatusButton/ StatusBadge/ StatusLamp/ SeverityBadge/ DataTable/ AlertArea/ AlertRow/ Panel/ PanelState/
    Keypad/ TicketCard/ TruckMarker/ SiteMarker/ IndicatorStrip/ ThemeToggle/ ShortcutHelp/ Field/ Button/
    icons/                         # registry.ts (allowlist), Icon.tsx, custom/ (dump-truck, mixer-truck, quarry, hopper, silo, status-*.tsx)
  map/                             # map-style.ts (token-driven MapLibre style), pmtiles-protocol.ts, markers.ts
  copy/                            # terms.ts (status labels, units, messages), format.ts (units, 24-hour time)
  app/
    driver/page.tsx
    dashboard/page.tsx
    styleguide/page.tsx            # development only, 404 in production
    api/                           # route.ts files for the REST table
public/
  tiles/                           # trinidad.pmtiles (not in git, built by the scripts/fetch-tiles.ts procedure)
  map/                             # glyphs/ (SDF .pbf ranges), style-dark.json, style-light.json (generated)
assets/fonts/                      # IBM Plex .woff2 files and OFL licence texts
scripts/
  build-tokens.ts                  # tokens.ts -> src/design/tokens.css
  build-map-style.ts               # tokens -> public/map-style.json
docs/ui-review-checklist.md        # UI Review Checklist (Req 50.1)
lint/
  eslint-plugin-ghostlink/         # no-raw-visuals, no-emoji, no-placeholder-copy, icon-registry-only, tabular-numbers
  stylelint-plugin-ghostlink.js    # token-only values, banned properties
.stylelintrc.json  eslint.config.mjs
tests/
  protocol/ modem/ geo/ server/ driver/ dashboard/ integration/
  design/                          # token contrast, status map and scale property tests
  e2e/                             # Playwright: a11y.spec.ts, visual.spec.ts, layout.spec.ts, offline.spec.ts, styleguide.spec.ts
    __screenshots__/               # approved baselines
vitest.config.ts  playwright.config.ts
```

---

## Testing Strategy

**Tooling:** Vitest and fast-check, TypeScript, run by `npm test` (`vitest --run`) (Req 12.5). Property tests use at least 100 runs (`numRuns: 100`, 500 for the CRC and modem round trips). Each property test carries the tag `Feature: radio-kiro, Property N: <title>`.

**Property tests** (the Correctness Properties section) cover the pure modules: protocol, modem classes, geo, scheduler `step`, transport selector with injected fetch and clock, outbox, reassembler, ticket validation and state machine, sender state machine with a fake clock, agent rules over `InMemoryRepo`, and ingest idempotence.

**Modem tests in Node:** `AfskModulator` and `AfskDemodulator` are plain classes, so tests render samples into `Float32Array` at 44.1 kHz and 48 kHz and feed them straight to the demodulator. Worklet wrappers are covered by a smoke test that mocks `AudioWorkletProcessor`.

**Unit and example tests:** call sign login, Haul Entry flow and prefill, Pour Complete Screen one-tap flow, override, reason buttons, no-ticket notice and persisted-entry prefill, button counts (4 and 7), Last Poured Ticket lifecycle, ticket reference `0`/`0`, dashboard status colours for the new statuses, Returned Concrete panel highlighting `PENDING`, Directions rendering and deep link URLs, indicator text, GPS status strings, Wake Lock fallback warning, dashboard colors, alerts acknowledgement, ticket form messages, cancellation notice, SSE/poll fallback, microphone denial banners, migrations present, and the CRC check value `0x29B1`.

**Integration tests** (need MySQL 8, run when `MYSQL_TEST_URL` is set, otherwise skipped): engine, charset and `DATETIME(3)` of every table, migrations apply on empty DB, unique `frame_id` and `ON DUPLICATE KEY` row counts, transaction rollback with a forced failure, correction concurrency with two parallel requests of one `correctionId`, privilege check that `tonnage_corrections` and `volume_audit` reject `UPDATE` and `DELETE`, unique indexes `uq_pour_ticket`, `uq_returned_ticket` and `uq_volume_correction_id` with parallel `POUR_COMPLETE` and `RETURNED_TO_PLANT` ingests of one ticket, parallel volume corrections with one `correctionId`, startup restore of timers and ticket retries, 503 and radio buffer flush order with the DB stopped and restarted, and WebSocket latency and 10 client fan-out. The `InMemoryRepo` and `DrizzleRepo` share one contract test suite.

**Statistical test:** 10 dB SNR frame error rate at most 1% (Req 2.7), seeded.

**UI testing (Req 41-50):** three layers, each with a different job.

| Layer | Tool | What it covers | Req |
|---|---|---|---|
| Property tests (Properties 56-64) | Vitest and fast-check in `tests/design/` | Contrast ratios of every token pair, status to colour, icon and label uniqueness, token value bounds, the token-only declaration predicate, generated CSS round trip, Driver layout budget, alert ordering, formatting, theme resolution | 6.3, 41.1, 41.3, 42.6, 42.7, 43.3, 44.2-44.5, 45.1, 45.2, 45.4, 45.8, 45.13, 45.14, 46.6, 46.7, 48.4, 48.5, 49.3 |
| Static gates | ESLint and Stylelint with the GhostLink plugins, in `npm run lint` | Raw colours, sizes, radii, shadows, gradients, `backdrop-filter`, emoji, placeholder copy, unregistered icons, raw font families | 41.3, 42.1-42.9, 43.2, 50.6, 50.7 |
| Browser tests | Playwright (Chromium) with `@axe-core/playwright`, in `tests/e2e/` | axe on every screen in every theme, visual regression, layout at 1920x1080 and 1366x768 and 360x640 in both orientations, no third-party requests, `/styleguide` 404 in production, keyboard paths, reduced motion, offline map | 42.10, 42.11, 43.1, 45.8, 46.1, 46.2, 47.1, 47.2, 49.2, 49.3, 49.5, 49.7, 50.3-50.5, 50.8-50.11 |

The remaining UI criteria describe how a screen looks or reads (for example restrained palette use, plain operational wording, hero-free layout, density). They are not universal properties of a function, so they are covered by the UI Review Checklist (`docs/ui-review-checklist.md`), axe-core runs and visual regression screenshots, and not by property tests.

**UI examples for Vitest and Playwright:** press feedback appears within 100 ms (fake timers and a Playwright timing check), the confirmation state names the status and the Transport Indicator, vibration is called once with 50 ms only when the setting is on, `ThemeController` picks the theme for given lux and time inputs (a table test), the theme toggle persists to localStorage, the dashboard theme persists per browser, the help overlay opens with `?`, each panel renders its empty, loading, error and offline state, an alert stays in the Alert Area until acknowledged, an alert addition updates a live region with the politeness of its severity, no tile request leaves the origin with the network blocked, and `/styleguide` returns 404 when `NODE_ENV=production`.

**Playwright setup:** `playwright.config.ts` defines projects `driver-day-portrait` (360x640), `driver-day-landscape` (640x360), `driver-night-portrait`, `driver-night-landscape`, `dash-dark-1920`, `dash-dark-1366`, `dash-light-1920` and `dash-light-1366`. Fonts load from the local server, the clock is fixed, animations are disabled for screenshots through `reducedMotion: "reduce"`, and the map uses a small fixture PMTiles file so baselines are stable. The screenshot threshold is `maxDiffPixelRatio: 0.002` per screen. A change above it fails the build until the baseline is reviewed and re-approved (Req 50.5).

**Generators:** valid frames (call sign `[A-Z0-9-]{1,8}`, any timestamp, any seq 0-65535, any route), LOADED payloads (tonnage 0-65535 tenths, scale ticket 0-16 characters), beacons (speed 0-255, heading 0-359, last status in `{0x00,0xA0..0xA3,0xD0..0xD3}`), ready-mix frames (ticket reference with any uint32 ID and uint8 revision, `POUR_COMPLETE` with volumes 0-65535 tenths, any reason byte 0-255, signee of 0-32 UTF-8 bytes built from multi-byte code points), tickets (UTF-8 names, notes within the configured maximum, volumes in 0.1 steps, Fragment Size 16-248). Haversine generators exclude points within 10 km of antipodal and latitudes beyond ±89.9°, where the initial bearing is numerically ill-conditioned.

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Frame round trip over bytes and AFSK audio

For any valid Dispatch Frame of any kind (status frame, `LOADED` with any Net Tonnage from 0.0 to 6553.5 t in 0.1 t steps and a Scale Ticket Number of 0 through 16 permitted characters, Position Beacon with any position, speed, heading, last status from `0x00`, `0xA0`-`0xA3` or `0xD0`-`0xD3`, and route, Ticket ACK, Ticket Downlink fragment, ready-mix status frame `0xD0`, `0xD1`, `0xD3` with any Ticket ID and revision, `POUR_COMPLETE` `0xD2`), encoding to bytes and parsing, and encoding to AFSK audio and decoding (at 44.1 kHz and 48 kHz), each recover the original frame with zero field differences, including the payload-level fields (tonnage, scale ticket, beacon fields), and an identical Frame ID.

**Validates: Requirements 1.2, 1.3, 1.5, 2.2, 2.3, 3.1, 3.9, 3.11, 3.12, 3.15, 3.19, 3.20, 3.24, 3.27, 3.28, 3.29, 3.32, 3.34, 12.1, 12.9, 12.12, 12.18, 22.5, 29.7**

### Property 2: Frame ID derives from header fields only

For any call sign, Sequence Number and timestamp, the Frame ID computed from the original fields equals the Frame ID derived from the encoded bytes, and two frames that differ only in payload, route or coordinates have the same Frame ID.

**Validates: Requirements 3.9, 3.27, 12.9, 19.1**

### Property 3: CRC-16 detects any single-byte difference

For any valid Dispatch Frame and any single byte position and any different byte value at that position, the CRC-16/CCITT-FALSE of the changed frame body differs from that of the original. (A 16-bit CRC cannot differ for every pair of arbitrary different frames, so the property is stated for pairs that differ in one byte, which CRC-16 guarantees to detect.)

**Validates: Requirements 3.5, 12.2**

### Property 4: Corrupted frames are rejected by the decoder

For any valid Dispatch Frame and any single-byte corruption of its bytes (payload, header or CRC), parsing the corrupted bytes returns a rejection, and decoding the AFSK audio of the corrupted bytes emits no frame.

**Validates: Requirements 2.4, 3.6, 12.4**

### Property 5: Encoder output is amplitude bounded

For any valid Dispatch Frame and any supported sample rate, every sample produced by the AFSK Encoder has an absolute amplitude of at most 1.0, and the tone phase is continuous (the sample-to-sample step never exceeds the maximum step of the higher tone).

**Validates: Requirements 1.3, 12.3**

### Property 6: Haversine distance is a metric

For any two valid latitude/longitude pairs, the Haversine distance is non-negative, equals zero for identical points, is symmetric when the points are swapped, and does not exceed 20,015 km.

**Validates: Requirements 12.6, 15.9**

### Property 7: Bearing leads to the destination

For any two valid latitude/longitude pairs (excluding near-antipodal and polar-extreme points), the initial bearing lies in `[0, 360)`, and travelling the returned distance along the returned bearing from the first point arrives within 1 m of the second point.

**Validates: Requirements 12.7, 15.8, 15.9**

### Property 8: Ingest is idempotent across channels and orders

For any valid Dispatch Frame or Position Beacon, submitting the same Frame ID any number of times over the `INTERNET` Channel, the `RADIO` Channel, or both in any order results in exactly one stored row (a frames row, or a positions row for a beacon), exactly one set of Kiro Crew Agent state changes, a stored Channel equal to the Channel of the first receipt, one count in the per-Channel counters, and HTTP 200 for every submission.

**Validates: Requirements 6.7, 6.8, 7.6, 12.8, 12.10, 12.15, 14.7, 19.2, 19.3, 19.4, 19.5, 27.6, 28.3**

### Property 9: Ingest accepts a frame if and only if its CRC is valid

For any frame whose fields conform to Requirement 3, the Ingest Endpoint accepts the frame if and only if its CRC-16 checksum is valid and its version is `0x02`. Any single-byte corruption returns HTTP 400 and leaves all stored state unchanged. Any frame with status `0xC0` or a status code outside `0xA0`-`0xA3`, `0xB0`, `0xC1`, `0xD0`-`0xD3` returns HTTP 400, and so does any `0xD0`-`0xD3` frame whose payload does not match its layout (`0xD0`, `0xD1`, `0xD3` not exactly 5 bytes, `0xD2` with length other than 11 plus N, N above 32, or an invalid UTF-8 signee). The AFSK Decoder rejects the same malformed `0xD0`-`0xD3` frames and, unlike ingest, accepts a well-formed `0xC0`.

**Validates: Requirements 3.13, 3.14, 3.17, 3.25, 3.26, 3.33, 12.11, 20.4, 20.5, 20.6**

### Property 10: Beacons and Ticket ACKs do not change operational state

For any sequence of Position Beacons and Ticket ACK Frames processed by the Kiro Crew Agent, inventory, demurrage events, tonnage log, hydration timers, alerts and each truck's most recent load status are identical to their state before the sequence.

**Validates: Requirements 12.14, 27.2, 27.3, 32.20**

### Property 11: Beacon scheduler protects the VHF channel

For any sequence of beacon due times, Status Transmission events, speed samples and configuration values, the Beacon Scheduler starts consecutive VHF Position Beacon transmissions at least the VHF Beacon Floor apart, starts no Position Beacon while a Status Transmission is in progress, never delays a Status Transmission because of a Position Beacon, applies a Beacon Jitter between 0 and the configured maximum when no Channel Activity Detector is available, starts no VHF beacon before the quiet period when a detector is available, and applies no floor, detector check or jitter to beacons sent over the internet.

**Validates: Requirements 12.13, 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.9**

### Property 12: Beacon interval follows speed

For any speed sample (including unavailable) and any configured intervals, the Beacon Scheduler assembles the next beacon after the Stationary Beacon Interval when the speed is below the Stationary Speed Threshold, and after the Moving Beacon Interval when the speed is at or above it or unavailable.

**Validates: Requirements 22.2, 22.3, 22.4**

### Property 13: Pending beacon slot holds at most one fresh beacon

For any sequence of Position Beacons, delivery results and clock times, the Driver App holds at most one undelivered Position Beacon, it is the most recently assembled one, and it is never older than the Stale Beacon Age.

**Validates: Requirements 12.16, 26.1, 26.2, 26.3, 26.4, 26.5, 26.7**

### Property 14: No-contact flag matches elapsed time

For any set of last-received timestamps and any current time, a truck is flagged `NO CONTACT` if and only if the elapsed time since its most recent frame or Position Beacon exceeds the No-Contact Timeout, and a newly received frame clears the flag.

**Validates: Requirements 12.17, 28.8, 28.9**

### Property 15: Out-of-order beacons never move the current position

For any set of beacons for one call sign received in any order, the stored position rows include every beacon exactly once, and the truck's current position equals the position of the beacon with the latest frame timestamp.

**Validates: Requirements 27.7, 28.1**

### Property 16: Entered tonnage drives inventory and the haul log

For any dump truck `LOADED` frame carrying a Net Tonnage within the Tonnage Bounds, followed by a linked `DUMPED_AT_HOPPER` frame, the Kiro Crew Agent increments the destination plant inventory of the aggregate matching the source code by exactly the entered Net Tonnage, creates one tonnage log entry with that tonnage, the scale ticket number and the Tonnage Source `ENTERED`, regardless of the configured nominal tonnage. The cumulative per source-destination tonnage equals the sum of the entries.

**Validates: Requirements 8.1, 8.2, 10.1, 10.2, 10.3, 10.7, 12.19**

### Property 17: Missing tonnage falls back to nominal and is marked estimated

For any `DUMPED_AT_HOPPER` frame from a dump truck with no Linked LOADED Frame carrying a Net Tonnage (no `LOADED` frame, an empty-payload `LOADED` frame, or an already consumed `LOADED` frame), the Kiro Crew Agent increments the inventory by exactly the configured nominal tonnage and records the tonnage log entry with the Tonnage Source `ESTIMATED`. The estimated portion of the cumulative tonnage equals the sum of the `ESTIMATED` entries.

**Validates: Requirements 8.1, 10.1, 10.6, 10.7, 12.20**

### Property 18: Out-of-bounds LOADED tonnage is accepted and flagged

For any call sign, any Vehicle Class bounds and any `LOADED` frame whose Net Tonnage is a multiple of 0.1 t outside the bounds, the Ingest Endpoint returns HTTP 200, stores the frame, records the load status, starts the demurrage timer, raises exactly one Tonnage Review Alert for the frame, and the linked `DUMPED_AT_HOPPER` records the nominal tonnage with the Tonnage Source `ESTIMATED` and links the alert to the tonnage log entry. A value inside the bounds raises no alert.

**Validates: Requirements 30.1, 30.2, 30.17, 30.18**

### Property 19: Haul entry validation accepts exactly the valid values

For any candidate Net Tonnage and any Tonnage Bounds, the Driver App entry validation accepts the value if and only if it is a multiple of 0.1 t and lies within the Tonnage Bounds, inclusive, and for any candidate Scale Ticket Number it accepts the value if and only if it has 0 through 16 characters from letters, digits and hyphen. For any valid `LOADED` frame, the Ingest Endpoint accepts the frame and never returns HTTP 400 because of the tonnage value.

**Validates: Requirements 12.22, 29.5, 29.10, 29.11**

### Property 20: Tonnage correction applies its delta exactly once

For any tonnage log entry, any valid new tonnage within the Tonnage Bounds, and any number of repeated submissions of the same Tonnage Correction (same Correction ID, in sequence or concurrently), the plant inventory changes by exactly the new tonnage minus the old tonnage once, the entry shows the new tonnage with the Tonnage Source `ENTERED` and the corrected indicator, and exactly one Tonnage Audit Entry is stored. A correction to the current tonnage stores no audit entry and changes no inventory. A failure injected into any write rolls back all of the changes.

**Validates: Requirements 12.21, 30.5, 30.6, 30.7, 30.8, 30.10**

### Property 21: Correction validation

For any new tonnage and any dispatcher name, a Tonnage Correction is applied if and only if the new tonnage is within the Tonnage Bounds of the entry's Vehicle Class and is a multiple of 0.1 t, and the dispatcher name has 1 through 64 characters. Otherwise the REST API returns HTTP 400 and leaves all state unchanged.

**Validates: Requirements 30.4, 30.9**

### Property 22: Demurrage charge arithmetic

For any loading timestamp, departure timestamp, free-time allowance and rate, the Kiro Crew Agent emits a demurrage event if and only if the wait exceeds the allowance, and the charge equals the excess whole minutes (rounded up) multiplied by the rate. A repeated `EN_ROUTE` frame without a new `LOADED` frame emits no further event.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4**

### Property 23: Hydration expiry derives from the batch time or the load time

For any ready-mix `LOADED` time, set of tickets and configuration, the hydration expiry equals the latest qualifying ticket batch time plus the maximum concrete age, or the `LOADED` time plus the maximum concrete age when no ticket qualifies. An expiry event is emitted at once if the computed expiry is not after the processing time, and a warning event is emitted at once if the remaining time is above zero and within the warning threshold. A `POUR_COMPLETE` frame for the call sign cancels the timer, and a `DUMPED_AT_HOPPER` frame from the call sign leaves the timer unchanged. A timer reaches expiry and writes its expiry event only when no `POUR_COMPLETE` frame was processed for the call sign before the expiry time.

**Validates: Requirements 11.1, 11.3, 11.4, 11.5, 11.8, 11.9, 36.4**

### Property 24: Low-stock alerting

For any sequence of inventory changes and any thresholds, a low-stock alert exists for a plant and aggregate type whenever the level is below the threshold after a change and no unacknowledged alert existed for that pair, with the plant code, aggregate, level and threshold recorded, and counters of quartzite and limestone never affect each other.

**Validates: Requirements 8.2, 8.3**

### Property 25: Transport selection

For any combination of `navigator.onLine`, reachability result and timing, and internet send result, the Transport Selector sends over the internet only when `navigator.onLine` is true and the reachability check succeeds within the timeout, treats the frame as delivered and does not use VHF if and only if the Ingest Endpoint responded with HTTP 200, and falls back to VHF for every other outcome (offline, failed check, network error, send timeout, 5xx).

**Validates: Requirements 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.11, 17.2**

### Property 26: Outbox retains frames until HTTP 200

For any sequence of frames (status frames, `LOADED` frames with a tonnage, `0xD0`-`0xD3` frames and Ticket ACK Frames, but not Position Beacons) and send results, a frame is removed from the Outbox if and only if the Ingest Endpoint answered HTTP 200 for it (including a duplicate), it remains after a VHF transmission, and with re-send enabled the Outbox is re-sent in ascending timestamp order.

**Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.7, 18.8, 18.9**

### Property 27: Ticket round trip through fragments, bytes and audio

For any valid Delivery Ticket revision (any call sign, customer name, job site name, site coordinates, mix design code, volume, batch time, notes, action and Fragment Size from 16 through 248), encoding the Ticket Body, splitting it into Ticket Downlink Frames whose fragments concatenate to the body, delivering the frames in any order with any repeated frames, and decoding the bytes, and doing the same through AFSK audio, each reassemble a Ticket Body equal to the original and a parsed ticket equal to the original.

**Validates: Requirements 3.21, 3.22, 3.23, 12.23, 32.6**

### Property 28: Foreign and non-ticket frames are ignored

For any Ticket Downlink Frame addressed to a call sign different from the Driver App's stored call sign, and for any frame that is not a Ticket Downlink Frame, the Ticket Receiver displays no ticket, stores no ticket and no partial body, and sends no Ticket ACK Frame.

**Validates: Requirements 12.24, 33.6**

### Property 29: A ticket revision is displayed once and the highest revision is kept

For any set of Ticket Revisions of one Ticket ID received in any order and with any repeats over the internet, VHF or both, the Driver App displays each accepted Ticket Revision once, retains and shows as Active Ticket the revision with the highest Ticket Revision number, never displays or acknowledges a revision lower than the highest held, and sends an ACK for a repeated receipt of an already displayed revision.

**Validates: Requirements 12.25, 12.27, 33.10, 33.11, 33.12**

### Property 30: Reassembly discards inconsistent partials

For any sequence of fragments, a partial body is discarded when a fragment carries a different fragment count, when a higher revision of the same Ticket ID arrives, or when it has been held longer than the reassembly timeout, and a body is completed if and only if every index from 0 through the fragment count minus 1 was received for one Ticket ID and revision.

**Validates: Requirements 3.23, 33.7, 33.8, 33.9**

### Property 31: Ticket delivery retry and ACK state machine

For any retry interval, maximum attempts, and Ticket ACK Frame arrival time (or none), the Ticket Downlink Sender starts no Ticket Delivery Attempt after the ACK arrives, starts no more than the maximum attempts, cancels retries of earlier revisions when a new revision is stored, sets `DELIVERED` on an ACK for the latest revision (including from `UNDELIVERED`), leaves the ticket unchanged for an ACK with a lower revision, unknown ID or wrong call sign, and sets `UNDELIVERED` if and only if the maximum attempts are used without an ACK within the retry interval after the last attempt.

**Validates: Requirements 12.26, 31.14, 32.13, 32.14, 32.15, 32.16, 32.17, 32.18**

### Property 32: Ticket transport choice

For any Driver Presence and attempt history, a Ticket Delivery Attempt goes over the internet if and only if the call sign has Driver Presence and the previous attempt was not an internet attempt without an ACK, and goes over VHF otherwise. A VHF attempt with no enabled Transmit Station or no audio permission is recorded as failed and counts toward the maximum.

**Validates: Requirements 32.2, 32.5, 32.9**

### Property 33: Transmit Station channel courtesy

For any sequence of channel activity events, the Transmit Station starts no Ticket Downlink Frame transmission while activity is present or within the quiet period of the end of the activity, applies a backoff between 0 and the configured maximum before each frame, and restarts the wait from the end of any activity detected during the backoff.

**Validates: Requirements 32.10, 32.11, 13.24**

### Property 34: Ticket validation and lifecycle

For any ticket input, creation or update is accepted if and only if every field satisfies the constraints of Requirement 31 criterion 2 (including an optional Batching Plant that is one of `CONCRETE_PLANT_1` through `CONCRETE_PLANT_5`), and for any ticket status and requested dispatcher action, the transition is applied if and only if it is permitted by the lifecycle table (`ARRIVED/POURING` from `SENT` or `ACKNOWLEDGED`, `COMPLETED` from `SENT`, `ACKNOWLEDGED` or `ARRIVED/POURING`, and `COMPLETED` on `COMPLETED` returns success with the ticket unchanged), with every other request (including an update at revision 255) rejected with HTTP 409 and the ticket unchanged. Each accepted update or cancellation increments the revision by exactly 1.

**Validates: Requirements 31.1, 31.2, 31.4, 31.5, 31.6, 31.7, 31.8, 31.9, 31.10, 31.11, 34.8, 34.9, 34.10**

### Property 35: Ticket ACK assembly

For any displayed Ticket Revision, the Driver App assembles a Ticket ACK Frame carrying the stored call sign, a payload equal to the Ticket ID and Ticket Revision, the next Sequence Number (persisted), and a valid CRC, without driver input, and applies the VHF channel rules without the VHF Beacon Floor when the VHF Transport is used.

**Validates: Requirements 33.13, 33.14, 33.19, 3.24**

### Property 36: Sequence numbers are unique per call sign

For any sequence of assembled status frames (including `0xD0`-`0xD3` frames and re-sent `POUR_COMPLETE` frames), beacons and ACKs for one call sign, including across an application restart, the Sequence Number increases by 1 per frame modulo 65536 with no repeat within 65536 frames.

**Validates: Requirements 3.12, 3.32, 5.9, 22.6, 33.14, 35.14**

### Property 37: Radio Frame Buffer preserves order

For any sequence of radio frames received while MySQL is unavailable, flushing after MySQL returns ingests every buffered frame (up to the buffer capacity) exactly once, in the order received.

**Validates: Requirements 14.17, 14.18, 28.7**

### Property 38: Connection retry backoff

For any initial delay, maximum delay and maximum attempts, the retry schedule has at most the maximum attempts, each delay is at least the initial delay and at most the maximum delay, and delays do not decrease.

**Validates: Requirements 14.12**

### Property 39: Directions edge cases

For any current speed value, the ETA is unavailable if the speed is zero or unavailable and otherwise equals distance divided by speed, and for any destination with coordinates the deep link URL contains the destination coordinates and the current position.

**Validates: Requirements 15.6, 15.10**

### Property 40: Configuration validation

For any configuration object, validation accepts it if and only if every call sign has a Vehicle Class, every nominal tonnage of a dump class lies within its Tonnage Bounds, the fragment size lies in 16 through 248, the notes limit is at most 255, no credential key is present, the return reason list has unique codes none of which is `0x00`, and the Volume Tolerance, Site Free Time and Site Demurrage rate are not negative.

**Validates: Requirements 13.9, 13.21, 13.22, 13.25, 13.26, 13.27**

### Property 41: POUR_COMPLETE frame round trip and transport-identical bytes

For any valid `POUR_COMPLETE` frame (any Ticket ID, any Ticket Revision, Volume Poured and Volume Returned from 0.0 to 6553.5 m³ in 0.1 m³ steps, any Return Reason Code byte from `0x00` through `0xFF`, and a Signee Name of 0 through 32 UTF-8 bytes), encoding the frame to bytes and decoding the bytes, and encoding the frame to AFSK audio and decoding the audio, each recover the same field values and an identical Frame ID. The bytes assembled for the internet Transport and for the VHF Transport are identical.

**Validates: Requirements 3.30, 3.31, 3.34, 12.28**

### Property 42: Default Volume Returned is exact

For any ticket volume and any Volume Poured from 0.0 m³ to the ticket volume in 0.1 m³ steps, the default Volume Returned computed by the Pour Complete Screen equals the ticket volume minus the Volume Poured exactly, in integer tenths of a cubic metre, and the prefilled Volume Poured of the Active Ticket gives a Volume Returned of 0.0 m³ and the Return Reason Code `NONE`.

**Validates: Requirements 35.3, 35.5, 35.8, 12.29**

### Property 43: Pour entry validation and suspect-volume acceptance

For any ticket volume, any Volume Tolerance, any candidate Volume Poured, any candidate Volume Returned, any Signee Name and any Return Reason Code, the Pour Complete Screen validation accepts the entry if and only if both volumes are non-negative multiples of 0.1 m³, their sum does not exceed the ticket volume plus the Volume Tolerance, a Return Reason Code in the configured list is selected whenever the Volume Returned is greater than zero, and the Signee Name is at most 32 UTF-8 bytes. For any structurally valid `POUR_COMPLETE` frame, the Ingest Endpoint returns HTTP 200 and never returns HTTP 400 because of the volume values, and the Kiro Crew Agent records a Volume Review Alert if and only if the volumes exceed the ticket volume plus the Volume Tolerance, the Ticket ID is `0` or unknown, the linked ticket is `CANCELLED`, or the Volume Returned is greater than zero and the Return Reason Code is `NONE` or not in the configured list. The volumes carried by the frame are recorded in every case.

**Validates: Requirements 35.7, 35.10, 36.6, 12.30**

### Property 44: POUR_COMPLETE ingest is idempotent across channels and orders

For any `POUR_COMPLETE` frame delivered over the `INTERNET` Channel, the `RADIO` Channel, or both, in any order and any number of times, together with any `RETURNED_TO_PLANT` frame of the same ticket delivered in any order relative to it, the system stores exactly one frame row per Frame ID, exactly one Pour Record for the Ticket ID, and at most one Returned Concrete Record for the Ticket ID, which exists if and only if the Volume Returned is greater than zero and a return time was recorded.

**Validates: Requirements 12.31, 19.2, 19.3, 36.10, 37.1**

### Property 45: Volume correction applies exactly once

For any Pour Record, any valid new Volume Poured and Volume Returned, and any number of repeated submissions of the same Volume Correction (same Correction ID, in sequence or concurrently), the Pour Record holds the new values with the corrected indicator set, exactly one Volume Audit Entry is stored with the old values and the new values, the Returned Concrete Record (when one exists) holds the new volume and reason with its Disposition unchanged, and any Volume Review Alert of the ticket is resolved. A correction equal to the current values stores no audit entry. A correction for a ticket with no Pour Record creates the record with an audit entry with empty old values and leaves the Ticket Status unchanged. A failure injected into any write rolls back all of the changes.

**Validates: Requirements 12.32, 37.3, 38.2, 38.3, 38.4, 38.5, 38.7**

### Property 46: Completion happens once and the ticket never regresses

For any set of `ARRIVED_ON_SITE`, `POUR_STARTED` and `POUR_COMPLETE` frames of one Ticket ID, delivered in any order, any number of times, over either Channel, the Ticket Status becomes `COMPLETED` exactly once (when the ticket was in `CREATED`, `SENT`, `ACKNOWLEDGED` or `ARRIVED/POURING`), the scheduled retries of the ticket are cleared exactly once, the hydration countdown of the call sign is cancelled exactly once, the Ticket Status never moves to an earlier state because of a late `ARRIVED_ON_SITE` or `POUR_STARTED`, and a ticket in `CANCELLED` or `COMPLETED` keeps its status while the times and volumes of the frames are still recorded.

**Validates: Requirements 12.33, 36.2, 36.3, 36.4, 36.5**

### Property 47: The latest POUR_COMPLETE timestamp wins

For any set of `POUR_COMPLETE` frames of one Ticket ID with distinct timestamps received in any order, the Pour Record holds the Volume Poured, the Volume Returned, the Return Reason Code, the Signee Name and the pour complete time of the frame with the latest timestamp. A frame with a timestamp equal to or earlier than the recorded pour complete time leaves the Pour Record unchanged, and a Volume Audit Entry is written for each replacement that changes the volumes or the reason.

**Validates: Requirements 12.34, 36.11, 36.12**

### Property 48: Pour timings and Site Demurrage arithmetic

For any arrival time, pour start time, pour complete time, Site Free Time and per-minute rate, with the frames delivered in any order, the On-Site Wait equals the maximum of zero and the pour start time minus the arrival time in whole seconds, the Pour Duration equals the maximum of zero and the pour complete time minus the pour start time in whole seconds, and a Site Demurrage event exists for the ticket if and only if the On-Site Wait exceeds the Site Free Time, with excess minutes equal to the excess seconds divided by 60 rounded up, a charge equal to the excess minutes times the rate, and exactly one event per Ticket ID.

**Validates: Requirements 9.7, 9.8, 36.8, 36.9**

### Property 49: Returned Concrete Record plant and content

For any ticket, any `RETURNED_TO_PLANT` destination code and any Batching Plant, the plant code of the Returned Concrete Record equals the destination of the `RETURNED_TO_PLANT` frame when it is `CONCRETE_PLANT_1` through `CONCRETE_PLANT_5`, otherwise the Batching Plant of the ticket, otherwise `UNASSIGNED`, and the new record holds the Ticket ID, the Volume Returned, the Return Reason Code, the return time and the Disposition `PENDING`. A later change of the volume or reason by a driver re-entry or a Volume Correction updates the record and leaves its Disposition unchanged.

**Validates: Requirements 36.16, 37.1, 37.2, 37.3**

### Property 50: Pour frames do not touch inventory or tonnage

For any sequence of `0xD0`-`0xD3` frames processed by the Kiro Crew Agent, the inventory levels, the tonnage log entries and the loading demurrage events are identical to their state before the sequence, the most recent load status of the call sign equals the status of the frame with the latest processed timestamp, and the hydration countdown changes only through a `POUR_COMPLETE` frame.

**Validates: Requirements 36.13, 11.4**

### Property 51: Volume correction validation

For any new Volume Poured, new Volume Returned, Return Reason Code and dispatcher name, a Volume Correction is applied if and only if both volumes are non-negative multiples of 0.1 m³, their sum does not exceed the ticket volume plus the Volume Tolerance, the Return Reason Code is in the configured list whenever the Volume Returned is greater than zero, and the dispatcher name has 1 through 64 characters. Otherwise the REST API returns HTTP 400 and leaves all stored state unchanged.

**Validates: Requirements 38.1, 38.6**

### Property 52: Disposition validation

For any Disposition value and dispatcher name, the REST API applies the Disposition to a Returned Concrete Record if and only if the value is `REUSED`, `WASTED` or `CREDITED` and the dispatcher name has 1 through 64 characters, storing the Disposition, the dispatcher name and the UTC time. Otherwise it returns HTTP 400 and the record is unchanged.

**Validates: Requirements 37.5, 37.6**

### Property 53: Daily volume summaries equal the sum of the Pour Records

For any set of Pour Records and tickets, the daily summary per Batching Plant and the daily summary per customer name each report, for every group, the sum of the ordered volume, the sum of the Volume Poured and the sum of the Volume Returned of exactly the Pour Records whose pour complete time falls in the operational day, with tickets that have no Batching Plant grouped as `UNASSIGNED`. The sum over all plant groups equals the sum over all customer groups, and the `/api/reports/volumes` totals equal the dashboard summary totals for the same day.

**Validates: Requirements 39.2, 39.3, 39.4, 40.7**

### Property 54: Status buttons follow the Vehicle Class

For any call sign, the Driver App shows exactly the four buttons `LOADED`, `EN_ROUTE`, `DUMPED_AT_HOPPER`, `RETURNING` when the Vehicle Class of the call sign is a dump truck class, and exactly the seven buttons `LOADED`, `EN_ROUTE`, `ARRIVED_ON_SITE`, `POUR_STARTED`, `POUR_COMPLETE`, `RETURNING`, `RETURNED_TO_PLANT`, with no `DUMPED_AT_HOPPER` button, when the Vehicle Class is the ready-mix class.

**Validates: Requirements 5.1, 5.11**

### Property 55: Ticket reference carried by ready-mix status frames

For any sequence of ticket receipts, cancellations, `POUR_COMPLETE` confirmations and button taps, a `0xD0` or `0xD1` frame carries the Ticket ID and Ticket Revision of the Active Ticket, a `0xD3` frame carries the Ticket ID and Ticket Revision of the Last Poured Ticket, and each carries Ticket ID `0` and Ticket Revision `0` when the corresponding ticket does not exist. Confirming a `POUR_COMPLETE` entry clears the Active Ticket and sets the Last Poured Ticket to that ticket, passing a `0xD3` frame to the Transport Selector clears the Last Poured Ticket, and Change Driver clears both together with the stored pour entries.

**Validates: Requirements 5.12, 5.14, 33.25, 33.26, 35.13**

### Property 56: Every theme token pair meets its contrast ratio

For any theme in `{driver-day, driver-night, dash-dark, dash-light}` and any pair in `CONTRAST_PAIRS`, the WCAG contrast ratio computed by `contrastRatio` between the foreground and background token values is at least the pair's required minimum. The required minimum is 4.5 for text tokens on `bg`, `surface`, `surface-raised` and `surface-pressed`, 3.0 for `border`, `focus`, `accent` and every status, severity and `no-contact` colour on `bg`, `surface` and `surface-raised`, 4.5 for `on-accent` on `accent`, 4.5 for basemap labels on their ground, and 7.0 for `text` and the button label colour on every surface in `driver-day` and `driver-night`.

**Validates: Requirements 44.4, 44.5, 49.3**

### Property 57: Every status maps to a unique colour, icon and label

For any theme, the load status visual table defines a colour token, an icon id and a label for each of the eight load statuses, and for any two distinct load statuses the resolved colour values differ, the icon ids differ and the labels differ. For any two distinct entries among the eight load statuses, the three severity levels and the three delivery states, the icon ids differ and the labels differ. Each label of a load status equals the configured operational term, and each load status colour is a Design Token reference and not a literal.

**Validates: Requirements 6.3, 44.3, 48.3**

### Property 58: Token values stay inside the allowed sets

For any token in the generated token set, a radius token has a value in `{0, 2, 4, 6}` px (or is `--radius-lamp`, which equals `50%`), an elevation token has a blur radius of at most 8 px, a motion duration token is at most 200 ms, a font size token is one of the named type scale sizes, and every spacing token is one of the named spacing scale values. The generated CSS contains no radius, shadow blur or duration outside these sets.

**Validates: Requirements 42.6, 42.7, 43.3, 45.13**

### Property 59: The style predicate accepts a declaration if and only if it uses tokens

For any CSS declaration of a governed property (colour, background, border, outline, fill, stroke, font size, font family, margin, padding, gap, radius, shadow, transition) outside the Design Tokens module, `isAllowedDeclaration` returns true if and only if every value in the declaration is `var(--name)` of a token that exists in the generated token set, or one of the neutral keywords `0`, `none`, `auto`, `inherit`, `currentColor`, `transparent`. A raw hex colour, `rgb()` or `hsl()` value, a raw `px` or `rem` value, a gradient, a blur filter, or a `var()` of an unknown name returns false.

**Validates: Requirements 41.3, 41.6, 50.6**

### Property 60: Generated CSS round trip

For any theme, parsing the CSS produced by `toCssVariables()` yields exactly the token names and values defined in `tokens.ts` for the scale tokens and for that theme's colour tokens, and every theme block defines the same set of colour token names.

**Validates: Requirements 41.1**

### Property 61: Driver layout budget fits the minimum viewport

For any status button count from 1 to 7 and for each of the portrait viewport 360 by 640 and the landscape viewport 640 by 360, the height budget computed from the size tokens (status button 64 px, touch target 48 px, gap 12 px, padding 12 px, status block, indicator strip, ticket card) is at most the viewport height, every status button size is at least 64 by 64 px, every other target is at least 48 by 48 px, and every gap between adjacent targets is at least 12 px.

**Validates: Requirements 45.1, 45.2, 45.8**

### Property 62: Alerts are ordered by severity and persist until resolved or acknowledged

For any set of alerts of any type and age, `severityOf` returns exactly one of `info`, `warning` or `critical` for each alert, and `orderAlerts` lists the alerts so that no alert appears before an alert of higher severity and, within one severity, no alert appears before an older alert. For any sequence of alert additions, resolutions and acknowledgements, the active list of the Alert Area contains an alert if and only if the alert was added and has been neither resolved nor acknowledged.

**Validates: Requirements 46.6, 46.7**

### Property 63: Operational formatting

For any quantity in integer tenths and either unit, `formatQuantity` returns a string with exactly one decimal digit followed by a non-breaking space and the unit `t` or `m³`, and parsing the number back gives the original tenths. For any UTC instant, `formatLocalTime` returns `HH:mm:ss` in 24-hour form equal to the instant shifted by UTC−04:00, with no AM or PM marker. For any string, `formatCode` returns the upper-case form, which contains no lower-case letters, and applying it twice gives the same result.

**Validates: Requirements 43.5, 48.4, 48.5**

### Property 64: Automatic theme resolution

For any mode, ambient light reading (or none), previous theme, local time and configuration, `resolveTheme` returns the chosen theme unchanged when the mode is `day` or `night`. In `auto` mode with a sensor reading, it returns `night` below the night threshold, `day` above the day threshold, and the previous theme between the thresholds. In `auto` mode without a sensor reading, it returns `day` if and only if the local time is at or after the sunrise time and before the sunset time.

**Validates: Requirements 45.4, 45.5**
