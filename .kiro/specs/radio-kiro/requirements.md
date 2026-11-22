# Requirements Document

## Introduction

RadioKiro (GhostLink) is an off-grid fleet and aggregate dispatch system for a construction supply chain in Trinidad. The system transmits digital delivery tickets, GPS telemetry, and driver status updates across the full supply chain—from quarries (Tapana, Maracas St. Joseph) through manufacturing plants (block and concrete) to job sites—using 1200-baud Bell 202 AFSK audio chirps over standard analog VHF two-way radio channels. The system operates entirely without cellular reception or SIM cards. Driver phones plug directly into cab analog radios. A reactive Next.js dispatch dashboard decodes incoming radio frames and maintains live fleet, inventory, and billing state via WebSocket/SSE for real-time multi-client sync on the same LAN. A deterministic Kiro Crew AI agent enforces demurrage billing, tonnage logging, and low-stock flagging rules autonomously.

The Driver App is two-way. In addition to transmitting status, position, and haul data, the Driver App receives Delivery Tickets from dispatch over the internet or over VHF (AFSK decoded from the radio's speaker output) and acknowledges each receipt by the same hybrid transport. Dump truck drivers enter the net tonnage from the quarry scale ticket when reporting `LOADED`, so that inventory and tonnage records use the measured haul quantity. Ready-mix truck drivers report arrival on site, the start and completion of a pour, and the return to the plant with dedicated one-touch buttons, and enter the volume poured when completing a pour, so that the concrete volume poured and returned is recorded for each Delivery Ticket, returned concrete is tracked at the plant, and site waiting time is billed as demurrage.

Assumption: the cab and dispatch radios are configured for MDC-1200 post-transmission ID. The MDC-1200 burst is sent after the end of a transmission and does not overlap a GhostLink frame, so this document defines no requirement for MDC-1200.

---

## Glossary

- **AFSK**: Audio Frequency Shift Keying — a modulation technique that encodes binary data as two audio tones (1200 Hz for mark, 2200 Hz for space at Bell 202 1200-baud standard).
- **Bell 202**: The 1200-baud half-duplex AFSK modem standard used to encode and decode radio data frames in-browser.
- **AudioWorklet**: A browser Web Audio API interface that runs real-time audio processing code on a dedicated thread, used for AFSK modem encode and decode.
- **Dispatch Frame**: A structured binary packet transmitted over VHF radio or the internet encoding a call sign, source location, destination, load status, GPS fix, optional payload, and frame checksum. Uplink Dispatch Frames are sent by the Driver App; Ticket Downlink Frames are sent by the Dispatch Dashboard.
- **Driver App**: The client-side browser application running on a driver's phone, connected to the cab radio via audio cable, used to transmit and receive dispatch frames (two-way). The Driver App receives Ticket Downlink Frames through the AFSK Decoder listening to the radio's speaker output, or Delivery Tickets over the internet.
- **Dispatch Dashboard**: The central Next.js (App Router) browser application running at a dispatcher's workstation, decoding incoming frames and displaying live fleet state.
- **VHF Repeater**: An analog VHF radio repeater covering mountain and valley terrain in Trinidad that relays radio transmissions between drivers and dispatch.
- **Kiro Crew Agent**: The deterministic, rules-based server-side agent (no LLM) that processes decoded dispatch events and executes inventory sync, demurrage billing, tonnage logging, pour and returned-volume tracking, and low-stock flagging.
- **Call Sign**: A unique alphanumeric identifier assigned to each driver and vehicle, persisted in the Driver App's localStorage after the driver's initial login tap.
- **Hopper**: The receiving bin at a block or concrete plant into which dump trucks unload raw aggregate.
- **Silo**: The storage vessel at a concrete plant holding processed aggregate (quartzite sand or blue limestone).
- **Aggregate**: Raw bulk material — quartzite (from Tapana quarry) or blue limestone (from Maracas St. Joseph quarry) — hauled by dump trucks to plants.
- **Ready-Mix Truck**: A concrete mixer truck delivering finished ready-mix concrete to customer pour sites.
- **Dump Truck**: A vehicle hauling raw aggregate from quarry to block or concrete plant.
- **TAPANA_QTZ**: The source code identifying Tapana quarry as the origin of a quartzite aggregate haul.
- **MARACAS_LMS**: The source code identifying Maracas St. Joseph quarry as the origin of a limestone aggregate haul.
- **BLOCK_PLANT**: The destination code for the block manufacturing plant.
- **CONCRETE_PLANT_1 through CONCRETE_PLANT_5**: Destination codes for the five concrete batching plants.
- **Load Status**: A driver-reported state. Dump trucks report one of four states: `LOADED`, `EN_ROUTE`, `DUMPED_AT_HOPPER`, or `RETURNING`. Ready-mix trucks report one of `LOADED`, `EN_ROUTE`, `ARRIVED_ON_SITE`, `POUR_STARTED`, `POUR_COMPLETE`, `RETURNING`, or `RETURNED_TO_PLANT`.
- **Demurrage**: A financial penalty accrued when a truck waits beyond the allowed free time at a loading or unloading site.
- **Hydration Countdown**: A per-load timer tracking elapsed time since concrete was batched, ensuring delivery before the mix exceeds its allowable age.
- **LAN**: Local Area Network — the shared network at a dispatch office over which multiple browser sessions synchronize via WebSocket or SSE.
- **Property-Based Test**: An automated test that generates many random inputs to verify a protocol or function invariant holds across all valid inputs.
- **Frame Checksum**: A computed value appended to a dispatch frame allowing the receiver to detect transmission errors.
- **SSE**: Server-Sent Events — a unidirectional HTTP streaming protocol used as an alternative to WebSocket for pushing frame updates to dashboard clients.
- **MySQL**: The MySQL 8.x relational database server (InnoDB storage engine, `utf8mb4` character set) that serves as the server-side store for all persisted system state.
- **Database Layer**: The server-side module that accesses MySQL through Drizzle ORM using the `mysql2` driver and a connection pool.
- **Connection Pool**: The bounded set of reusable MySQL connections managed by the `mysql2` driver on behalf of the Database Layer.
- **Migration**: A versioned schema change generated and applied by `drizzle-kit`.
- **Sequence Number**: A 2-byte unsigned 16-bit counter carried in every Dispatch Frame, incremented by the Driver App for each new frame of a call sign and wrapping from 65535 to 0.
- **Frame ID**: A unique identifier of a Dispatch Frame, composed of the call sign, the Sequence Number, and the Unix timestamp, derivable from the frame fields alone, stored in the `frame_id` column and used for deduplication across the internet and VHF transport paths.
- **Transport**: A mechanism by which the Driver App delivers a Dispatch Frame to the Dispatch Dashboard backend: either internet HTTP POST or AFSK over VHF radio.
- **Channel**: The Transport over which a Dispatch Frame was received, one of `RADIO` (AFSK over VHF) or `INTERNET` (HTTP POST to the Ingest Endpoint).
- **Transport Selector**: The Driver App module that chooses the Transport for each assembled Dispatch Frame, performs the Reachability Check, and triggers fallback to VHF.
- **Reachability Check**: A GET request from the Driver App to the Health Endpoint used to verify that the backend is reachable over the internet before an internet send is attempted.
- **REST API**: The set of HTTP endpoints on the Next.js server, including the Ingest Endpoint, the Health Endpoint, the query endpoints defined in Requirement 21, the tonnage correction endpoints defined in Requirement 30, the ticket endpoints defined in Requirements 32 and 34, and the pour, returned concrete, volume correction, and volume report endpoints defined in Requirement 40.
- **Transport Indicator**: The Driver App UI element showing the Channel (`INTERNET` or `VHF`) used for each transmission.
- **Ingest Endpoint**: The REST API endpoint `POST /api/frames` on the Next.js server that accepts Dispatch Frames submitted by the Driver App over the internet.
- **Outbox**: The Driver App's IndexedDB queue of Dispatch Frames not yet confirmed delivered through the Ingest Endpoint.
- **Radio Frame Buffer**: The in-memory queue on the Dispatch Dashboard server that holds radio-decoded frames while MySQL is unavailable.
- **Health Endpoint**: The REST API endpoint `GET /api/health` that reports the overall status of the server and the status of the MySQL connection.
- **Site Coordinates**: The latitude and longitude of a quarry, plant, or customer pour site, defined in the System Configuration.
- **Customer Pour Site**: A ready-mix concrete delivery location supplied by a delivery ticket.
- **Directions Screen**: The optional Driver App screen, opened only by the driver, that provides navigation guidance to the currently selected destination site.
- **Navigation Deep Link**: A universal URL that opens turn-by-turn navigation in the device's navigation app (Google Maps, Apple Maps, or Waze).
- **Offline Directions**: The Directions Screen fallback showing straight-line distance, bearing, and ETA computed on-device from Geolocation data without network access.
- **Haversine Computation**: The great-circle distance and initial bearing calculation between two latitude/longitude points.
- **Position Beacon**: An automatically generated Dispatch Frame carrying the current GPS position, speed, heading, last-reported status code, and current route of a truck, identified by the load status code `0xB0` (`POSITION_BEACON`), sent independently of any driver tap on a status button.
- **Status Transmission**: A Dispatch Frame generated by the driver tapping a status button of the Vehicle Class of the call sign, carrying load status code `0xA0` through `0xA3` or `0xD0` through `0xD3`.
- **Beacon Interval**: The configured time between consecutive Position Beacons, equal to the Moving Beacon Interval while the truck is moving and to the Stationary Beacon Interval while the truck is stationary.
- **Moving Beacon Interval**: The Beacon Interval applied while the current speed is at or above the Stationary Speed Threshold (default 60 seconds).
- **Stationary Beacon Interval**: The Beacon Interval applied while the current speed is below the Stationary Speed Threshold (default 300 seconds).
- **Stationary Speed Threshold**: The configured speed in km/h below which a truck is treated as stationary (default 5 km/h).
- **VHF Beacon Floor**: The configured minimum time between the starts of two consecutive Position Beacon transmissions over VHF (default 120 seconds).
- **Beacon Jitter**: A random delay between 0 and the configured maximum jitter in seconds applied before a VHF Position Beacon transmission when no Channel Activity Detector is available.
- **Channel Activity Detector**: The Driver App module that detects carrier or audio activity on the radio audio input, where the device and audio path support such detection.
- **Beacon Scheduler**: The Driver App module that decides when Position Beacons are assembled and submitted to the Transport Selector, and enforces the VHF channel protection rules.
- **Beaconing State**: The Driver App state of the Beacon Scheduler, one of `ACTIVE`, `PAUSED`, `SUSPENDED`, or `STOPPED`.
- **Stale Beacon Age**: The configured age in seconds after which an undelivered Position Beacon is discarded (default 120 seconds).
- **Wake Lock**: A screen wake lock acquired through the Screen Wake Lock API to keep the Driver App in the foreground.
- **No-Contact Timeout**: The configured time in seconds without any received frame or Position Beacon from a call sign after which the Dispatch Dashboard flags the truck as `NO CONTACT` (default 600 seconds).
- **Positions Table**: The MySQL table that stores one row per Position Beacon, keyed by a unique `frame_id` column.
- **Position Retention**: The configured number of days for which Positions Table rows are kept (default 30 days).
- **Vehicle Class**: A classification of each call sign defined in the System Configuration, one of the dump truck classes or the ready-mix truck class, used to select tonnage bounds, nominal tonnage, and the set of status buttons shown by the Driver App.
- **Net Tonnage**: The net weight of an aggregate haul in metric tonnes, with a resolution of 0.1 t, read from the quarry weighbridge or scale ticket.
- **Scale Ticket Number**: The optional identifier printed on the quarry scale ticket, 1 to 16 characters from the set of ASCII letters, digits, and hyphen.
- **Haul Entry Screen**: The Driver App screen shown when a dump truck driver taps `LOADED`, used to confirm the source code, enter the Net Tonnage, and optionally enter the Scale Ticket Number.
- **Tonnage Bounds**: The configured minimum and maximum Net Tonnage, in metric tonnes, for a Vehicle Class.
- **Tonnage Source**: The origin of the tonnage recorded for a haul, one of `ENTERED` (taken from the linked `LOADED` frame or set by a dispatcher correction) or `ESTIMATED` (the configured nominal tonnage, used because no `LOADED` frame with tonnage is linked).
- **Linked LOADED Frame**: The most recent `LOADED` frame from the same call sign associated with a `DUMPED_AT_HOPPER` frame as specified in Requirement 10.
- **Tonnage Correction**: A dispatcher change of the tonnage of a tonnage log entry through the Dispatch Dashboard or the REST API, recorded as a Tonnage Audit Entry.
- **Tonnage Review Alert**: An alert raised when the backend accepts a `LOADED` frame whose Net Tonnage lies outside the Tonnage Bounds, prompting a dispatcher to enter a Tonnage Correction for the resulting `ESTIMATED` haul.
- **Tonnage Audit Entry**: A MySQL record of a Tonnage Correction containing the identity of the dispatcher, the time in UTC, the old tonnage, and the new tonnage.
- **Delivery Ticket**: A ready-mix delivery instruction created on the Dispatch Dashboard and stored in the tickets table, containing a Ticket ID, target call sign, customer name, job site name, site coordinates, mix design code, volume in cubic metres (m³), batch time, optional notes, and an optional Batching Plant that is stored on the Dispatch Dashboard and is not carried in the Ticket Body.
- **Ticket ID**: An unsigned 32-bit integer (1 to 4294967295) that uniquely identifies a Delivery Ticket.
- **Ticket Revision**: An unsigned 8-bit integer (1 to 255) identifying a version of a Delivery Ticket, starting at 1 and incremented by each update or cancellation.
- **Ticket Status**: The lifecycle state of a Delivery Ticket, one of `CREATED`, `SENT`, `ACKNOWLEDGED`, `ARRIVED/POURING`, `COMPLETED`, or `CANCELLED`.
- **Delivery State**: The delivery state of the latest Ticket Revision, one of `PENDING` (no Ticket ACK Frame received and attempts remain), `DELIVERED` (a Ticket ACK Frame received), or `UNDELIVERED` (the configured maximum attempts used without a Ticket ACK Frame).
- **Ticket Downlink Frame**: A Dispatch Frame with load status code `0xC0` (`TICKET_DOWNLINK`) carrying one Ticket Fragment, addressed to a call sign, and sent by the Dispatch Dashboard.
- **Ticket ACK Frame**: A Dispatch Frame with load status code `0xC1` (`TICKET_ACK`) sent by the Driver App to acknowledge receipt and display of a Ticket Revision.
- **Ticket Body**: The encoded form of one Ticket Revision defined in Requirement 3, carried in one or more Ticket Fragments.
- **Ticket Fragment**: A numbered slice of a Ticket Body carried in the payload of one Ticket Downlink Frame.
- **Fragment Size**: The configured maximum number of Ticket Body bytes carried in one Ticket Fragment.
- **Ticket Delivery Attempt**: One send of a Ticket Revision, either one internet push or one VHF burst of all Ticket Fragments of the revision.
- **Transmit Station**: The single Dispatch Dashboard client that the dispatcher has enabled to transmit Ticket Downlink Frames over VHF, running the AFSK Encoder and connected to the dispatch radio.
- **Ticket Downlink Sender**: The Dispatch Dashboard server and Transmit Station modules that choose the Transport for each Ticket Delivery Attempt, retry, and apply channel courtesy.
- **Ticket Receiver**: The Driver App module that decodes Ticket Downlink Frames, reassembles Ticket Bodies, receives internet tickets, de-duplicates, displays tickets, and sends Ticket ACK Frames.
- **Driver Presence**: The state in which a call sign has an open ticket SSE subscription or has polled the pending-ticket endpoint within two poll intervals.
- **Active Ticket**: The non-cancelled Delivery Ticket most recently received by the Driver App for the stored call sign, until the driver confirms a `POUR_COMPLETE` entry for that ticket as specified in Requirement 33 criterion 25.
- **Downlink Backoff**: A random delay between 0 and the configured maximum Downlink Backoff applied by the Transmit Station after the channel becomes idle and before a VHF downlink transmission.
- **MDC-1200**: A post-transmission radio ID signal configured on the radios, which does not overlap a GhostLink frame.
- **ARRIVED_ON_SITE**: The ready-mix load status with code `0xD0`, reported when the truck arrives at the Customer Pour Site.
- **POUR_STARTED**: The ready-mix load status with code `0xD1`, reported when discharge of concrete at the Customer Pour Site begins.
- **POUR_COMPLETE**: The ready-mix load status with code `0xD2`, reported when discharge ends, carrying the Volume Poured and the Volume Returned.
- **RETURNED_TO_PLANT**: The ready-mix load status with code `0xD3`, reported when the truck arrives back at a plant.
- **Pour Complete Screen**: The Driver App screen shown when a ready-mix driver taps `POUR_COMPLETE`, used to confirm the Volume Poured, the Volume Returned, the Return Reason Code, and the optional Signee Name.
- **Volume Poured**: The volume of concrete discharged at the Customer Pour Site for a Delivery Ticket, in m³ with a resolution of 0.1 m³, carried in the `POUR_COMPLETE` frame in tenths of a m³.
- **Volume Returned**: The volume of concrete not accepted at the Customer Pour Site and brought back or disposed of, in m³ with a resolution of 0.1 m³, carried in the `POUR_COMPLETE` frame in tenths of a m³. The default Volume Returned is the ticket volume minus the Volume Poured, and the driver can override the default.
- **Return Reason Code**: A 1-byte code carried in the `POUR_COMPLETE` frame, where `0x00` = `NONE` and the codes `0x01` through `0x06` = `CUSTOMER_REFUSED`, `SITE_NOT_READY`, `EXCESS_ORDER`, `REJECTED_QUALITY`, `HYDRATION_EXPIRED`, and `OTHER`, as listed in the System Configuration.
- **Signee Name**: The optional name, of at most 32 UTF-8 bytes, of the customer representative who accepted the pour, entered on the Pour Complete Screen.
- **Volume Tolerance**: The configured maximum amount in m³ by which the Volume Poured plus the Volume Returned may exceed the ticket volume (default 0.5 m³).
- **Pour Record**: A MySQL record, unique per Ticket ID, holding the Ticket Revision, call sign, ticket volume, Volume Poured, Volume Returned, Return Reason Code, Signee Name, arrival time, pour start time, pour complete time, On-Site Wait, Pour Duration, Channel, and corrected indicator of a Delivery Ticket.
- **On-Site Wait**: The elapsed time from the `ARRIVED_ON_SITE` frame timestamp to the `POUR_STARTED` frame timestamp of a Delivery Ticket.
- **Pour Duration**: The elapsed time from the `POUR_STARTED` frame timestamp to the `POUR_COMPLETE` frame timestamp of a Delivery Ticket.
- **Site Free Time**: The configured number of minutes of On-Site Wait that are free of Site Demurrage (default 30 minutes).
- **Site Demurrage**: The charge for the On-Site Wait in excess of the Site Free Time, computed with the configured per-minute Site Demurrage rate.
- **Volume Review Alert**: An alert raised when the backend accepts a `POUR_COMPLETE` frame that falls outside the Volume Tolerance or cannot be linked to a pour, prompting a dispatcher to enter a Volume Correction.
- **Returned Concrete Record**: A MySQL record, unique per Ticket ID, of concrete returned to a plant, holding the Ticket ID, plant code, volume, Return Reason Code, time, and Disposition.
- **Disposition**: The handling of a Returned Concrete Record, one of `PENDING` (initial value), `REUSED`, `WASTED`, or `CREDITED`.
- **Volume Correction**: A dispatcher change of the Volume Poured, the Volume Returned, or the Return Reason Code of a Pour Record through the Dispatch Dashboard or the REST API, recorded as a Volume Audit Entry.
- **Volume Audit Entry**: A MySQL record of a change to the Volume Poured, the Volume Returned, or the Return Reason Code of a Pour Record, containing the actor (a dispatcher name or the call sign of a driver re-entry), the time in UTC, the old values, and the new values.
- **Last Poured Ticket**: The Delivery Ticket whose `POUR_COMPLETE` entry the driver most recently confirmed, retained by the Driver App until the driver taps `RETURNED_TO_PLANT` so that the `RETURNED_TO_PLANT` frame can reference the ticket.
- **Batching Plant**: The optional plant code (`CONCRETE_PLANT_1` through `CONCRETE_PLANT_5`) that a dispatcher assigns to a Delivery Ticket, used to group the volume reports of Requirement 39.
- **Design Tokens**: The single source of named visual values (colors, type scale, spacing, radii, borders, elevation, motion) defined in one TypeScript module and exported as CSS custom properties, consumed by both the Driver App and the Dispatch Dashboard.
- **UI Review Checklist**: The written list of pass/fail items derived from Requirements 42 through 49 that a screen must pass before its implementation task is marked done, as defined in Requirement 50.
- **Day Mode**: The Driver App high-contrast light theme intended for sunlight readability.
- **Night Mode**: The Driver App low-luminance dim theme intended to preserve the driver's night vision.
- **Severity Level**: The classification of an alert as exactly one of `info`, `warning`, or `critical`.
- **Style Guide**: The development-only page at the route `/styleguide` that renders every Design Token and every custom component in each theme and state.
- **Alert Area**: The persistent Dispatch Dashboard panel that lists all active alerts ordered by Severity Level and age until each alert is resolved or acknowledged.
- **Headless Primitive**: An unstyled, accessible UI behavior component (for example from Radix UI) on which GhostLink's own styled components are built.
- **Vector Basemap**: The self-hosted map tileset of Trinidad served from the GhostLink server or bundled with the app, requiring no third-party online tile service.

---

## Requirements

### Requirement 1: AFSK Modem Encoding

**User Story:** As a driver, I want my phone to encode dispatch frames as 1200-baud Bell 202 AFSK audio so that my cab radio can transmit digital data over analog VHF channels without cellular connectivity.

#### Acceptance Criteria

1. THE AFSK Encoder SHALL generate audio samples at the browser's native sample rate using the Web Audio API AudioWorklet interface.
2. THE AFSK Encoder SHALL encode binary `1` bits as a 1200 Hz tone and binary `0` bits as a 2200 Hz tone, conforming to the Bell 202 1200-baud standard.
3. THE AFSK Encoder SHALL produce continuous phase transitions between tone frequencies to prevent audio discontinuities that cause bit errors at the receiver.
4. WHEN a dispatch frame is submitted for transmission, THE AFSK Encoder SHALL begin emitting audio within 50 milliseconds of the submission.
5. THE AFSK Encoder SHALL prepend a 300-millisecond preamble of alternating mark/space tones before each frame payload to allow the receiver's clock to synchronize.
6. IF the AudioWorklet fails to initialize, THEN THE Driver App SHALL display an error message identifying the audio subsystem failure and prevent transmission attempts.
7. THE AFSK Encoder SHALL be available to both the Driver App and the Dispatch Dashboard, so that the Dispatch Dashboard can transmit Ticket Downlink Frames as specified in Requirement 32.

---

### Requirement 2: AFSK Modem Decoding

**User Story:** As a dispatcher, I want incoming radio audio to be decoded in-browser so that dispatch frames arrive on the dashboard without any server-side audio hardware.

#### Acceptance Criteria

1. THE AFSK Decoder SHALL run inside an AudioWorklet and consume the browser's microphone audio stream captured from the radio's audio output.
2. THE AFSK Decoder SHALL recover the 1200-baud bit clock from the incoming audio using a phase-locked loop or zero-crossing detection algorithm.
3. THE AFSK Decoder SHALL detect frame boundaries using the preamble pattern and a defined start-of-frame delimiter byte.
4. WHEN a complete frame is decoded, THE AFSK Decoder SHALL verify the frame checksum and discard frames with checksum mismatches.
5. WHEN a valid frame passes checksum verification, THE AFSK Decoder SHALL emit the parsed frame payload to the Dispatch Dashboard within 100 milliseconds of the final frame bit arriving.
6. IF audio input permission is denied by the browser, THEN THE Dispatch Dashboard SHALL display a permission error and prompt the dispatcher to grant microphone access.
7. THE AFSK Decoder SHALL tolerate a received signal-to-noise ratio as low as 10 dB without producing more than a 1% frame error rate on clean 1200-baud Bell 202 signals.
8. THE AFSK Decoder SHALL be available to both the Dispatch Dashboard and the Driver App, so that the Driver App can receive Ticket Downlink Frames as specified in Requirement 33.

---

### Requirement 3: Dispatch Frame Protocol

**User Story:** As a system integrator, I want a well-defined binary frame format with a checksum so that all fleet nodes transmit and receive interoperable, error-detectable packets.

#### Acceptance Criteria

1. THE Dispatch Frame SHALL contain the following fields in order: frame version (1 byte), call sign (8 bytes, null-padded), source code (2 bytes), destination code (2 bytes), load status (1 byte), GPS latitude (4 bytes, IEEE 754 single-precision float), GPS longitude (4 bytes, IEEE 754 single-precision float), Unix timestamp (4 bytes, unsigned 32-bit integer), Sequence Number (2 bytes, unsigned 16-bit integer, big-endian), payload length (1 byte), optional payload (0–255 bytes), and CRC-16 checksum (2 bytes).
2. THE Dispatch Frame Protocol SHALL define the following source codes: `0x01` = `TAPANA_QTZ`, `0x02` = `MARACAS_LMS`.
3. THE Dispatch Frame Protocol SHALL define the following destination codes: `0x10` = `BLOCK_PLANT`, `0x20` = `CONCRETE_PLANT_1`, `0x21` = `CONCRETE_PLANT_2`, `0x22` = `CONCRETE_PLANT_3`, `0x23` = `CONCRETE_PLANT_4`, `0x24` = `CONCRETE_PLANT_5`.
4. THE Dispatch Frame Protocol SHALL define the following load status codes: `0xA0` = `LOADED`, `0xA1` = `EN_ROUTE`, `0xA2` = `DUMPED_AT_HOPPER`, `0xA3` = `RETURNING`.
5. THE Dispatch Frame Protocol SHALL compute the CRC-16 checksum over all frame bytes preceding the checksum field using the CRC-16/CCITT-FALSE polynomial.
6. WHEN a frame is decoded, THE AFSK Decoder SHALL reject frames whose version byte does not match the current protocol version.
7. THE Dispatch Frame Protocol SHALL be fully specified in a TypeScript type definition file that serves as the single source of truth for all encoder and decoder implementations.
8. THE Dispatch Frame Protocol SHALL define the current protocol version as `0x02`, carried in the frame version byte.
9. THE Dispatch Frame Protocol SHALL define the Frame ID as the concatenation of the call sign, the Sequence Number, and the Unix timestamp of the frame, derivable from the frame bytes without any additional field.
10. THE Dispatch Frame Protocol SHALL define the load status code `0xB0` = `POSITION_BEACON`, distinct from the status codes `0xA0` through `0xA3` defined in criterion 4.
11. WHEN a Dispatch Frame carries the load status code `0xB0`, THE Dispatch Frame Protocol SHALL require a payload length of 4 bytes containing, in order: speed in km/h (1 byte, unsigned, rounded to the nearest integer and capped at 255), heading in degrees (2 bytes, unsigned 16-bit integer, big-endian, range 0 to 359), and the last-reported status code (1 byte, one of `0xA0` through `0xA3`, one of `0xD0` through `0xD3`, or `0x00` when no Status Transmission has been made since the call sign was selected).
12. WHEN a Dispatch Frame carries the load status code `0xB0`, THE Dispatch Frame Protocol SHALL carry the driver's currently selected source code and destination code in the existing source code and destination code fields, SHALL retain protocol version `0x02` and the field order of criterion 1, and SHALL draw the Sequence Number from the same per-call-sign counter used by Status Transmissions.
13. IF a Dispatch Frame carries a load status code other than `0xA0` through `0xA3`, `0xB0`, `0xC0`, `0xC1`, and `0xD0` through `0xD3`, THEN THE AFSK Decoder and THE Ingest Endpoint SHALL reject the frame.
14. IF a Dispatch Frame carries the load status code `0xB0` with a payload that does not conform to criterion 11, THEN THE AFSK Decoder and THE Ingest Endpoint SHALL reject the frame.
15. WHEN a Dispatch Frame carries the load status code `0xA0` (`LOADED`) and a non-zero payload length, THE Dispatch Frame Protocol SHALL require the payload to contain, in order: Net Tonnage in tenths of a metric tonne (2 bytes, unsigned 16-bit integer, big-endian), Scale Ticket Number length N (1 byte, 0 through 16), and the Scale Ticket Number (N bytes, ASCII letters, digits, and hyphen), giving a payload length of 3 plus N bytes.
16. THE Dispatch Frame Protocol SHALL permit a `LOADED` frame with a payload length of 0, which carries no Net Tonnage, and SHALL require the Driver App to send every `LOADED` frame for a dump truck Vehicle Class with a payload conforming to criterion 15.
17. IF a `LOADED` frame carries a non-zero payload that does not conform to criterion 15, THEN THE AFSK Decoder and THE Ingest Endpoint SHALL reject the frame.
18. THE Dispatch Frame Protocol SHALL define the load status codes `0xC0` = `TICKET_DOWNLINK` and `0xC1` = `TICKET_ACK`, distinct from the codes defined in criteria 4 and 10.
19. WHEN a Dispatch Frame carries the load status code `0xC0`, THE Dispatch Frame Protocol SHALL carry the target call sign in the call sign field, the value `0x0000` in the source code and destination code fields, `0.0` in the GPS latitude and longitude fields, the time of transmission in the Unix timestamp field, and a Sequence Number drawn from a per-target-call-sign downlink counter maintained by the Dispatch Dashboard, and SHALL retain protocol version `0x02` and the field order of criterion 1.
20. WHEN a Dispatch Frame carries the load status code `0xC0`, THE Dispatch Frame Protocol SHALL require the payload to contain, in order: Ticket ID (4 bytes, unsigned 32-bit integer, big-endian), Ticket Revision (1 byte), fragment index (1 byte, zero-based), fragment count (1 byte, 1 through 255), and a Ticket Fragment of 1 through 248 bytes, giving a payload length of 8 through 255 bytes and a maximum frame length of 286 bytes.
21. THE Dispatch Frame Protocol SHALL encode the Ticket Body as the concatenation, in order, of: action (1 byte, `0x00` = issue or update, `0x01` = cancel), batch time (4 bytes, unsigned 32-bit Unix timestamp, big-endian), site latitude (4 bytes, IEEE 754 single-precision float), site longitude (4 bytes, IEEE 754 single-precision float), volume in tenths of a cubic metre (2 bytes, unsigned 16-bit integer, big-endian), mix design code (1 length byte, 0 through 16, followed by ASCII bytes), customer name (1 length byte, 0 through 64, followed by UTF-8 bytes), job site name (1 length byte, 0 through 64, followed by UTF-8 bytes), and notes (1 length byte, 0 through 255, followed by UTF-8 bytes).
22. THE Dispatch Frame Protocol SHALL split a Ticket Body into Ticket Fragments of at most the configured Fragment Size bytes, in ascending fragment index order, where the Fragment Size is at most 248 bytes, and SHALL require the concatenation of the Ticket Fragments in fragment index order to equal the Ticket Body.
23. THE Ticket Receiver SHALL reassemble a Ticket Body from Ticket Fragments with the same Ticket ID and Ticket Revision, accepting the fragments in any order and ignoring a repeated fragment index, and SHALL treat the Ticket Body as complete when every fragment index from 0 through the fragment count minus 1 has been received.
24. WHEN a Dispatch Frame carries the load status code `0xC1`, THE Dispatch Frame Protocol SHALL carry the sending Driver App's call sign in the call sign field, SHALL carry the current GPS fix in the latitude and longitude fields, and SHALL require a payload length of 5 bytes containing, in order: Ticket ID (4 bytes, unsigned 32-bit integer, big-endian) and Ticket Revision (1 byte).
25. IF a Dispatch Frame carries the load status code `0xC0` with a payload that does not conform to criterion 20, or the load status code `0xC1` with a payload that does not conform to criterion 24, THEN THE AFSK Decoder and THE Ingest Endpoint SHALL reject the frame.
26. IF the Ingest Endpoint receives a Dispatch Frame carrying the load status code `0xC0`, THEN THE Ingest Endpoint SHALL reject the frame, because Ticket Downlink Frames are sent only by the Dispatch Dashboard.
27. THE Dispatch Frame Protocol SHALL derive the Frame ID of a Ticket Downlink Frame and of a Ticket ACK Frame from the call sign, Sequence Number, and Unix timestamp of the frame as defined in criterion 9.
28. THE Dispatch Frame Protocol SHALL define the ready-mix load status codes `0xD0` = `ARRIVED_ON_SITE`, `0xD1` = `POUR_STARTED`, `0xD2` = `POUR_COMPLETE`, and `0xD3` = `RETURNED_TO_PLANT`, distinct from the codes defined in criteria 4, 10, and 18.
29. WHEN a Dispatch Frame carries the load status code `0xD0`, `0xD1`, or `0xD3`, THE Dispatch Frame Protocol SHALL require a payload length of 5 bytes containing, in order: Ticket ID (4 bytes, unsigned 32-bit integer, big-endian) and Ticket Revision (1 byte), where the Ticket ID `0` and the Ticket Revision `0` denote that the Driver App holds no ticket for the frame.
30. WHEN a Dispatch Frame carries the load status code `0xD2`, THE Dispatch Frame Protocol SHALL require the payload to contain, in order: Ticket ID (4 bytes, unsigned 32-bit integer, big-endian), Ticket Revision (1 byte), Volume Poured in tenths of a cubic metre (2 bytes, unsigned 16-bit integer, big-endian), Volume Returned in tenths of a cubic metre (2 bytes, unsigned 16-bit integer, big-endian), Return Reason Code (1 byte), Signee Name length N (1 byte, 0 through 32), and the Signee Name (N bytes, UTF-8), giving a payload length of 11 plus N bytes and a maximum frame length of 74 bytes.
31. THE Dispatch Frame Protocol SHALL define the Return Reason Code `0x00` = `NONE` and the codes `0x01` = `CUSTOMER_REFUSED`, `0x02` = `SITE_NOT_READY`, `0x03` = `EXCESS_ORDER`, `0x04` = `REJECTED_QUALITY`, `0x05` = `HYDRATION_EXPIRED`, and `0x06` = `OTHER`, and SHALL accept any other value of the Return Reason Code byte as structurally valid.
32. WHEN a Dispatch Frame carries a load status code from `0xD0` through `0xD3`, THE Dispatch Frame Protocol SHALL carry the sending Driver App's call sign in the call sign field, the driver's currently selected source code and destination code in the source code and destination code fields, the current GPS fix in the latitude and longitude fields, and a Sequence Number drawn from the same per-call-sign counter as Status Transmissions, and SHALL retain protocol version `0x02` and the field order of criterion 1.
33. IF a Dispatch Frame carries a load status code from `0xD0` through `0xD3` with a payload that does not conform to criterion 29 or 30, THEN THE AFSK Decoder and THE Ingest Endpoint SHALL reject the frame.
34. THE Driver App SHALL encode a `POUR_COMPLETE` frame to the same bytes whether the Transport Selector selects the internet Transport or the VHF Transport, and THE Dispatch Frame Protocol SHALL derive the Frame ID of a ready-mix status frame as defined in criterion 9.

---

### Requirement 4: Driver App Session and Login

**User Story:** As a driver, I want to tap my call sign once at shift start so that all my subsequent radio transmissions are automatically attributed to my vehicle without re-entering credentials.

#### Acceptance Criteria

1. THE Driver App SHALL present a call sign selection screen on first launch, displaying all provisioned call signs for the fleet.
2. WHEN a driver selects a call sign, THE Driver App SHALL persist the selected call sign in the browser's localStorage under the key `ghostlink_call_sign`.
3. WHEN the Driver App is launched on a device that has a stored call sign in localStorage, THE Driver App SHALL skip the call sign selection screen and proceed directly to the one-touch transmission interface.
4. THE Driver App SHALL provide a "Change Driver" action that clears the stored call sign from localStorage and returns to the call sign selection screen.
5. THE Driver App SHALL display the active call sign persistently on the one-touch transmission interface throughout the driver's shift.

---

### Requirement 5: Driver App One-Touch Status Transmission

**User Story:** As a driver, I want to transmit my current load status and GPS position with a single button tap so that I can report my state safely while operating a vehicle.

#### Acceptance Criteria

1. WHERE the Vehicle Class of the stored call sign is a dump truck class, THE Driver App SHALL display four status buttons corresponding to `LOADED`, `EN_ROUTE`, `DUMPED_AT_HOPPER`, and `RETURNING` load statuses.
2. WHEN a driver taps a status button, except the `LOADED` button on a dump truck handled by Requirement 29 and the `POUR_COMPLETE` button on a ready-mix truck handled by Requirement 35, THE Driver App SHALL assemble a Dispatch Frame using the driver's stored call sign, the current GPS fix, the current Unix timestamp, the selected load status, and the next Sequence Number for that call sign.
3. WHEN a driver taps a status button, except the `LOADED` button on a dump truck handled by Requirement 29 and the `POUR_COMPLETE` button on a ready-mix truck handled by Requirement 35, THE Driver App SHALL request a GPS fix from the HTML5 Geolocation API before assembling the frame, using a maximum age of 30 seconds and a timeout of 10 seconds.
4. IF the HTML5 Geolocation API returns an error or times out, THEN THE Driver App SHALL assemble the Dispatch Frame with GPS latitude and longitude set to `0.0` and SHALL display a visual indicator that the frame was transmitted without a valid GPS fix.
5. WHEN a Dispatch Frame is assembled, THE Driver App SHALL pass the frame, including the Sequence Number, to the Transport Selector instead of passing the frame directly to the AFSK Encoder.
6. THE Driver App SHALL visually indicate transmission in progress during the audio output period and SHALL display a confirmation when transmission completes.
7. WHILE a Status Transmission is in progress, THE Driver App SHALL disable all status buttons to prevent concurrent Status Transmissions.
8. THE Driver App SHALL allow a driver to select a source code (`TAPANA_QTZ` or `MARACAS_LMS`) and a destination code (`BLOCK_PLANT`, `CONCRETE_PLANT_1` through `CONCRETE_PLANT_5`) from a route selection interface that persists the last used route in localStorage.
9. WHEN the Driver App assembles a Dispatch Frame, THE Driver App SHALL persist the incremented Sequence Number in localStorage so that the Sequence Number continues after an application restart.
10. WHEN a driver of a dump truck taps the `LOADED` button, THE Driver App SHALL open the Haul Entry Screen as specified in Requirement 29, and WHEN a driver taps any other status button, THE Driver App SHALL NOT display the Haul Entry Screen.
11. WHERE the Vehicle Class of the stored call sign is the ready-mix truck class, THE Driver App SHALL display seven status buttons corresponding to `LOADED`, `EN_ROUTE`, `ARRIVED_ON_SITE`, `POUR_STARTED`, `POUR_COMPLETE`, `RETURNING`, and `RETURNED_TO_PLANT` load statuses, and SHALL NOT display a `DUMPED_AT_HOPPER` button.
12. WHEN a ready-mix driver taps the `ARRIVED_ON_SITE`, `POUR_STARTED`, or `RETURNED_TO_PLANT` button, THE Driver App SHALL assemble a Dispatch Frame as specified in criteria 2 and 3 with the load status codes and payload of Requirement 3 criteria 28 and 29, carrying the Ticket ID and Ticket Revision of the Active Ticket for `ARRIVED_ON_SITE` and `POUR_STARTED`, carrying the Ticket ID and Ticket Revision of the Last Poured Ticket for `RETURNED_TO_PLANT`, and carrying the Ticket ID `0` and the Ticket Revision `0` when no such ticket exists.
13. WHEN a ready-mix driver taps the `POUR_COMPLETE` button, THE Driver App SHALL open the Pour Complete Screen as specified in Requirement 35, and WHEN a driver taps any other status button, THE Driver App SHALL NOT display the Pour Complete Screen.
14. WHEN a ready-mix driver taps the `RETURNED_TO_PLANT` button, THE Driver App SHALL clear the Last Poured Ticket after passing the frame to the Transport Selector.

---

### Requirement 6: Dispatch Dashboard Frame Decoding and Display

**User Story:** As a dispatcher, I want a live dashboard that shows all decoded incoming frames so that I can monitor the full fleet's positions and statuses without radio chatter.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL display a continuously updating list of all received frames, sorted by timestamp descending, showing call sign, source, destination, load status, GPS coordinates, time received, and the Channel (`RADIO` or `INTERNET`) over which the frame was first received.
2. WHEN a valid frame is received, THE Dispatch Dashboard SHALL update the fleet state within 200 milliseconds of the frame being emitted by the AFSK Decoder.
3. THE Dispatch Dashboard SHALL display each truck's most recent load status using a color-coded indicator: green for `LOADED`, blue for `EN_ROUTE`, yellow for `DUMPED_AT_HOPPER`, grey for `RETURNING`, orange for `ARRIVED_ON_SITE`, purple for `POUR_STARTED`, teal for `POUR_COMPLETE`, and brown for `RETURNED_TO_PLANT`, and SHALL pair each color with a distinct icon shape and the text label of the load status as specified in Requirement 44, with the hues defined as Design Tokens rather than in component code.
4. THE Dispatch Dashboard SHALL display the GPS coordinates of each truck's last reported position on an embedded map view.
5. WHEN a frame is received with an invalid checksum, THE Dispatch Dashboard SHALL log the corrupted frame event with a timestamp and SHALL NOT update the fleet state from the corrupted frame.
6. THE Dispatch Dashboard SHALL display the total count of valid frames received and the total count of discarded frames in the current session.
7. THE Dispatch Dashboard SHALL display the count of valid frames received per Channel (`RADIO` and `INTERNET`) in the current session.
8. WHEN the same Frame ID is received over both Channels, THE Dispatch Dashboard SHALL display the frame once in the frame list and SHALL count the frame once in the per-Channel counts, attributed to the Channel on which the frame was first received.
9. WHEN the AFSK Decoder emits a valid frame, THE Dispatch Dashboard SHALL submit the frame to the backend for ingest with the Channel set to `RADIO`.

---

### Requirement 7: Real-Time Multi-Client Synchronization

**User Story:** As a dispatch office operator, I want all browser sessions on the LAN to show the same live fleet state so that multiple dispatchers can monitor the fleet simultaneously.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL connect to a WebSocket or SSE endpoint served by the Next.js application upon page load.
2. WHEN a decoded frame is processed by any connected Dispatch Dashboard client, THE Sync Server SHALL broadcast the frame to all other connected clients within 150 milliseconds.
3. WHEN a new Dispatch Dashboard client connects, THE Sync Server SHALL transmit the current fleet state snapshot to that client before streaming new events.
4. IF the WebSocket or SSE connection is interrupted, THEN THE Dispatch Dashboard SHALL display a disconnected indicator and SHALL attempt automatic reconnection at 5-second intervals.
5. THE Sync Server SHALL support a minimum of 10 concurrent Dispatch Dashboard client connections on a single LAN.
6. WHEN the Sync Server receives a frame, THE Sync Server SHALL de-duplicate frames with an identical Frame ID to prevent duplicate fleet state updates.
7. WHEN the Ingest Endpoint accepts a new frame over the internet, THE Sync Server SHALL broadcast the frame, tagged with the `INTERNET` Channel, to all connected Dispatch Dashboard clients within 150 milliseconds.
8. WHEN the Sync Server broadcasts a frame, THE Sync Server SHALL include the Channel on which the frame was first received.

---

### Requirement 8: Kiro Crew Agent Inventory Sync

**User Story:** As a plant operator, I want aggregate inventory levels to update automatically when dump trucks log "Dumped at Hopper" so that I can track stock without manual entry.

#### Acceptance Criteria

1. WHEN a Dispatch Frame with load status `DUMPED_AT_HOPPER` is processed by the Kiro Crew Agent, THE Kiro Crew Agent SHALL increment the inventory level of the destination plant's aggregate stock by the Net Tonnage carried by the Linked LOADED Frame, and WHEN no Linked LOADED Frame carrying a Net Tonnage exists, THE Kiro Crew Agent SHALL increment the inventory level by the configured nominal load tonnage for the reporting call sign and SHALL record the haul with the Tonnage Source `ESTIMATED`.
2. THE Kiro Crew Agent SHALL maintain separate inventory counters for quartzite stock (sourced from `TAPANA_QTZ`) and blue limestone stock (sourced from `MARACAS_LMS`) at each plant destination.
3. WHEN the inventory level of any aggregate type at any plant falls below the configured low-stock threshold, THE Kiro Crew Agent SHALL emit a low-stock alert event containing the plant code, aggregate type, current level, and threshold value.
4. THE Dispatch Dashboard SHALL display all active low-stock alert events prominently, with the plant code and aggregate type clearly labeled.
5. WHEN a low-stock alert is acknowledged by a dispatcher, THE Dispatch Dashboard SHALL mark the alert as acknowledged and SHALL remove it from the prominent alert display.
6. THE Kiro Crew Agent SHALL persist all inventory state changes to MySQL through the Database Layer so that inventory levels survive a Dispatch Dashboard page reload and a server restart.

---

### Requirement 9: Kiro Crew Agent Demurrage Billing

**User Story:** As a fleet manager, I want demurrage to be automatically calculated when a truck waits beyond its allowed free time so that billing is accurate and requires no manual tracking.

#### Acceptance Criteria

1. WHEN a Dispatch Frame with load status `LOADED` is received for a dump truck, THE Kiro Crew Agent SHALL record the loading timestamp for that call sign and begin tracking waiting time.
2. WHEN a Dispatch Frame with load status `EN_ROUTE` is received, THE Kiro Crew Agent SHALL record the departure timestamp for that call sign.
3. WHEN the elapsed time between the `LOADED` timestamp and the `EN_ROUTE` timestamp for a call sign exceeds the configured free-time allowance, THE Kiro Crew Agent SHALL compute the demurrage charge as the excess minutes multiplied by the configured per-minute demurrage rate.
4. THE Kiro Crew Agent SHALL emit a demurrage event containing the call sign, loading site, free time allowance, actual wait time, excess minutes, and computed charge.
5. THE Dispatch Dashboard SHALL display all demurrage events in a billing log, showing all fields from the demurrage event.
6. THE Kiro Crew Agent SHALL persist all demurrage events to MySQL through the Database Layer so that the billing log survives a Dispatch Dashboard page reload and a server restart.
7. WHEN the On-Site Wait of a ready-mix Delivery Ticket is recorded as specified in Requirement 36 and exceeds the configured Site Free Time, THE Kiro Crew Agent SHALL compute the Site Demurrage as the excess minutes, determined as in criterion 3, multiplied by the configured per-minute Site Demurrage rate.
8. WHEN the Kiro Crew Agent computes a Site Demurrage, THE Kiro Crew Agent SHALL emit a demurrage event containing the call sign, the Ticket ID, the job site name as the site, the Site Free Time, the actual On-Site Wait, the excess minutes, and the computed charge, and SHALL persist and display the event as specified in criteria 5 and 6.

---

### Requirement 10: Kiro Crew Agent Tonnage Logging

**User Story:** As a fleet manager, I want every completed haul to be logged with material type and the driver-entered tonnage, marked as estimated when no entered tonnage exists, so that I have an auditable record of all deliveries.

#### Acceptance Criteria

1. WHEN a Dispatch Frame with load status `DUMPED_AT_HOPPER` is received, THE Kiro Crew Agent SHALL create a tonnage log entry containing: call sign, source code, destination code, tonnage, Tonnage Source, Scale Ticket Number (when carried by the Linked LOADED Frame), GPS coordinates from the frame, and timestamp, where the tonnage is the Net Tonnage carried by the Linked LOADED Frame with the Tonnage Source `ENTERED`, or the configured nominal tonnage with the Tonnage Source `ESTIMATED` when no Linked LOADED Frame carrying a Net Tonnage exists.
2. THE Kiro Crew Agent SHALL associate each tonnage log entry with the most recent `LOADED` frame from the same call sign to link loading and delivery events.
3. THE Dispatch Dashboard SHALL display the cumulative tonnage delivered per source-destination pair for the current operational day.
4. THE Kiro Crew Agent SHALL persist all tonnage log entries to MySQL through the Database Layer so that the delivery record survives a Dispatch Dashboard page reload and a server restart.
5. THE Dispatch Dashboard SHALL display, for each tonnage log entry, the tonnage, the Tonnage Source (`ENTERED` or `ESTIMATED`), the Scale Ticket Number when present, and an indicator when the entry has been corrected as specified in Requirement 30.
6. THE Dispatch Dashboard SHALL display the cumulative tonnage of Requirement 10 criterion 3 together with the portion of that tonnage whose Tonnage Source is `ESTIMATED`.
7. THE Kiro Crew Agent SHALL use the same tonnage and Tonnage Source for the tonnage log entry as for the inventory increment of Requirement 8 criterion 1.

---

### Requirement 11: Kiro Crew Agent Concrete Hydration Countdown

**User Story:** As a dispatcher, I want a hydration countdown displayed for every active ready-mix truck load so that I can alert drivers before concrete exceeds its maximum allowable age.

#### Acceptance Criteria

1. WHEN a Dispatch Frame with load status `LOADED` is received from a ready-mix truck call sign, THE Kiro Crew Agent SHALL start a hydration countdown timer for that call sign set to the configured maximum concrete age in minutes.
2. WHILE a hydration countdown is active, THE Dispatch Dashboard SHALL display the remaining time for the corresponding call sign, updating at 1-minute intervals.
3. WHEN the remaining hydration time for a call sign reaches the configured warning threshold (default: 30 minutes before expiry), THE Kiro Crew Agent SHALL emit a hydration warning event for that call sign.
4. WHEN a Dispatch Frame with load status `POUR_COMPLETE` is received from a ready-mix truck call sign, THE Kiro Crew Agent SHALL cancel the active hydration countdown for that call sign, as specified in Requirement 36.
5. WHEN the hydration countdown for a call sign reaches zero without a `POUR_COMPLETE` frame being received, THE Kiro Crew Agent SHALL emit a hydration expiry event for that call sign.
6. THE Dispatch Dashboard SHALL display hydration warning and expiry events as prominent alerts, identified by call sign and remaining time.
7. THE Kiro Crew Agent SHALL persist all active hydration countdown timers and all hydration warning and expiry events to MySQL through the Database Layer so that active timers resume with correct remaining time after a server restart.
8. WHERE a Delivery Ticket for the call sign has the Ticket Status `SENT` or `ACKNOWLEDGED` and a batch time at or before the timestamp of the `LOADED` frame, WHEN a Dispatch Frame with load status `LOADED` is received from a ready-mix truck call sign, THE Kiro Crew Agent SHALL set the hydration countdown expiry to the batch time of that ticket (the latest such batch time when several tickets qualify) plus the configured maximum concrete age, instead of the timestamp of the `LOADED` frame plus the configured maximum concrete age.
9. IF the expiry computed under criterion 8 is at or before the time the `LOADED` frame is processed, THEN THE Kiro Crew Agent SHALL emit a hydration expiry event for the call sign at once, and IF the remaining time is greater than zero and at or below the warning threshold, THEN THE Kiro Crew Agent SHALL emit a hydration warning event at once.

---

### Requirement 12: Protocol Property-Based Testing

**User Story:** As a developer, I want property-based tests for the frame protocol so that the encoder and decoder are verified to be inverses across all valid inputs.

#### Acceptance Criteria

1. THE Protocol Test Suite SHALL include a property-based test verifying that for any valid Dispatch Frame, encoding the frame to AFSK audio and then decoding the audio recovers the original frame with zero field differences.
2. THE Protocol Test Suite SHALL include a property-based test verifying that the CRC-16 checksum function produces a different value for any two Dispatch Frames that differ in at least one byte.
3. THE Protocol Test Suite SHALL include a property-based test verifying that the AFSK Encoder output for any valid frame contains no audio sample with an absolute amplitude exceeding 1.0 (normalized float).
4. THE Protocol Test Suite SHALL include a property-based test verifying that frames with any single-byte corruption in the payload are detected and rejected by the AFSK Decoder checksum verification.
5. THE Protocol Test Suite SHALL be implemented in TypeScript using fast-check with Vitest and SHALL run as part of the project's standard test command.
6. THE Protocol Test Suite SHALL include a property-based test verifying that, for any two valid latitude/longitude pairs, the Haversine Computation returns a distance that is non-negative, equals zero for identical points, is symmetric when the two points are swapped, and does not exceed half the Earth's circumference (approximately 20,015 km).
7. THE Protocol Test Suite SHALL include a property-based test verifying that, for any two valid latitude/longitude pairs, the Haversine Computation returns an initial bearing in the range 0 (inclusive) to 360 (exclusive) degrees, and that moving from the first point along the returned bearing by the returned distance arrives within 1 meter of the second point.
8. THE Protocol Test Suite SHALL include a property-based test verifying that submitting the same Frame ID to the Database Layer any number of times results in exactly one stored frame row and exactly one set of Kiro Crew Agent state changes.
9. THE Protocol Test Suite SHALL include a property-based test verifying that, for any valid Dispatch Frame, the Frame ID derived from the encoded frame bytes equals the Frame ID derived from the original call sign, Sequence Number, and timestamp, including after an AFSK encode and decode round-trip.
10. THE Protocol Test Suite SHALL include a property-based test verifying that, for any valid Dispatch Frame delivered via the `INTERNET` Channel, the `RADIO` Channel, or both in any order, the system stores exactly one frame row and applies exactly one set of Kiro Crew Agent state changes.
11. THE Protocol Test Suite SHALL include a property-based test verifying that the Ingest Endpoint accepts a submitted frame whose fields conform to Requirement 3 if and only if the CRC-16 checksum of the frame is valid, and rejects frames with any single-byte corruption.
12. THE Protocol Test Suite SHALL include a property-based test verifying that, for any valid Position Beacon (any position, speed, heading, last-reported status code, and route), encoding the beacon to bytes and decoding the bytes, and encoding the beacon to AFSK audio and decoding the audio, each recover the original beacon with zero field differences and an identical Frame ID.
13. THE Protocol Test Suite SHALL include a property-based test verifying that, for any sequence of beacon due times, Status Transmission events, speed samples, and configuration values, the Beacon Scheduler starts consecutive VHF Position Beacon transmissions at least the VHF Beacon Floor apart, starts no Position Beacon while a Status Transmission is in progress, never delays a Status Transmission because of a Position Beacon, and applies a Beacon Jitter within 0 and the configured maximum.
14. THE Protocol Test Suite SHALL include a property-based test verifying that, for any sequence of Position Beacons processed by the Kiro Crew Agent, inventory, demurrage, tonnage, hydration, alert, and most recent load status state remain identical to the state before the sequence.
15. THE Protocol Test Suite SHALL include a property-based test verifying that submitting the same Position Beacon Frame ID to the Database Layer any number of times, over either Channel in any order, results in exactly one Positions Table row.
16. THE Protocol Test Suite SHALL include a property-based test verifying that, for any sequence of Position Beacons and clock times, the Driver App holds at most one undelivered Position Beacon and that beacon is never older than the Stale Beacon Age.
17. THE Protocol Test Suite SHALL include a property-based test verifying that, for any set of last-received timestamps and any current time, a truck is flagged `NO CONTACT` if and only if the elapsed time since its most recent frame or Position Beacon exceeds the No-Contact Timeout.
18. THE Protocol Test Suite SHALL include a property-based test verifying that, for any valid `LOADED` frame carrying a Net Tonnage from 0.0 to 6553.5 t in 0.1 t steps and an optional Scale Ticket Number of 0 through 16 permitted characters, encoding the frame to bytes and decoding the bytes, and encoding the frame to AFSK audio and decoding the audio, each recover the same Net Tonnage, the same Scale Ticket Number, and an identical Frame ID.
19. THE Protocol Test Suite SHALL include a property-based test verifying that, for any `LOADED` frame carrying a Net Tonnage followed by a linked `DUMPED_AT_HOPPER` frame, the Kiro Crew Agent increments the destination plant inventory of the matching aggregate type by exactly the entered Net Tonnage, creates a tonnage log entry with that tonnage, and records the Tonnage Source `ENTERED`, regardless of the configured nominal tonnage.
20. THE Protocol Test Suite SHALL include a property-based test verifying that, for any `DUMPED_AT_HOPPER` frame with no Linked LOADED Frame carrying a Net Tonnage, the Kiro Crew Agent increments the inventory by exactly the configured nominal tonnage and records the tonnage log entry with the Tonnage Source `ESTIMATED`.
21. THE Protocol Test Suite SHALL include a property-based test verifying that, for any tonnage log entry, any valid new tonnage within the Tonnage Bounds, and any number of repeated submissions of the same Tonnage Correction, the plant inventory changes by exactly the new tonnage minus the old tonnage once, and exactly one Tonnage Audit Entry is stored.
22. THE Protocol Test Suite SHALL include a property-based test verifying that, for any candidate Net Tonnage and any Tonnage Bounds, the Driver App entry validation accepts the value if and only if the value is a multiple of 0.1 t and lies within the Tonnage Bounds, inclusive, and the Ingest Endpoint accepts every such `LOADED` frame, records a Tonnage Review Alert if and only if the value lies outside the Tonnage Bounds, and never returns HTTP status 400 because of the tonnage value.
23. THE Protocol Test Suite SHALL include a property-based test verifying that, for any valid Delivery Ticket revision (any call sign, customer name, job site name, site coordinates, mix design code, volume, batch time, notes, and Fragment Size from 16 through 248), encoding the Ticket Body, splitting the Ticket Body into Ticket Downlink Frames, delivering the frames in any order with any repeated frames, and decoding the bytes, and doing the same through AFSK audio, each reassemble a Ticket Body equal to the original.
24. THE Protocol Test Suite SHALL include a property-based test verifying that, for any Ticket Downlink Frame addressed to a call sign different from the Driver App's stored call sign, the Ticket Receiver displays no ticket, stores no ticket, and sends no Ticket ACK Frame.
25. THE Protocol Test Suite SHALL include a property-based test verifying that, for any sequence of receipts of the same Ticket ID and Ticket Revision over the internet, VHF, or both in any order, the Driver App displays the ticket once.
26. THE Protocol Test Suite SHALL include a property-based test verifying that, for any retry interval, maximum attempts, and Ticket ACK Frame arrival time, the Ticket Downlink Sender starts no Ticket Delivery Attempt after the Ticket ACK Frame arrives, starts no more than the maximum attempts, and flags the ticket `UNDELIVERED` if and only if the maximum attempts are used without a Ticket ACK Frame.
27. THE Protocol Test Suite SHALL include a property-based test verifying that, for any set of Ticket Revisions of one Ticket ID received in any order and with any repeats, the Driver App displays and retains the revision with the highest Ticket Revision number.
28. THE Protocol Test Suite SHALL include a property-based test verifying that, for any valid `POUR_COMPLETE` frame (any Ticket ID, Ticket Revision, Volume Poured and Volume Returned from 0.0 to 6553.5 m³ in 0.1 m³ steps, Return Reason Code byte, and Signee Name of 0 through 32 UTF-8 bytes), encoding the frame to bytes and decoding the bytes, and encoding the frame to AFSK audio and decoding the audio, each recover the same field values and an identical Frame ID, and the bytes are identical for the internet Transport and the VHF Transport.
29. THE Protocol Test Suite SHALL include a property-based test verifying that, for any ticket volume and any Volume Poured from 0.0 m³ to the ticket volume in 0.1 m³ steps, the default Volume Returned computed by the Pour Complete Screen equals the ticket volume minus the Volume Poured exactly, in integer tenths of a cubic metre.
30. THE Protocol Test Suite SHALL include a property-based test verifying that, for any ticket volume, any Volume Tolerance, any candidate Volume Poured, any candidate Volume Returned, and any Return Reason Code, the Pour Complete Screen validation accepts the entry if and only if both volumes are non-negative multiples of 0.1 m³, the Volume Poured plus the Volume Returned does not exceed the ticket volume plus the Volume Tolerance, and a Return Reason Code other than `NONE` is selected whenever the Volume Returned is greater than zero, and that the Ingest Endpoint accepts every structurally valid `POUR_COMPLETE` frame, records a Volume Review Alert if and only if the entry falls outside the Volume Tolerance or meets another condition of Requirement 36 criterion 6, and never returns HTTP status 400 because of the volume values.
31. THE Protocol Test Suite SHALL include a property-based test verifying that, for any `POUR_COMPLETE` frame delivered via the `INTERNET` Channel, the `RADIO` Channel, or both in any order and any number of times, the system stores exactly one frame row, exactly one Pour Record, and at most one Returned Concrete Record for the ticket.
32. THE Protocol Test Suite SHALL include a property-based test verifying that, for any Pour Record, any valid new Volume Poured and Volume Returned, and any number of repeated submissions of the same Volume Correction, the Pour Record holds the new values and exactly one Volume Audit Entry is stored with the old values and the new values.
33. THE Protocol Test Suite SHALL include a property-based test verifying that, for any number of `POUR_COMPLETE` frames for the same Ticket ID delivered in any order over either Channel, the Ticket Status becomes `COMPLETED` exactly once, the hydration countdown of the call sign is cancelled exactly once, and the Ticket Status never regresses to an earlier state because of a late `ARRIVED_ON_SITE` or `POUR_STARTED` frame.
34. THE Protocol Test Suite SHALL include a property-based test verifying that, for any set of `POUR_COMPLETE` frames of one Ticket ID with distinct timestamps received in any order, the Pour Record holds the Volume Poured, the Volume Returned, and the Return Reason Code of the frame with the latest timestamp.

---

### Requirement 13: System Configuration

**User Story:** As a fleet administrator, I want all nominal tonnage values, demurrage rates, low-stock thresholds, and plant configurations to be defined in a single configuration file so that operational parameters can be updated without code changes.

#### Acceptance Criteria

1. THE System Configuration SHALL define a nominal load tonnage (in metric tonnes) for each call sign or vehicle class.
2. THE System Configuration SHALL define a free-time allowance (in minutes) and a per-minute demurrage rate (in TTD) for each loading site.
3. THE System Configuration SHALL define a low-stock threshold (in metric tonnes) for quartzite and blue limestone at each plant destination.
4. THE System Configuration SHALL define the maximum concrete age (in minutes) and the hydration warning threshold (in minutes) for ready-mix truck loads.
5. THE System Configuration SHALL be a TypeScript file that exports a typed configuration object, ensuring compile-time validation of all operational parameters.
6. WHEN the System Configuration is updated, THE Kiro Crew Agent SHALL apply the new parameter values to all subsequently processed dispatch events without requiring a server restart.
7. THE System Configuration SHALL define Site Coordinates (latitude and longitude in decimal degrees) for Tapana quarry, Maracas St. Joseph quarry, the block plant, and concrete plants 1 through 5.
8. THE System Configuration SHALL define the MySQL Connection Pool size, the connection retry maximum attempts, the initial retry delay in milliseconds, and the maximum retry delay in milliseconds.
9. THE System Configuration SHALL exclude the MySQL password and all other MySQL credentials.
10. THE Database Layer SHALL read the MySQL host, port, user, and password from environment variables.
11. THE System Configuration SHALL define the Reachability Check timeout in milliseconds, with a default of 2000.
12. THE System Configuration SHALL define the internet send timeout in milliseconds, with a default of 5000.
13. THE System Configuration SHALL define the backend base URL used by the Driver App for the Reachability Check and the Ingest Endpoint.
14. THE System Configuration SHALL define a boolean flag that enables or disables automatic Outbox re-send over the internet, with a default of disabled.
15. THE System Configuration SHALL define the Moving Beacon Interval in seconds (default 60), the Stationary Beacon Interval in seconds (default 300), and the Stationary Speed Threshold in km/h (default 5).
16. THE System Configuration SHALL define the VHF Beacon Floor in seconds (default 120).
17. THE System Configuration SHALL define the maximum Beacon Jitter in seconds (default 15) and the Channel Activity Detector quiet period in milliseconds (default 2000).
18. THE System Configuration SHALL define the Stale Beacon Age in seconds (default 120) and the maximum GPS fix age for a Position Beacon in seconds (default 30).
19. THE System Configuration SHALL define the No-Contact Timeout in seconds (default 600).
20. THE System Configuration SHALL define Position Retention in days (default 30).
21. THE System Configuration SHALL define the Vehicle Class of each call sign and, for each Vehicle Class of dump truck, a minimum Net Tonnage and a maximum Net Tonnage in metric tonnes, with the nominal load tonnage of criterion 1 lying within those Tonnage Bounds.
22. THE System Configuration SHALL define the Delivery Ticket retry interval in seconds (default 60), the maximum number of Ticket Delivery Attempts (default 5), the notes maximum length in bytes (default 120, at most 255), and the Fragment Size in bytes (default 100, range 16 through 248).
23. THE System Configuration SHALL define the maximum Downlink Backoff in milliseconds (default 5000), the ticket reassembly timeout in seconds (default 600), the ticket poll interval in seconds (default 15), and the maximum Delivery Ticket volume in cubic metres (default 12.0).
24. THE System Configuration SHALL define the Channel Activity Detector quiet period of criterion 17 as also applying to Ticket Downlink Frame transmission by the Transmit Station and to Ticket ACK Frame transmission over VHF by the Driver App.
25. THE System Configuration SHALL define the Volume Tolerance in cubic metres (default 0.5), applied by the Pour Complete Screen, the Kiro Crew Agent, and the Volume Correction validation.
26. THE System Configuration SHALL define the return reason list as the Return Reason Codes with their names and display labels (default: `0x01` `CUSTOMER_REFUSED`, `0x02` `SITE_NOT_READY`, `0x03` `EXCESS_ORDER`, `0x04` `REJECTED_QUALITY`, `0x05` `HYDRATION_EXPIRED`, `0x06` `OTHER`), with `0x00` `NONE` reserved for a Volume Returned of zero.
27. THE System Configuration SHALL define the Site Free Time in minutes (default 30) and the per-minute Site Demurrage rate in TTD for ready-mix site waiting.

---

### Requirement 14: MySQL Persistence

**User Story:** As a fleet administrator, I want all system state stored in MySQL with deduplication and clear outage behavior so that no delivery, billing, or inventory data is lost or double-counted.

#### Acceptance Criteria

1. THE Database Layer SHALL access MySQL 8.x through Drizzle ORM using the `mysql2` driver and a Connection Pool.
2. THE Database Layer SHALL create all tables with the InnoDB storage engine and the `utf8mb4` character set.
3. THE Database Layer SHALL store all timestamps in UTC using the `DATETIME(3)` or `TIMESTAMP(3)` column type.
4. THE Database Layer SHALL persist frames, trucks, inventory, demurrage events, tonnage log entries, hydration timers, alerts, positions, delivery tickets, Ticket Delivery Attempts, Tonnage Audit Entries, Pour Records, Returned Concrete Records, and Volume Audit Entries in MySQL.
5. THE Database Layer SHALL define schema changes as Migrations generated and applied by `drizzle-kit`.
6. THE Database Layer SHALL enforce a unique index on the `frame_id` column of the frames table.
7. WHEN a frame with a Frame ID already stored in the frames table is submitted, THE Database Layer SHALL discard the duplicate using `INSERT ... ON DUPLICATE KEY` semantics and SHALL leave inventory, demurrage, tonnage, and hydration state unchanged.
8. WHEN a new frame is ingested, THE Database Layer SHALL write the frame row and all resulting Kiro Crew Agent state changes within a single MySQL transaction.
9. IF any write within a frame ingest transaction fails, THEN THE Database Layer SHALL roll back the entire transaction.
10. THE Database Layer SHALL read the MySQL host, port, user, and password from environment variables.
11. THE Database Layer SHALL size the Connection Pool using the pool size value from the System Configuration.
12. IF a MySQL connection attempt fails, THEN THE Database Layer SHALL retry with exponential backoff between the configured initial retry delay and maximum retry delay, up to the configured maximum attempts.
13. WHEN the Dispatch Dashboard server restarts, THE Database Layer SHALL restore frames, trucks, inventory, demurrage events, tonnage log entries, hydration timers, alerts, delivery tickets, Ticket Delivery Attempts, Tonnage Audit Entries, Pour Records, Returned Concrete Records, and Volume Audit Entries from MySQL.
14. THE Ingest Endpoint SHALL be exposed through the REST API and SHALL accept Dispatch Frames submitted by the Driver App.
15. IF MySQL is unavailable when the Ingest Endpoint receives a frame, THEN THE Ingest Endpoint SHALL return HTTP status 503.
16. WHEN the Driver App receives an HTTP 503 response from the Ingest Endpoint, THE Driver App SHALL retain the frame in the Outbox and SHALL fall back to VHF transmission.
17. IF MySQL is unavailable when the Dispatch Dashboard decodes a radio frame, THEN THE Dispatch Dashboard SHALL append the frame to the Radio Frame Buffer.
18. WHEN MySQL becomes available again, THE Dispatch Dashboard SHALL flush the Radio Frame Buffer to MySQL in the order the frames were received.
19. THE Health Endpoint SHALL return the server status and the MySQL connection status.
20. IF MySQL is unavailable, THEN THE Health Endpoint SHALL report the database status as unavailable.

---

### Requirement 15: Optional Driver Directions

**User Story:** As a driver, I want to optionally open directions to my selected destination so that I can find a site when I need help, without it interfering with my one-touch status reporting.

#### Acceptance Criteria

1. THE Driver App SHALL display a "Directions" button on the one-touch transmission interface.
2. THE Driver App SHALL open the Directions Screen only in response to the driver tapping the "Directions" button.
3. WHILE the Directions Screen is closed or open, THE Driver App SHALL keep all status buttons of the Vehicle Class of the stored call sign available for one-touch transmission.
4. WHEN the driver taps the "Directions" button, THE Driver App SHALL provide directions to the currently selected destination site, which is a quarry, a plant, or a Customer Pour Site.
5. WHERE a delivery ticket supplies Site Coordinates for a Customer Pour Site, THE Driver App SHALL use those coordinates as the destination for a ready-mix truck.
6. WHEN the driver opens the Directions Screen and internet connectivity is available, THE Driver App SHALL offer a Navigation Deep Link built from the destination Site Coordinates and the current GPS position.
7. WHEN the driver taps the Navigation Deep Link, THE Driver App SHALL open the device's navigation app (Google Maps, Apple Maps, or Waze) using a universal URL.
8. WHEN the driver opens the Directions Screen and internet connectivity is unavailable, THE Driver App SHALL display Offline Directions consisting of the straight-line distance, a compass bearing arrow relative to the device heading, and an ETA estimate derived from the current speed.
9. THE Driver App SHALL compute Offline Directions from Geolocation API data using the Haversine Computation without any network request.
10. IF the current speed is zero or unavailable, THEN THE Driver App SHALL display the ETA as unavailable.
11. IF the selected destination has no Site Coordinates, THEN THE Driver App SHALL display a message stating that the destination has no coordinates and SHALL withhold the Navigation Deep Link and Offline Directions.
12. WHILE the Directions Screen is open, THE Driver App SHALL continue GPS telemetry collection and VHF transmission without interruption.
13. WHEN the driver taps the dismiss control on the Directions Screen, THE Driver App SHALL close the Directions Screen and return to the one-touch transmission interface with that single tap.
14. THE Driver App SHALL read the quarry and plant Site Coordinates from the System Configuration.
15. WHILE an Active Ticket exists, THE Driver App SHALL use the site coordinates of the Active Ticket as the destination of the Directions Screen without any driver entry, as specified in Requirement 33.

---

### Requirement 16: Hybrid Transport Selection

**User Story:** As a driver, I want my frames sent over the internet when it is available and over VHF radio otherwise, so that dispatch receives my status by the fastest available path without any extra taps.

#### Acceptance Criteria

1. WHEN the Transport Selector receives a Dispatch Frame, THE Transport Selector SHALL evaluate `navigator.onLine` before selecting a Transport.
2. WHEN `navigator.onLine` is true, THE Transport Selector SHALL perform a Reachability Check by sending a GET request to the Health Endpoint.
3. WHEN the Reachability Check receives a successful HTTP response within the configured Reachability Check timeout (default 2000 ms), THE Transport Selector SHALL select the internet Transport.
4. IF `navigator.onLine` is false, THEN THE Transport Selector SHALL select the VHF Transport and SHALL transmit the frame as AFSK audio through the AFSK Encoder.
5. IF the Reachability Check fails or does not complete within the configured Reachability Check timeout, THEN THE Transport Selector SHALL select the VHF Transport and SHALL transmit the frame as AFSK audio through the AFSK Encoder.
6. WHEN the internet Transport is selected, THE Driver App SHALL send the same Dispatch Frame, unmodified, in an HTTP POST request to the Ingest Endpoint.
7. IF an internet send fails with a network error, THEN THE Transport Selector SHALL fall back to the VHF Transport and SHALL transmit the frame as AFSK audio.
8. IF an internet send does not receive a response within the configured internet send timeout (default 5000 ms), THEN THE Transport Selector SHALL fall back to the VHF Transport and SHALL transmit the frame as AFSK audio.
9. IF the Ingest Endpoint responds with an HTTP 5xx status, including 503, THEN THE Transport Selector SHALL fall back to the VHF Transport and SHALL transmit the frame as AFSK audio.
10. WHEN the Ingest Endpoint receives a Dispatch Frame over the internet, THE Ingest Endpoint SHALL validate the frame CRC-16 checksum and SHALL process a valid frame through the same Kiro Crew Agent pipeline used for radio-decoded frames.
11. WHEN the Ingest Endpoint responds with HTTP 200 to an internet send, THE Transport Selector SHALL treat the frame as delivered and SHALL NOT transmit the frame over VHF.

---

### Requirement 17: Driver Transport Indicator

**User Story:** As a driver, I want to see which path each of my transmissions took, so that I know whether dispatch received my frame by internet or by radio.

#### Acceptance Criteria

1. WHEN a transmission completes, THE Driver App SHALL display the Transport Indicator showing `INTERNET` or `VHF` for that transmission.
2. WHEN the Transport Selector falls back from the internet Transport to the VHF Transport, THE Driver App SHALL display the Transport Indicator as `VHF` for that transmission.
3. WHILE a transmission is in progress, THE Driver App SHALL display the Transport Indicator for the Transport currently in use.
4. THE Driver App SHALL retain the Transport Indicator of the most recent transmission on the one-touch transmission interface until the next transmission begins.

---

### Requirement 18: Offline Outbox

**User Story:** As a driver, I want frames that were not confirmed delivered to be kept on my phone, so that they can be re-sent when connectivity returns and no status update is lost.

#### Acceptance Criteria

1. WHEN the Transport Selector receives a Dispatch Frame that is not a Position Beacon, THE Driver App SHALL store the frame in the Outbox in IndexedDB before attempting transmission; Position Beacons are handled as specified in Requirement 26.
2. WHEN the Ingest Endpoint responds with HTTP 200 for a frame, THE Driver App SHALL remove that frame from the Outbox.
3. WHILE a frame has not received an HTTP 200 response from the Ingest Endpoint, THE Driver App SHALL retain the frame in the Outbox, including after the frame has been transmitted over VHF.
4. WHERE the Outbox re-send flag in the System Configuration is enabled, WHEN `navigator.onLine` becomes true and a Reachability Check succeeds, THE Driver App SHALL re-send the Outbox frames to the Ingest Endpoint in ascending timestamp order.
5. WHERE the Outbox re-send flag in the System Configuration is disabled, THE Driver App SHALL retain Outbox frames without automatic re-send.
6. THE Driver App SHALL preserve the Outbox contents across page reloads and application restarts.
7. WHEN the Driver App re-sends an Outbox frame that the backend has already processed, THE Driver App SHALL treat the HTTP 200 response as delivery and SHALL remove the frame from the Outbox.
8. IF an Outbox re-send fails, THEN THE Driver App SHALL retain the frame in the Outbox.
9. THE Driver App SHALL treat a `LOADED` frame carrying a Net Tonnage, a ready-mix status frame with a load status code from `0xD0` through `0xD3`, and a Ticket ACK Frame as Dispatch Frames that are not Position Beacons, and SHALL store each in the Outbox as specified in criterion 1.

---

### Requirement 19: Frame Deduplication Across Channels

**User Story:** As a fleet manager, I want a frame that arrives by both internet and radio to be processed exactly once, so that inventory, demurrage, and tonnage are never double-counted.

#### Acceptance Criteria

1. THE Database Layer SHALL derive the Frame ID of every ingested frame from the call sign, Sequence Number, and Unix timestamp of the frame, regardless of the Channel.
2. WHEN a frame is ingested through either Channel, THE Database Layer SHALL write the frame row and all resulting Kiro Crew Agent state changes in a single MySQL transaction, as specified in Requirement 14.
3. WHEN a frame with a Frame ID already stored in the frames table arrives through either Channel, THE Database Layer SHALL discard the duplicate as specified in Requirement 14 and SHALL leave the Channel of the stored row unchanged.
4. WHEN the Ingest Endpoint receives a duplicate Frame ID, THE Ingest Endpoint SHALL return HTTP status 200 so that the Driver App treats the frame as delivered.
5. WHEN the Dispatch Dashboard receives a radio-decoded frame whose Frame ID is already stored, THE Dispatch Dashboard SHALL discard the duplicate without updating the fleet state, the frame list, or the per-Channel counts.

---

### Requirement 20: Ingest and Health Endpoints

**User Story:** As a driver app developer, I want clearly defined ingest and health endpoints, so that the Driver App can verify reachability and submit frames reliably.

#### Acceptance Criteria

1. THE Ingest Endpoint SHALL accept HTTP `POST` requests at the path `/api/frames` carrying a Dispatch Frame.
2. THE Health Endpoint SHALL accept HTTP `GET` requests at the path `/api/health`.
3. WHEN the Health Endpoint receives a GET request, THE Health Endpoint SHALL return the server status and the MySQL connection status as specified in Requirement 14.
4. WHEN the Ingest Endpoint receives a frame with a valid CRC-16 checksum and a new Frame ID, THE Ingest Endpoint SHALL process the frame and return HTTP status 200.
5. IF the Ingest Endpoint receives a frame with an invalid CRC-16 checksum, THEN THE Ingest Endpoint SHALL return HTTP status 400 and SHALL leave all stored state unchanged.
6. IF the Ingest Endpoint receives a frame whose version byte does not match the current protocol version, THEN THE Ingest Endpoint SHALL return HTTP status 400 and SHALL leave all stored state unchanged.
7. WHEN the Ingest Endpoint receives a frame with a duplicate Frame ID, THE Ingest Endpoint SHALL return HTTP status 200 as specified in Requirement 19.
8. IF MySQL is unavailable, THEN THE Ingest Endpoint SHALL return HTTP status 503 as specified in Requirement 14.
9. WHEN the Ingest Endpoint accepts a new frame, THE Ingest Endpoint SHALL record the Channel of the frame as `INTERNET`.

---

### Requirement 21: REST API Queries

**User Story:** As a dispatcher or integrator, I want REST endpoints for fleet state, frame history, reports, inventory, and alerts, so that dashboards and external tools can read system state from MySQL.

#### Acceptance Criteria

1. WHEN a client sends `GET /api/fleet`, THE REST API SHALL return the fleet snapshot containing each truck's call sign, most recent load status, last GPS position, and last frame timestamp.
2. WHEN a client sends `GET /api/frames`, THE REST API SHALL return stored frames sorted by timestamp descending, each including the Frame ID and the Channel.
3. WHEN a client sends `GET /api/frames` with `limit` and `offset` query parameters, THE REST API SHALL return the requested page of frames.
4. WHEN a client sends `GET /api/reports` with `from` and `to` query parameters in ISO 8601 UTC format, THE REST API SHALL return the demurrage events (including Site Demurrage events), tonnage log entries, Pour Records, and Returned Concrete Records whose timestamps fall within the inclusive date range.
5. WHEN a client sends `GET /api/inventory`, THE REST API SHALL return the current inventory level of each aggregate type at each plant.
6. WHEN a client sends `GET /api/alerts`, THE REST API SHALL return the low-stock, hydration warning, hydration expiry, Tonnage Review, and Volume Review alerts with their acknowledgement state.
7. IF a query parameter is missing, malformed, or describes a range where `from` is later than `to`, THEN THE REST API SHALL return HTTP status 400 with an error description.
8. IF MySQL is unavailable, THEN THE REST API SHALL return HTTP status 503 for each query endpoint.
9. WHEN a client sends `GET /api/reports`, THE REST API SHALL include in each returned tonnage log entry the tonnage, the Tonnage Source, the Scale Ticket Number when present, and the corrected indicator specified in Requirement 30.

---

### Requirement 22: Periodic Position Beacons

**User Story:** As a dispatcher, I want each truck to report its GPS position automatically at regular intervals, so that I can see where trucks are even when drivers have not tapped a status button.

#### Acceptance Criteria

1. WHEN a driver selects a call sign, THE Beacon Scheduler SHALL start beaconing and set the Beaconing State to `ACTIVE`.
2. WHILE the Beaconing State is `ACTIVE` and the current speed is at or above the Stationary Speed Threshold, THE Beacon Scheduler SHALL assemble a Position Beacon at each Moving Beacon Interval.
3. WHILE the Beaconing State is `ACTIVE` and the current speed is below the Stationary Speed Threshold, THE Beacon Scheduler SHALL assemble a Position Beacon at each Stationary Beacon Interval.
4. IF the current speed is unavailable, THEN THE Beacon Scheduler SHALL treat the truck as moving.
5. WHEN the Beacon Scheduler assembles a Position Beacon, THE Driver App SHALL populate the frame as specified in Requirement 3 (criteria 10 to 12) using the current GPS latitude and longitude, speed, heading, the last-reported status code, the selected route, the current Unix timestamp, and the next Sequence Number for that call sign.
6. WHEN the Beacon Scheduler assembles a Position Beacon, THE Driver App SHALL persist the incremented Sequence Number in localStorage as specified in Requirement 5 criterion 9.
7. WHEN the Beacon Scheduler assembles a Position Beacon, THE Driver App SHALL pass the beacon to the Transport Selector.
8. THE Beacon Scheduler SHALL generate Position Beacons independently of whether the driver taps a status button.
9. WHEN the driver taps a status button, THE Beacon Scheduler SHALL leave the beacon schedule unchanged and SHALL update the last-reported status code carried by subsequent Position Beacons.

---

### Requirement 23: VHF Channel Protection for Beacons

**User Story:** As a dispatcher, I want beacons to avoid congesting the shared VHF channel, so that driver status transmissions always get through.

#### Acceptance Criteria

1. WHEN the Transport Selector selects the internet Transport for a Position Beacon, THE Driver App SHALL apply the Beacon Interval without the VHF Beacon Floor, the Channel Activity Detector check, or Beacon Jitter.
2. WHEN the Transport Selector selects the VHF Transport for a Position Beacon, THE Beacon Scheduler SHALL defer transmission until at least the VHF Beacon Floor has elapsed since the start of the previous VHF Position Beacon transmission.
3. WHERE the Channel Activity Detector is available, THE Beacon Scheduler SHALL begin a VHF Position Beacon transmission only after no carrier or audio activity has been detected on the radio audio input for the configured quiet period.
4. WHERE the Channel Activity Detector is unavailable, THE Beacon Scheduler SHALL delay each VHF Position Beacon transmission by a random Beacon Jitter between 0 and the configured maximum jitter.
5. WHILE a Status Transmission is in progress, THE Beacon Scheduler SHALL withhold every Position Beacon transmission.
6. WHEN the driver taps a status button while a Position Beacon is pending, THE Beacon Scheduler SHALL delay the pending beacon until the Status Transmission completes.
7. WHEN the driver taps a status button while a Position Beacon is being emitted as AFSK audio, THE Driver App SHALL abort the beacon audio and SHALL begin the Status Transmission within 50 milliseconds.
8. WHILE a Position Beacon is being transmitted, THE Driver App SHALL keep all status buttons of the Vehicle Class of the stored call sign enabled.
9. WHEN a delayed Position Beacon becomes eligible for VHF transmission, THE Beacon Scheduler SHALL replace the delayed beacon with a Position Beacon assembled from the current GPS fix, as specified in Requirement 26.
10. THE Driver App SHALL display the Transport Indicator for each Position Beacon as specified in Requirement 17, without displaying the Status Transmission confirmation.

---

### Requirement 24: Beacon GPS Acquisition and Battery Considerations

**User Story:** As a driver, I want the app to keep tracking my position reliably and tell me when it cannot, so that I know whether dispatch can see me.

#### Acceptance Criteria

1. WHILE the Beaconing State is `ACTIVE`, THE Driver App SHALL track position using the Geolocation `watchPosition` API.
2. WHEN a Position Beacon is due and the latest GPS fix is older than the configured maximum GPS fix age, THE Beacon Scheduler SHALL skip that beacon and SHALL retry at the next Beacon Interval.
3. THE Driver App SHALL display the GPS status as one of `ACQUIRING`, `FIX`, or `NO FIX`, together with the age of the latest fix in seconds.
4. WHERE the Screen Wake Lock API is available, THE Driver App SHALL acquire a Wake Lock when beaconing starts and SHALL release the Wake Lock when beaconing stops.
5. WHEN the page becomes visible again after a Wake Lock was released by the browser, THE Driver App SHALL re-acquire the Wake Lock while the Beaconing State is `ACTIVE`.
6. IF the Screen Wake Lock API is unavailable or the Wake Lock request is rejected, THEN THE Driver App SHALL display a warning that the screen may lock and stop beaconing.
7. THE Driver App SHALL display a notice that beaconing pauses while the app is in the background or the screen is locked.
8. WHEN the page becomes hidden, THE Beacon Scheduler SHALL set the Beaconing State to `SUSPENDED`.
9. WHEN the page becomes visible while the Beaconing State is `SUSPENDED`, THE Beacon Scheduler SHALL set the Beaconing State to `ACTIVE` and SHALL assemble a Position Beacon at once if a Beacon Interval has elapsed since the previous beacon.
10. WHEN beaconing stops, THE Driver App SHALL clear the `watchPosition` watch.

---

### Requirement 25: Beaconing Control and Lifecycle

**User Story:** As a driver, I want to pause beaconing with one tap and have it start and stop with my shift, so that I stay in control without extra steps.

#### Acceptance Criteria

1. THE Driver App SHALL display a single pause/resume control for beaconing on the one-touch transmission interface.
2. WHEN the driver taps the pause/resume control while the Beaconing State is `ACTIVE`, THE Beacon Scheduler SHALL set the Beaconing State to `PAUSED` and SHALL discard any pending Position Beacon.
3. WHEN the driver taps the pause/resume control while the Beaconing State is `PAUSED`, THE Beacon Scheduler SHALL set the Beaconing State to `ACTIVE` and SHALL assemble a Position Beacon at once.
4. WHILE the Beaconing State is `PAUSED`, THE Driver App SHALL keep all status buttons of the Vehicle Class of the stored call sign available for Status Transmissions.
5. THE Driver App SHALL display the Beaconing State on the one-touch transmission interface at all times.
6. THE Driver App SHALL persist the `PAUSED` state in localStorage under the key `ghostlink_beacon_paused`.
7. WHEN the Driver App is launched with a stored call sign, THE Beacon Scheduler SHALL start in the persisted state, or `ACTIVE` if no state was persisted.
8. WHEN the driver selects "Change Driver" or logs out, THE Beacon Scheduler SHALL set the Beaconing State to `STOPPED`, SHALL discard any pending Position Beacon, and SHALL release the Wake Lock and the `watchPosition` watch.

---

### Requirement 26: Stale Beacon Handling

**User Story:** As a dispatcher, I want only fresh positions delivered, so that old beacons never overwrite a truck's current position.

#### Acceptance Criteria

1. WHILE a Position Beacon is undelivered, THE Driver App SHALL hold the beacon in a single pending slot in IndexedDB.
2. WHEN the Beacon Scheduler assembles a new Position Beacon while another is pending, THE Driver App SHALL replace the pending beacon so that only the latest Position Beacon is held.
3. WHEN a pending Position Beacon is older than the Stale Beacon Age, THE Driver App SHALL discard the beacon.
4. WHEN the Ingest Endpoint responds with HTTP 200 for a Position Beacon, THE Driver App SHALL remove the beacon from the pending slot.
5. WHEN a Position Beacon transmission over VHF completes, THE Driver App SHALL remove the beacon from the pending slot.
6. WHERE the Outbox re-send flag is enabled, THE Driver App SHALL re-send a pending Position Beacon only if the beacon is not older than the Stale Beacon Age.
7. THE Driver App SHALL keep Position Beacons out of the Outbox queue of Status Transmission frames.

---

### Requirement 27: Dashboard Beacon Handling

**User Story:** As a dispatcher, I want beacons to move trucks on the map and refresh last-seen times without altering status or billing, so that position tracking never distorts operational records.

#### Acceptance Criteria

1. WHEN the Dispatch Dashboard receives a valid Position Beacon, THE Dispatch Dashboard SHALL update the truck's position on the embedded map and the truck's last-seen timestamp in the fleet list within 200 milliseconds.
2. WHEN the Dispatch Dashboard receives a valid Position Beacon, THE Dispatch Dashboard SHALL leave the truck's most recent load status and its color-coded indicator unchanged.
3. THE Kiro Crew Agent SHALL exclude Position Beacons from inventory, demurrage, tonnage, hydration, and alert processing.
4. THE Dispatch Dashboard SHALL count Position Beacons per Channel separately from the valid Status Transmission counts of Requirement 6.
5. WHEN the Sync Server receives a Position Beacon, THE Sync Server SHALL broadcast the beacon, tagged with the Channel on which the beacon was first received, to all connected Dispatch Dashboard clients within 150 milliseconds.
6. WHEN the Dispatch Dashboard receives a Position Beacon whose Frame ID is already stored, THE Dispatch Dashboard SHALL discard the duplicate without updating the position, the last-seen timestamp, or the counts.
7. WHEN the Dispatch Dashboard receives a Position Beacon whose timestamp is earlier than the truck's latest stored position timestamp, THE Dispatch Dashboard SHALL store the beacon and SHALL leave the displayed current position unchanged.
8. WHEN the Ingest Endpoint receives a Position Beacon with a valid CRC-16 checksum and a new Frame ID, THE Ingest Endpoint SHALL process the beacon, record the Channel as `INTERNET`, and return HTTP status 200.
9. WHEN the AFSK Decoder emits a valid Position Beacon, THE Dispatch Dashboard SHALL submit the beacon to the backend for ingest with the Channel set to `RADIO`.

---

### Requirement 28: Position Persistence, Retention, and No-Contact Detection

**User Story:** As a fleet manager, I want position history stored with a retention policy and silent trucks flagged, so that I can review routes and detect lost contact.

#### Acceptance Criteria

1. WHEN a new Position Beacon is ingested, THE Database Layer SHALL write a row to the Positions Table containing the Frame ID, call sign, latitude, longitude, speed, heading, last-reported status code, source code, destination code, frame timestamp in UTC `DATETIME(3)`, Channel, and received time.
2. THE Database Layer SHALL enforce a unique index on the `frame_id` column of the Positions Table.
3. WHEN a Position Beacon with a Frame ID already stored in the Positions Table is submitted, THE Database Layer SHALL discard the duplicate using `INSERT ... ON DUPLICATE KEY` semantics.
4. WHEN a new Position Beacon is ingested, THE Database Layer SHALL write the Positions Table row and the truck's last-seen update within a single MySQL transaction, and SHALL roll back the transaction if either write fails.
5. THE Database Layer SHALL create the Positions Table with the InnoDB storage engine and the `utf8mb4` character set through a `drizzle-kit` Migration.
6. WHEN the Database Layer runs its daily retention job, THE Database Layer SHALL delete Positions Table rows older than Position Retention.
7. IF MySQL is unavailable when the Dispatch Dashboard decodes a radio Position Beacon, THEN THE Dispatch Dashboard SHALL append the beacon to the Radio Frame Buffer as specified in Requirement 14.
8. WHEN the elapsed time since the last frame or Position Beacon received from a call sign exceeds the No-Contact Timeout, THE Dispatch Dashboard SHALL flag the truck as `NO CONTACT` in the fleet list and on the map.
9. WHEN a frame or Position Beacon is received from a truck flagged `NO CONTACT`, THE Dispatch Dashboard SHALL remove the flag.
10. WHEN a client sends `GET /api/positions` with a `callSign` query parameter and optional `from`, `to`, `limit`, and `offset` query parameters, THE REST API SHALL return the stored positions for that call sign sorted by timestamp descending.
11. WHEN a client sends `GET /api/fleet`, THE REST API SHALL include in each truck entry the last-seen timestamp and the `NO CONTACT` flag, as an addition to the fields of Requirement 21.
12. IF a `GET /api/positions` query parameter is missing, malformed, or describes a range where `from` is later than `to`, THEN THE REST API SHALL return HTTP status 400, and IF MySQL is unavailable THEN THE REST API SHALL return HTTP status 503.

---

### Requirement 29: Driver-Entered Haul Quantity

**User Story:** As a dump truck driver, I want to enter the net tonnage from the quarry scale ticket when I tap "Loaded", so that inventory and tonnage records reflect the measured load without extra steps.

#### Acceptance Criteria

1. WHEN the driver of a dump truck taps the `LOADED` button, THE Driver App SHALL open the Haul Entry Screen and SHALL withhold the `LOADED` frame until the driver confirms the entry.
2. THE Haul Entry Screen SHALL display a numeric keypad for the Net Tonnage in metric tonnes with every touch target at least 56 CSS pixels high and wide, a source code selector offering `TAPANA_QTZ` (quartzite) and `MARACAS_LMS` (blue limestone) with the material name shown, an optional Scale Ticket Number field, a confirm control, and a cancel control.
3. WHEN the Haul Entry Screen opens, THE Haul Entry Screen SHALL prefill the Net Tonnage with the last Net Tonnage entered on the device for the stored call sign, persisted in localStorage under the key `ghostlink_last_tonnage`, or with the configured nominal load tonnage for the call sign when no value was entered before.
4. WHEN the Haul Entry Screen opens, THE Haul Entry Screen SHALL preselect the source code of the route last used as stored under Requirement 5 criterion 8.
5. THE Haul Entry Screen SHALL accept a Net Tonnage with at most one digit after the decimal point, giving a resolution of 0.1 t.
6. WHEN the driver taps the confirm control with a valid prefilled Net Tonnage and no other changes, THE Driver App SHALL complete the entry with that single tap.
7. WHEN the driver taps the confirm control with valid values, THE Driver App SHALL request a GPS fix as specified in Requirement 5 criteria 3 and 4, SHALL assemble a `LOADED` frame whose payload carries the entered Net Tonnage and the Scale Ticket Number (when entered) as specified in Requirement 3 criterion 15, whose source code is the source code selected on the Haul Entry Screen, and whose timestamp is the time of assembly, and SHALL pass the frame to the Transport Selector as specified in Requirement 5 criterion 5.
8. WHEN the driver confirms a source code that differs from the stored route, THE Driver App SHALL store the selected source code as the source of the last used route.
9. WHEN the driver confirms the entry, THE Driver App SHALL persist the entered Net Tonnage in localStorage under the key `ghostlink_last_tonnage`.
10. IF the entered Net Tonnage is zero, is not a multiple of 0.1 t, or lies outside the Tonnage Bounds of the Vehicle Class of the stored call sign, THEN THE Driver App SHALL keep the Haul Entry Screen open, SHALL display a message stating the entered value and the permitted range in metric tonnes, and SHALL NOT transmit a frame.
11. IF the entered Scale Ticket Number is longer than 16 characters or contains a character other than an ASCII letter, digit, or hyphen, THEN THE Driver App SHALL keep the Haul Entry Screen open, SHALL display a message describing the permitted format, and SHALL NOT transmit a frame.
12. WHEN the driver taps the cancel control, THE Driver App SHALL close the Haul Entry Screen without transmitting a frame and without changing the stored route or the last entered Net Tonnage.
13. THE Driver App SHALL NOT require haul entry for the `EN_ROUTE`, `DUMPED_AT_HOPPER`, and `RETURNING` status buttons, and SHALL NOT require haul entry for the `LOADED` button of a ready-mix truck, which sends a `LOADED` frame with a payload length of 0.
14. WHILE the Haul Entry Screen is open, THE Beacon Scheduler SHALL continue Position Beacons as specified in Requirements 22 and 23.
15. THE Driver App SHALL treat the confirmed `LOADED` frame as a Status Transmission for Requirements 5, 17, and 18.

---

### Requirement 30: Haul Tonnage Validation and Dispatcher Correction

**User Story:** As a dispatcher, I want out-of-range tonnage flagged for review without losing the driver's status report, and the ability to correct a haul tonnage with an audit trail, so that inventory and billing records stay accurate and traceable.

#### Acceptance Criteria

1. IF the Ingest Endpoint receives a `LOADED` frame carrying a Net Tonnage outside the Tonnage Bounds of the Vehicle Class of the call sign and otherwise valid under Requirement 3, THEN THE Ingest Endpoint SHALL accept the frame, SHALL store the frame row, SHALL record the load status, SHALL record a Tonnage Review Alert for the frame in the same MySQL transaction, and SHALL return HTTP status 200, because a radio frame rejected by the backend cannot be resent by the driver.
2. IF the Dispatch Dashboard decodes a radio `LOADED` frame carrying a Net Tonnage outside the Tonnage Bounds of the Vehicle Class of the call sign, THEN THE Dispatch Dashboard SHALL submit the frame to the backend for ingest with the Channel set to `RADIO`, and the backend SHALL process the frame as specified in criterion 1.
3. WHEN the Ingest Endpoint accepts a `LOADED` frame carrying a Net Tonnage, THE Database Layer SHALL store the Net Tonnage and the Scale Ticket Number with the frame row.
4. THE Dispatch Dashboard SHALL provide a tonnage correction control for each tonnage log entry that accepts a new tonnage in metric tonnes with a resolution of 0.1 t and the name of the correcting dispatcher.
5. WHEN a valid Tonnage Correction is submitted, THE Kiro Crew Agent SHALL, within a single MySQL transaction, update the tonnage of the tonnage log entry to the new tonnage, set the Tonnage Source to `ENTERED`, set the corrected indicator of the entry, write a Tonnage Audit Entry containing the dispatcher name, the time in UTC `DATETIME(3)`, the old tonnage, and the new tonnage, and adjust the inventory of the destination plant and aggregate type of the entry by the new tonnage minus the old tonnage.
6. IF any write within the Tonnage Correction transaction fails, THEN THE Database Layer SHALL roll back the entire transaction.
7. THE Dispatch Dashboard SHALL submit each Tonnage Correction with a unique Correction ID, and THE Kiro Crew Agent SHALL record the Correction ID of every valid Tonnage Correction, including one whose new tonnage equals the current tonnage as specified in criterion 8, and WHEN the Kiro Crew Agent receives a Tonnage Correction whose Correction ID has already been recorded, THE Kiro Crew Agent SHALL return the result of the first submission and SHALL leave the tonnage, the inventory, and the Tonnage Audit Entries unchanged.
8. IF the new tonnage equals the current tonnage of the entry, THEN THE Kiro Crew Agent SHALL return HTTP status 200, SHALL NOT write a Tonnage Audit Entry or adjust the inventory, and SHALL record the Correction ID with the returned result so that a repeated submission returns that result as specified in criterion 7.
9. IF the new tonnage is outside the Tonnage Bounds of the Vehicle Class of the call sign of the entry, or the dispatcher name is empty or longer than 64 characters, THEN THE REST API SHALL return HTTP status 400 with an error description and SHALL leave all stored state unchanged.
10. WHEN a Tonnage Correction adjusts the inventory, THE Kiro Crew Agent SHALL re-evaluate the low-stock threshold as specified in Requirement 8 criterion 3.
11. THE Database Layer SHALL retain every Tonnage Audit Entry without modification or deletion.
12. THE Dispatch Dashboard SHALL display the Tonnage Audit Entries of a tonnage log entry in ascending time order.
13. WHEN a Tonnage Correction is applied, THE Sync Server SHALL broadcast the corrected tonnage log entry and the adjusted inventory level to all connected Dispatch Dashboard clients within 150 milliseconds.
14. WHEN a client sends `POST /api/tonnage/{id}/corrections` with a Correction ID, a new tonnage, and a dispatcher name, THE REST API SHALL apply the Tonnage Correction and return HTTP status 200 with the updated tonnage log entry.
15. WHEN a client sends `GET /api/tonnage/{id}/audit`, THE REST API SHALL return the Tonnage Audit Entries of the tonnage log entry in ascending time order.
16. IF the tonnage log entry does not exist, THEN THE REST API SHALL return HTTP status 404 for the endpoints of criteria 14 and 15, and IF MySQL is unavailable THEN THE REST API SHALL return HTTP status 503.
17. WHEN a `DUMPED_AT_HOPPER` frame is linked to a `LOADED` frame that carries a Tonnage Review Alert, THE Kiro Crew Agent SHALL treat the Linked LOADED Frame as carrying no Net Tonnage, SHALL apply Requirement 8 criterion 1 and Requirement 10 criterion 1 with the configured nominal tonnage and the Tonnage Source `ESTIMATED`, and SHALL associate the Tonnage Review Alert with the created tonnage log entry.
18. THE Dispatch Dashboard SHALL display each unacknowledged Tonnage Review Alert prominently with the call sign, the reported Net Tonnage, the Tonnage Bounds, and a link to the tonnage correction control of the associated tonnage log entry, and WHEN a Tonnage Correction is applied to that entry or a dispatcher acknowledges the alert, THE Dispatch Dashboard SHALL mark the alert as resolved.
19. IF a Tonnage Correction carries a Correction ID that was first recorded for a different tonnage log entry, THEN THE REST API SHALL return HTTP status 409 with an error description and SHALL leave the tonnage, the inventory, and the Tonnage Audit Entries unchanged, and criterion 7 applies only to a repeat on the same entry.

---

### Requirement 31: Delivery Ticket Management and Lifecycle

**User Story:** As a dispatcher or batch plant operator, I want to create, update, and cancel ready-mix delivery tickets on the dashboard and track each ticket's status, so that the target truck receives accurate delivery instructions.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL provide a form to create a Delivery Ticket with the fields: Ticket ID (entered, or assigned by the Dispatch Dashboard when left blank), target call sign, customer name, job site name, site latitude and longitude, mix design code, volume in m³, batch time, optional notes, and an optional Batching Plant.
2. IF a Delivery Ticket field violates any of the following, THEN THE Dispatch Dashboard and THE REST API SHALL reject the ticket with a message naming the field: Ticket ID not in the range 1 through 4294967295 or already in use; target call sign not a provisioned ready-mix call sign; customer name or job site name empty or longer than 64 UTF-8 bytes; latitude outside −90 through 90 or longitude outside −180 through 180; mix design code empty, longer than 16 characters, or containing a non-ASCII character; volume not greater than 0, not a multiple of 0.1 m³, or greater than the configured maximum ticket volume; batch time not a valid UTC time; notes longer than the configured notes maximum length in bytes; Batching Plant, when entered, not one of `CONCRETE_PLANT_1` through `CONCRETE_PLANT_5`.
3. THE Database Layer SHALL store each Ticket Revision as a row of the tickets table with a unique index on the combination of Ticket ID and Ticket Revision, using the InnoDB storage engine, the `utf8mb4` character set, and UTC `DATETIME(3)` timestamps, created through a `drizzle-kit` Migration.
4. WHEN a Delivery Ticket is created, THE Dispatch Dashboard SHALL set Ticket Revision 1, the Ticket Status `CREATED`, and the Delivery State `PENDING`.
5. WHEN the first Ticket Delivery Attempt of a Ticket Revision starts, THE Ticket Downlink Sender SHALL set the Ticket Status `SENT` for a ticket in the Ticket Status `CREATED`.
6. WHEN a Ticket ACK Frame for the latest Ticket Revision is accepted, THE Ticket Downlink Sender SHALL set the Ticket Status `ACKNOWLEDGED` for a ticket in the Ticket Status `SENT` or `CREATED`, as specified in Requirement 32.
7. WHEN a dispatcher marks a ticket as `ARRIVED/POURING`, THE Dispatch Dashboard SHALL set that Ticket Status for a ticket in the Ticket Status `SENT` or `ACKNOWLEDGED`, and the Kiro Crew Agent SHALL set that Ticket Status automatically as specified in Requirement 36.
8. WHEN a dispatcher marks a ticket as `COMPLETED`, THE Dispatch Dashboard SHALL set that Ticket Status for a ticket in the Ticket Status `SENT`, `ACKNOWLEDGED`, or `ARRIVED/POURING`, and the Kiro Crew Agent SHALL set that Ticket Status automatically when a `POUR_COMPLETE` frame is processed as specified in Requirement 36, and WHEN a dispatcher marks a ticket already in the Ticket Status `COMPLETED` as `COMPLETED`, THE Dispatch Dashboard SHALL return success and SHALL leave the ticket unchanged.
9. WHEN a dispatcher updates a Delivery Ticket in the Ticket Status `CREATED`, `SENT`, or `ACKNOWLEDGED`, THE Dispatch Dashboard SHALL store a new Ticket Revision with the revision number incremented by 1, SHALL set the Ticket Status `CREATED` and the Delivery State `PENDING`, and SHALL start delivery of the new revision as specified in Requirement 32.
10. WHEN a dispatcher cancels a Delivery Ticket whose Ticket Status is not `COMPLETED` or `CANCELLED`, THE Dispatch Dashboard SHALL store a new Ticket Revision with the action cancel and the revision number incremented by 1, SHALL set the Ticket Status `CANCELLED`, SHALL set the Delivery State `PENDING`, and SHALL deliver the cancellation as specified in Requirement 32.
11. IF an update, cancellation, or status change is requested for a ticket whose Ticket Status does not permit the change, or whose Ticket Revision is 255, THEN THE Dispatch Dashboard and THE REST API SHALL reject the request with HTTP status 409 and an error description and SHALL leave the ticket unchanged.
12. THE Dispatch Dashboard SHALL display a ticket list showing, for each ticket, the Ticket ID, target call sign, customer name, job site name, mix design code, volume, batch time, Ticket Revision, Ticket Status, Delivery State, number of Ticket Delivery Attempts, and the Transport and time of the latest attempt.
13. WHEN a ticket has the Delivery State `UNDELIVERED`, THE Dispatch Dashboard SHALL display the ticket as a prominent alert identified by Ticket ID and target call sign.
14. WHEN a dispatcher selects resend for a ticket in the Delivery State `UNDELIVERED`, THE Ticket Downlink Sender SHALL reset the attempt count for the latest Ticket Revision, SHALL set the Delivery State `PENDING`, and SHALL start a Ticket Delivery Attempt.
15. WHEN a ticket is created, updated, cancelled, changes Ticket Status, or changes Delivery State, THE Sync Server SHALL broadcast the ticket to all connected Dispatch Dashboard clients within 150 milliseconds.
16. WHEN the Dispatch Dashboard server restarts, THE Database Layer SHALL restore all Ticket Revisions and Ticket Delivery Attempts, and THE Ticket Downlink Sender SHALL resume pending retries with the remaining retry time.

---

### Requirement 32: Ticket Downlink Transport, Acknowledgement, and Retry

**User Story:** As a dispatcher, I want tickets sent over the internet when the driver is online and over VHF otherwise, with automatic retries and acknowledgement, so that I know the driver has the ticket without a voice call.

#### Acceptance Criteria

1. WHEN a Ticket Revision is stored or a resend is requested, THE Ticket Downlink Sender SHALL start a Ticket Delivery Attempt within 2 seconds.
2. WHERE Driver Presence exists for the target call sign, THE Ticket Downlink Sender SHALL send the Ticket Delivery Attempt over the internet by pushing the complete Delivery Ticket to the ticket SSE subscription of the call sign, or by returning the ticket in the next pending-ticket poll response of the call sign.
3. WHEN `GET /api/tickets/stream` is requested with a `callSign` query parameter, THE REST API SHALL open an SSE stream carrying the latest Ticket Revision of each ticket for that call sign whose Delivery State is `PENDING` or `UNDELIVERED`, followed by new Ticket Revisions as they are stored.
4. WHEN `GET /api/tickets/pending` is requested with a `callSign` query parameter, THE REST API SHALL return the latest Ticket Revision of each ticket for that call sign whose Delivery State is `PENDING` or `UNDELIVERED`.
5. IF no Driver Presence exists for the target call sign, or the previous Ticket Delivery Attempt over the internet received no Ticket ACK Frame within the retry interval, THEN THE Ticket Downlink Sender SHALL send the next Ticket Delivery Attempt over VHF through the Transmit Station.
6. WHEN a Ticket Delivery Attempt over VHF starts, THE Transmit Station SHALL encode the Ticket Body, SHALL split the Ticket Body into Ticket Fragments of at most the configured Fragment Size as specified in Requirement 3 criteria 20 through 22, SHALL assign each Ticket Downlink Frame a Sequence Number from the downlink counter of the target call sign, and SHALL transmit the Ticket Downlink Frames in ascending fragment index order using the AFSK Encoder.
7. THE Database Layer SHALL persist the downlink Sequence Number counter of each call sign so that the counter continues after a server restart.
8. THE Dispatch Dashboard SHALL allow a dispatcher to enable one client as the Transmit Station, and WHEN a client is enabled as the Transmit Station, THE Dispatch Dashboard SHALL disable the previous Transmit Station.
9. IF no Transmit Station is enabled, or the Transmit Station has no audio input permission, when a Ticket Delivery Attempt over VHF is due, THEN THE Ticket Downlink Sender SHALL record the attempt as failed, SHALL count the attempt toward the maximum number of attempts, and SHALL display a notice identifying the missing Transmit Station or audio permission.
10. WHILE the Transmit Station is receiving a frame or detects carrier or audio activity on the dispatch radio audio input, THE Transmit Station SHALL withhold every Ticket Downlink Frame transmission.
11. WHEN the dispatch radio audio input has been quiet for the configured quiet period, THE Transmit Station SHALL wait a random Downlink Backoff before each Ticket Downlink Frame transmission, and IF activity is detected during the Downlink Backoff, THEN THE Transmit Station SHALL restart the wait from the end of the activity.
12. WHEN the Ingest Endpoint receives a Ticket ACK Frame with a valid CRC-16 checksum, a payload conforming to Requirement 3 criterion 24, and a new Frame ID, THE Ingest Endpoint SHALL process the frame, record the Channel, and return HTTP status 200.
13. WHEN a Ticket ACK Frame is accepted for the target call sign and the latest Ticket Revision of a ticket, THE Ticket Downlink Sender SHALL, within the frame ingest transaction of Requirement 14, set the Delivery State `DELIVERED`, record the acknowledgement time and Channel, set the Ticket Status `ACKNOWLEDGED` for a ticket in the Ticket Status `CREATED` or `SENT`, and cancel all scheduled retries of the ticket.
14. IF a Ticket ACK Frame names a Ticket Revision lower than the latest Ticket Revision, a Ticket ID that is unknown, or a call sign other than the target call sign of the ticket, THEN THE Ticket Downlink Sender SHALL leave the ticket unchanged and THE Dispatch Dashboard SHALL log the event with a timestamp.
15. IF no Ticket ACK Frame is received within the configured retry interval after the end of a Ticket Delivery Attempt and fewer than the configured maximum number of attempts have been made, THEN THE Ticket Downlink Sender SHALL start another Ticket Delivery Attempt of the latest Ticket Revision.
16. IF no Ticket ACK Frame is received within the configured retry interval after the final permitted Ticket Delivery Attempt, THEN THE Ticket Downlink Sender SHALL set the Delivery State `UNDELIVERED` and SHALL start no further Ticket Delivery Attempt for that Ticket Revision.
17. WHEN a Ticket ACK Frame for the latest Ticket Revision is accepted for a ticket in the Delivery State `UNDELIVERED`, THE Ticket Downlink Sender SHALL set the Delivery State `DELIVERED` and SHALL set the Ticket Status as specified in criterion 13.
18. WHEN a new Ticket Revision is stored, THE Ticket Downlink Sender SHALL cancel all scheduled retries of earlier Ticket Revisions of the same Ticket ID.
19. THE Database Layer SHALL persist each Ticket Delivery Attempt with the Ticket ID, Ticket Revision, attempt number, Transport, start time in UTC `DATETIME(3)`, and result.
20. THE Kiro Crew Agent SHALL exclude Ticket ACK Frames from inventory, demurrage, tonnage, hydration, and low-stock processing, and SHALL leave the most recent load status of the call sign unchanged.
21. THE Dispatch Dashboard SHALL update the last-seen timestamp of the call sign from a Ticket ACK Frame and SHALL count Ticket ACK Frames per Channel separately from the counts of Requirements 6 and 27.
22. THE Dispatch Dashboard SHALL treat a decoded Ticket Downlink Frame received from radio audio as a non-ingestible frame, SHALL NOT submit the frame to the Ingest Endpoint, and SHALL NOT change the fleet state from the frame.

---

### Requirement 33: Driver App Ticket Reception, Display, and Acknowledgement

**User Story:** As a ready-mix driver, I want my delivery ticket to appear automatically and be confirmed to dispatch without any typing, so that I know where to go and dispatch knows I have it.

#### Acceptance Criteria

1. WHEN a driver selects a call sign or the Driver App launches with a stored call sign, THE Driver App SHALL request audio input permission for the receipt of Ticket Downlink Frames over VHF.
2. WHILE audio input permission is granted and the Driver App is not emitting AFSK audio, THE Ticket Receiver SHALL decode the radio's speaker output with the AFSK Decoder.
3. IF audio input permission is denied, THEN THE Driver App SHALL continue to receive Delivery Tickets over the internet, SHALL display a persistent warning that ticket receipt over VHF is off, and SHALL offer a single-tap control to request the permission again, without blocking any other Driver App function.
4. WHILE `navigator.onLine` is true and a Reachability Check succeeds, THE Driver App SHALL hold an SSE subscription to `GET /api/tickets/stream` for the stored call sign and SHALL reconnect automatically after an interruption.
5. IF the SSE subscription cannot be established, THEN THE Driver App SHALL poll `GET /api/tickets/pending` for the stored call sign at the configured ticket poll interval.
6. THE Ticket Receiver SHALL ignore every decoded frame that is not a Ticket Downlink Frame and every Ticket Downlink Frame whose call sign differs from the stored call sign, without displaying, storing, or acknowledging the frame.
7. WHEN the Ticket Receiver receives a Ticket Downlink Frame for the stored call sign, THE Ticket Receiver SHALL reassemble the Ticket Body as specified in Requirement 3 criterion 23.
8. IF a Ticket Fragment carries a fragment count that differs from the fragment count of the fragments already held for the same Ticket ID and Ticket Revision, THEN THE Ticket Receiver SHALL discard the held fragments and the new fragment.
9. WHEN a partial Ticket Body has been held longer than the configured ticket reassembly timeout, or a Ticket Revision higher than the held revision of the same Ticket ID has been received, THE Ticket Receiver SHALL discard the partial Ticket Body.
10. WHEN the Ticket Receiver completes a Ticket Body or receives a Delivery Ticket over the internet for a Ticket ID and Ticket Revision not yet displayed and not lower than the highest Ticket Revision held for that Ticket ID, THE Driver App SHALL store the ticket in IndexedDB and display the ticket once.
11. WHEN the Ticket Receiver receives a Ticket Revision lower than the highest Ticket Revision held for the same Ticket ID, THE Ticket Receiver SHALL discard the received revision without displaying the ticket and without sending a Ticket ACK Frame.
12. WHEN the Ticket Receiver receives a Ticket ID and Ticket Revision that the Driver App has already displayed, THE Driver App SHALL NOT display the ticket again and SHALL send a Ticket ACK Frame for that Ticket ID and Ticket Revision.
13. WHEN the Driver App has displayed a Ticket Revision, THE Driver App SHALL assemble a Ticket ACK Frame without any driver action, using the stored call sign, the current GPS fix as specified in Requirement 5 criteria 3 and 4, the current Unix timestamp, the next Sequence Number for the call sign, and a payload conforming to Requirement 3 criterion 24, and SHALL pass the frame to the Transport Selector.
14. THE Driver App SHALL persist the incremented Sequence Number of a Ticket ACK Frame in localStorage as specified in Requirement 5 criterion 9.
15. THE Driver App SHALL display the Active Ticket with the customer name, job site name, mix design code, volume in m³, batch time in the device's local time, and notes, in text at least 24 CSS pixels high, and SHALL require no typing from the driver to accept the ticket.
16. WHILE an Active Ticket exists, THE Driver App SHALL set the destination of the Directions Screen to the site coordinates of the Active Ticket and SHALL leave the Directions Screen closed until the driver opens the Directions Screen as specified in Requirement 15.
17. WHEN the Ticket Receiver receives a cancellation Ticket Revision for the Active Ticket, THE Driver App SHALL display a cancellation notice naming the customer and the job site, SHALL clear the Active Ticket, SHALL restore the destination of the Directions Screen to the selected route destination, and SHALL send a Ticket ACK Frame for the cancellation revision.
18. WHEN the driver taps the dismiss control on the cancellation notice, THE Driver App SHALL close the notice with that single tap.
19. WHEN a Ticket ACK Frame is submitted to the Transport Selector and the VHF Transport is selected, THE Driver App SHALL apply the channel rules of Requirement 23 criteria 3, 4, and 5 to the Ticket ACK Frame, and SHALL NOT apply the VHF Beacon Floor.
20. WHEN the Transport Selector sends a Ticket ACK Frame, THE Driver App SHALL display the Transport Indicator for that transmission as specified in Requirement 17, without displaying the Status Transmission confirmation.
21. WHILE a ticket is received or displayed, THE Driver App SHALL keep all status buttons of the Vehicle Class of the stored call sign available for one-touch transmission.
22. THE Driver App SHALL preserve stored tickets across page reloads and application restarts.
23. WHEN the driver selects "Change Driver", THE Driver App SHALL delete the stored tickets and partial Ticket Bodies of the previous call sign.
24. WHEN the Driver App transmits a Ticket ACK Frame over VHF, THE Driver App SHALL stop decoding the radio's speaker output until the transmission completes.
25. WHEN the driver confirms a `POUR_COMPLETE` entry as specified in Requirement 35, THE Driver App SHALL clear the Active Ticket, SHALL retain that ticket as the Last Poured Ticket, and SHALL restore the destination of the Directions Screen to the selected route destination.
26. WHEN the driver selects "Change Driver", THE Driver App SHALL also delete the Last Poured Ticket and the stored pour entries of the previous call sign.

---

### Requirement 34: Delivery Ticket REST API

**User Story:** As a dispatcher or integrator, I want REST endpoints to create, update, cancel, and list delivery tickets, so that dashboards and batch plant systems can manage tickets programmatically.

#### Acceptance Criteria

1. WHEN a client sends `POST /api/tickets` with a valid Delivery Ticket, THE REST API SHALL store the ticket as Ticket Revision 1 and return HTTP status 201 with the stored ticket, including the Ticket ID.
2. WHEN a client sends `PUT /api/tickets/{ticketId}` with a valid Delivery Ticket, THE REST API SHALL store a new Ticket Revision as specified in Requirement 31 criterion 9 and return HTTP status 200 with the new revision.
3. WHEN a client sends `POST /api/tickets/{ticketId}/cancel`, THE REST API SHALL store a cancellation Ticket Revision as specified in Requirement 31 criterion 10 and return HTTP status 200 with the new revision.
4. WHEN a client sends `GET /api/tickets`, THE REST API SHALL return the latest Ticket Revision of each ticket sorted by batch time descending, each including the Ticket Status, the Delivery State, the number of Ticket Delivery Attempts, and, when a Pour Record exists, the ordered volume, the Volume Poured, the Volume Returned, and the Return Reason Code.
5. WHEN a client sends `GET /api/tickets` with any of the optional query parameters `status`, `callSign`, `from`, `to`, `limit`, and `offset`, THE REST API SHALL return the tickets matching the status, the call sign, and the inclusive batch time range in ISO 8601 UTC format, limited to the requested page.
6. WHEN a client sends `GET /api/tickets/{ticketId}`, THE REST API SHALL return the latest Ticket Revision, the history of earlier Ticket Revisions, the Ticket Delivery Attempts of the ticket, and the Pour Record of the ticket when one exists.
7. WHEN a client sends `POST /api/tickets/{ticketId}/resend` for a ticket in the Delivery State `UNDELIVERED`, THE REST API SHALL start delivery as specified in Requirement 31 criterion 14 and return HTTP status 202.
8. WHEN a client sends `PATCH /api/tickets/{ticketId}/status` with the Ticket Status `ARRIVED/POURING` or `COMPLETED`, THE REST API SHALL apply the change as specified in Requirement 31 criteria 7 and 8, including a dispatcher setting or overriding `COMPLETED` for a ticket the Kiro Crew Agent has already completed, and return HTTP status 200.
9. IF a request body or query parameter is missing, malformed, or violates Requirement 31 criterion 2, or describes a range where `from` is later than `to`, THEN THE REST API SHALL return HTTP status 400 with an error description naming the field.
10. IF the ticket does not exist, THEN THE REST API SHALL return HTTP status 404, and IF the request conflicts with the Ticket Status as described in Requirement 31 criterion 11 or with an existing Ticket ID THEN THE REST API SHALL return HTTP status 409.
11. IF MySQL is unavailable, THEN THE REST API SHALL return HTTP status 503 for each ticket endpoint.

---

### Requirement 35: Pour Complete Entry Screen

**User Story:** As a ready-mix driver, I want to confirm the volume poured with one tap when I poured the full load, and to adjust the numbers only when something was returned, so that dispatch gets accurate poured and returned volumes without typing.

#### Acceptance Criteria

1. WHEN the driver of a ready-mix truck taps the `POUR_COMPLETE` button, THE Driver App SHALL open the Pour Complete Screen and SHALL withhold the `POUR_COMPLETE` frame until the driver confirms the entry.
2. THE Pour Complete Screen SHALL display the ticket volume of the Active Ticket, a numeric keypad for the Volume Poured in m³ with every touch target at least 56 CSS pixels high and wide, the Volume Returned, a control to override the Volume Returned, the return reason list of the System Configuration as single-tap buttons, an optional Signee Name field, a confirm control, and a cancel control.
3. WHEN the Pour Complete Screen opens for an Active Ticket, THE Pour Complete Screen SHALL prefill the Volume Poured with the ticket volume of the Active Ticket and SHALL display the Volume Returned as the ticket volume minus the Volume Poured, which is 0.0 m³ for the prefilled value.
4. THE Pour Complete Screen SHALL accept a Volume Poured and a Volume Returned with at most one digit after the decimal point, giving a resolution of 0.1 m³.
5. WHILE the driver has not overridden the Volume Returned, WHEN the driver changes the Volume Poured, THE Pour Complete Screen SHALL recompute the Volume Returned as the ticket volume minus the Volume Poured and SHALL display the result within 100 milliseconds.
6. WHEN the driver overrides the Volume Returned, THE Pour Complete Screen SHALL keep the overridden value, without recomputation, for the remainder of the entry.
7. WHILE the Volume Returned is greater than 0.0 m³, THE Pour Complete Screen SHALL display the return reason buttons with none preselected and SHALL require the driver to select one Return Reason Code.
8. WHILE the Volume Returned is 0.0 m³, THE Pour Complete Screen SHALL set the Return Reason Code to `NONE` and SHALL require no reason selection.
9. WHEN the driver taps the confirm control with valid values and no other changes, THE Driver App SHALL complete the entry with that single tap.
10. IF the Volume Poured or the Volume Returned is negative or is not a multiple of 0.1 m³, or the Volume Poured plus the Volume Returned exceeds the ticket volume by more than the Volume Tolerance, or the Volume Returned is greater than zero and no Return Reason Code is selected, or the Signee Name is longer than 32 UTF-8 bytes, THEN THE Driver App SHALL keep the Pour Complete Screen open, SHALL display a message stating the entered values, the ticket volume, and the permitted maximum total, and SHALL NOT transmit a frame.
11. WHEN the driver taps the confirm control with valid values, THE Driver App SHALL request a GPS fix as specified in Requirement 5 criteria 3 and 4, SHALL assemble a `POUR_COMPLETE` frame whose payload conforms to Requirement 3 criterion 30 and carries the Ticket ID and the Ticket Revision of the Active Ticket, and SHALL pass the frame to the Transport Selector as specified in Requirement 5 criterion 5.
12. WHEN the driver taps the cancel control, THE Driver App SHALL close the Pour Complete Screen without transmitting a frame and without changing the Active Ticket.
13. WHEN the driver confirms a `POUR_COMPLETE` entry, THE Driver App SHALL persist the confirmed Volume Poured, Volume Returned, and Return Reason Code for the Ticket ID in IndexedDB.
14. WHEN the driver taps the `POUR_COMPLETE` button for a ticket that has a persisted confirmed entry, THE Pour Complete Screen SHALL prefill the Volume Poured, the Volume Returned, and the Return Reason Code with the persisted values, and the Driver App SHALL send the confirmed entry as a new `POUR_COMPLETE` frame with a new Sequence Number and the current timestamp.
15. IF no Active Ticket and no persisted confirmed entry exists when the driver taps the `POUR_COMPLETE` button, THEN THE Driver App SHALL display a notice that no ticket is active and that dispatch will enter the volumes, and WHEN the driver taps the confirm control, THE Driver App SHALL send a `POUR_COMPLETE` frame with the Ticket ID `0`, the Ticket Revision `0`, a Volume Poured of 0.0 m³, a Volume Returned of 0.0 m³, and the Return Reason Code `NONE`.
16. WHILE the Pour Complete Screen is open, THE Beacon Scheduler SHALL continue Position Beacons as specified in Requirements 22 and 23.
17. THE Driver App SHALL treat the confirmed `POUR_COMPLETE` frame as a Status Transmission for Requirements 5, 17, and 18.
18. THE Driver App SHALL read the Volume Tolerance and the return reason list from the System Configuration.

---

### Requirement 36: Kiro Crew Agent Pour Tracking

**User Story:** As a dispatcher, I want the system to record the volume poured and returned for each ticket, complete the ticket automatically, and flag suspect volumes for review, so that I do not have to enter pour data by hand and no radio report is lost.

#### Acceptance Criteria

1. WHEN a Dispatch Frame with a load status code from `0xD0` through `0xD2` is processed by the Kiro Crew Agent, THE Kiro Crew Agent SHALL link the frame to the Delivery Ticket identified by the Ticket ID in the payload and SHALL record the Ticket Revision of the payload in the Pour Record of that ticket.
2. WHEN a `ARRIVED_ON_SITE` frame is linked to a ticket, THE Kiro Crew Agent SHALL record the frame timestamp as the arrival time in the Pour Record, creating the Pour Record when none exists, and SHALL set the Ticket Status `ARRIVED/POURING` for a ticket in the Ticket Status `CREATED`, `SENT`, or `ACKNOWLEDGED`.
3. WHEN a `POUR_STARTED` frame is linked to a ticket, THE Kiro Crew Agent SHALL record the frame timestamp as the pour start time in the Pour Record, creating the Pour Record when none exists, and SHALL set the Ticket Status `ARRIVED/POURING` for a ticket in the Ticket Status `CREATED`, `SENT`, or `ACKNOWLEDGED`.
4. WHEN a `POUR_COMPLETE` frame is processed, THE Kiro Crew Agent SHALL, within the frame ingest transaction of Requirement 14, record the Volume Poured, the Volume Returned, the Return Reason Code, the Signee Name, the frame timestamp as the pour complete time, and the Channel in the Pour Record of the linked ticket, SHALL set the Ticket Status `COMPLETED` for a ticket in the Ticket Status `CREATED`, `SENT`, `ACKNOWLEDGED`, or `ARRIVED/POURING`, SHALL cancel all scheduled retries of the ticket, and SHALL cancel the active hydration countdown of the call sign, including when the frame cannot be linked to a ticket.
5. THE Kiro Crew Agent SHALL leave a Ticket Status of `CANCELLED` or `COMPLETED` unchanged when a `ARRIVED_ON_SITE`, `POUR_STARTED`, or `POUR_COMPLETE` frame is linked to the ticket, and SHALL still record the times and volumes carried by the frame in the Pour Record.
6. IF the Kiro Crew Agent processes a `POUR_COMPLETE` frame in which the Volume Poured plus the Volume Returned exceeds the ticket volume of the Ticket Revision named in the frame, or of the latest Ticket Revision when the named revision is not stored, by more than the Volume Tolerance, or the Ticket ID is `0` or names no stored ticket, or the linked ticket has the Ticket Status `CANCELLED`, or the Volume Returned is greater than zero and the Return Reason Code is `NONE` or is not in the return reason list, THEN THE Kiro Crew Agent SHALL accept the frame, SHALL store the frame row, SHALL record the volumes carried by the frame, and SHALL record a Volume Review Alert in the same MySQL transaction, because a radio frame rejected by the backend cannot be resent by the driver.
7. THE Dispatch Dashboard SHALL display each unacknowledged Volume Review Alert prominently with the call sign, the Ticket ID, the ticket volume, the Volume Poured, the Volume Returned, the Volume Tolerance, the condition that raised the alert, and a link to the volume correction control of Requirement 38, and WHEN a Volume Correction is applied to the Pour Record or a dispatcher acknowledges the alert, THE Dispatch Dashboard SHALL mark the alert as resolved.
8. WHEN the Pour Record holds both the arrival time and the pour start time, THE Kiro Crew Agent SHALL record the On-Site Wait as the pour start time minus the arrival time, and WHEN the Pour Record holds both the pour start time and the pour complete time, THE Kiro Crew Agent SHALL record the Pour Duration as the pour complete time minus the pour start time, each in whole seconds, using zero when the difference is negative.
9. WHEN the On-Site Wait is recorded, THE Kiro Crew Agent SHALL compute the Site Demurrage as specified in Requirement 9 criteria 7 and 8.
10. WHEN a frame with a load status code from `0xD0` through `0xD3` is received more than once, over either Channel in any order, THE Kiro Crew Agent SHALL process the frame once, as specified in Requirement 19.
11. WHEN a `POUR_COMPLETE` frame for a Ticket ID that already has a recorded pour complete time is processed with a frame timestamp later than the recorded pour complete time, THE Kiro Crew Agent SHALL treat the frame as a driver re-entry, SHALL replace the Volume Poured, the Volume Returned, the Return Reason Code, the Signee Name, and the pour complete time with the values of the frame, SHALL write a Volume Audit Entry with the call sign as the actor, the old values, and the new values when any value changes, and SHALL NOT repeat the Ticket Status change, the hydration cancellation, or the cancellation of retries.
12. WHEN a `POUR_COMPLETE` frame for a Ticket ID that already has a recorded pour complete time is processed with a frame timestamp equal to or earlier than the recorded pour complete time, THE Kiro Crew Agent SHALL store the frame row and SHALL leave the Pour Record unchanged.
13. THE Kiro Crew Agent SHALL exclude frames with a load status code from `0xD0` through `0xD3` from inventory and tonnage processing, SHALL record the load status of the frame as the most recent load status of the call sign, and SHALL process only `POUR_COMPLETE` frames for hydration as specified in Requirement 11.
14. WHEN the Kiro Crew Agent applies a change to a Pour Record or a Ticket Status, THE Sync Server SHALL broadcast the Pour Record and the ticket to all connected Dispatch Dashboard clients within 150 milliseconds.
15. THE Database Layer SHALL store each Pour Record as a row of the pour records table with a unique index on the Ticket ID, using the InnoDB storage engine, the `utf8mb4` character set, and UTC `DATETIME(3)` timestamps, created through a `drizzle-kit` Migration, and SHALL write the Pour Record changes of a frame within the frame ingest transaction of Requirement 14.
16. WHEN a `RETURNED_TO_PLANT` frame is linked to a ticket, THE Kiro Crew Agent SHALL record the frame timestamp as the return time in the Pour Record, creating the Pour Record when none exists, and SHALL create the Returned Concrete Record as specified in Requirement 37.

---

### Requirement 37: Returned Concrete Records

**User Story:** As a plant operator, I want a record of every load of concrete that comes back to the plant and what was done with it, so that returned concrete is not lost track of or billed twice.

#### Acceptance Criteria

1. WHEN a Pour Record holds a Volume Returned greater than zero and a return time from a `RETURNED_TO_PLANT` frame, in whichever order the two frames were processed, THE Kiro Crew Agent SHALL create exactly one Returned Concrete Record for the Ticket ID containing the Ticket ID, the plant code, the Volume Returned, the Return Reason Code, the return time, and the Disposition `PENDING`.
2. THE Kiro Crew Agent SHALL set the plant code of a Returned Concrete Record to the destination code of the `RETURNED_TO_PLANT` frame when that code is `CONCRETE_PLANT_1` through `CONCRETE_PLANT_5`, and otherwise to the Batching Plant of the ticket, and otherwise to `UNASSIGNED`.
3. WHEN a Volume Poured and Volume Returned change under Requirement 36 criterion 11 or Requirement 38 and a Returned Concrete Record exists for the ticket, THE Kiro Crew Agent SHALL update the volume and the Return Reason Code of the Returned Concrete Record in the same MySQL transaction and SHALL leave the Disposition unchanged.
4. THE Dispatch Dashboard SHALL display the Returned Concrete Records with the Ticket ID, the plant code, the volume, the Return Reason Code, the return time, and the Disposition, and SHALL display each Returned Concrete Record in the Disposition `PENDING` prominently.
5. WHEN a dispatcher submits a Disposition of `REUSED`, `WASTED`, or `CREDITED` with a dispatcher name for a Returned Concrete Record, THE Kiro Crew Agent SHALL store the Disposition, the dispatcher name, and the time in UTC `DATETIME(3)` with the Returned Concrete Record.
6. IF the Disposition is not `REUSED`, `WASTED`, or `CREDITED`, or the dispatcher name is empty or longer than 64 characters, THEN THE REST API SHALL return HTTP status 400 with an error description and SHALL leave the Returned Concrete Record unchanged.
7. THE Database Layer SHALL store each Returned Concrete Record as a row of the returned concrete table with a unique index on the Ticket ID, using the InnoDB storage engine, the `utf8mb4` character set, and UTC `DATETIME(3)` timestamps, created through a `drizzle-kit` Migration.
8. WHEN a Returned Concrete Record is created or its Disposition or volume changes, THE Sync Server SHALL broadcast the record to all connected Dispatch Dashboard clients within 150 milliseconds.

---

### Requirement 38: Volume Correction and Audit

**User Story:** As a dispatcher, I want to correct the poured and returned volumes of a ticket with a full audit trail, so that billing and returned concrete records match what actually happened on site.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL provide a volume correction control for each Pour Record that accepts a new Volume Poured and a new Volume Returned in m³ with a resolution of 0.1 m³, an optional new Return Reason Code, and the name of the correcting dispatcher.
2. WHEN a valid Volume Correction is submitted, THE Kiro Crew Agent SHALL, within a single MySQL transaction, update the Volume Poured, the Volume Returned, and the Return Reason Code of the Pour Record, set the corrected indicator of the Pour Record, write a Volume Audit Entry containing the dispatcher name, the time in UTC `DATETIME(3)`, the old values, and the new values, update the Returned Concrete Record as specified in Requirement 37 criterion 3, and resolve any Volume Review Alert of the Pour Record.
3. IF any write within the Volume Correction transaction fails, THEN THE Database Layer SHALL roll back the entire transaction.
4. THE Dispatch Dashboard SHALL submit each Volume Correction with a unique Correction ID, and THE Kiro Crew Agent SHALL record the Correction ID of every valid Volume Correction, including one whose values equal the current values as specified in criterion 5, and WHEN the Kiro Crew Agent receives a Volume Correction whose Correction ID has already been recorded, THE Kiro Crew Agent SHALL return the result of the first submission and SHALL leave the Pour Record and the Volume Audit Entries unchanged, and IF the recorded Correction ID belongs to another ticket, THEN THE Kiro Crew Agent SHALL return HTTP status 409.
5. IF the new values equal the current values of the Pour Record, THEN THE Kiro Crew Agent SHALL return HTTP status 200, SHALL NOT write a Volume Audit Entry, and SHALL record the Correction ID with the returned result so that a repeated submission returns that result as specified in criterion 4.
6. IF the new Volume Poured or the new Volume Returned is negative or not a multiple of 0.1 m³, or their sum exceeds the ticket volume by more than the Volume Tolerance, or the new Volume Returned is greater than zero and the Return Reason Code is `NONE` or not in the return reason list, or the dispatcher name is empty or longer than 64 characters, THEN THE REST API SHALL return HTTP status 400 with an error description and SHALL leave all stored state unchanged, because a dispatcher correction can be re-entered.
7. WHERE no Pour Record exists for an existing Delivery Ticket, WHEN a valid Volume Correction is submitted for the ticket, THE Kiro Crew Agent SHALL create the Pour Record with the submitted values, SHALL write a Volume Audit Entry with empty old values, and SHALL leave the Ticket Status unchanged.
8. THE Database Layer SHALL retain every Volume Audit Entry without modification or deletion, and THE Dispatch Dashboard SHALL display the Volume Audit Entries of a Pour Record in ascending time order.
9. WHEN a Volume Correction is applied, THE Sync Server SHALL broadcast the corrected Pour Record and the Returned Concrete Record to all connected Dispatch Dashboard clients within 150 milliseconds.

---

### Requirement 39: Pour Display and Volume Summaries on the Dashboard

**User Story:** As a dispatcher or manager, I want ordered, poured, and returned volumes shown per ticket and totalled per day by plant and customer, so that I can see how much concrete was delivered and how much came back.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL display in the ticket list and the ticket detail, for each ticket with a Pour Record, the ordered volume, the Volume Poured, the Volume Returned, the Return Reason Code, the On-Site Wait, the Pour Duration, the Site Demurrage charge when one exists, and an indicator when the Pour Record has been corrected as specified in Requirement 38.
2. THE Dispatch Dashboard SHALL display a daily volume summary per Batching Plant showing the sum of the ordered volume, the sum of the Volume Poured, and the sum of the Volume Returned of the Pour Records whose pour complete time falls within the operational day, with tickets that have no Batching Plant grouped as `UNASSIGNED`.
3. THE Dispatch Dashboard SHALL display a daily volume summary per customer name showing the sum of the ordered volume, the sum of the Volume Poured, and the sum of the Volume Returned of the Pour Records whose pour complete time falls within the operational day.
4. THE Dispatch Dashboard SHALL display the volumes in m³ with one digit after the decimal point.
5. WHEN a Pour Record is created or changed, THE Dispatch Dashboard SHALL update the ticket list, the ticket detail, and the daily volume summaries within 200 milliseconds of the broadcast of Requirement 36 criterion 14.
6. THE Dispatch Dashboard SHALL display the Site Demurrage events in the billing log of Requirement 9 criterion 5 with the Ticket ID.

---

### Requirement 40: Pour and Returned Concrete REST API

**User Story:** As a dispatcher or integrator, I want REST endpoints for pour records, returned concrete, volume corrections, and volume reports, so that dashboards and billing systems can read and correct volume data programmatically.

#### Acceptance Criteria

1. WHEN a client sends `GET /api/pours`, THE REST API SHALL return the Pour Records sorted by pour complete time descending, and WHEN the optional query parameters `callSign`, `ticketId`, `from`, `to`, `limit`, and `offset` are present, THE REST API SHALL return the Pour Records matching the call sign, the Ticket ID, and the inclusive pour complete time range in ISO 8601 UTC format, limited to the requested page.
2. WHEN a client sends `GET /api/pours/{ticketId}`, THE REST API SHALL return the Pour Record of the ticket with the ordered volume, the Volume Poured, the Volume Returned, the Return Reason Code, the Signee Name, the arrival time, the pour start time, the pour complete time, the On-Site Wait, the Pour Duration, and the corrected indicator.
3. WHEN a client sends `GET /api/pours/{ticketId}/audit`, THE REST API SHALL return the Volume Audit Entries of the Pour Record in ascending time order.
4. WHEN a client sends `POST /api/pours/{ticketId}/corrections` with a Correction ID, a new Volume Poured, a new Volume Returned, an optional Return Reason Code, and a dispatcher name, THE REST API SHALL apply the Volume Correction as specified in Requirement 38 and return HTTP status 200 with the updated Pour Record.
5. WHEN a client sends `GET /api/returned-concrete`, THE REST API SHALL return the Returned Concrete Records sorted by return time descending, and WHEN the optional query parameters `disposition`, `plant`, `from`, `to`, `limit`, and `offset` are present, THE REST API SHALL return the records matching the Disposition, the plant code, and the inclusive return time range in ISO 8601 UTC format, limited to the requested page.
6. WHEN a client sends `PATCH /api/returned-concrete/{id}/disposition` with a Disposition and a dispatcher name, THE REST API SHALL apply the Disposition as specified in Requirement 37 criterion 5 and return HTTP status 200 with the updated record.
7. WHEN a client sends `GET /api/reports/volumes` with `from` and `to` query parameters in ISO 8601 UTC format, THE REST API SHALL return, for the inclusive date range, the sum of the ordered volume, the Volume Poured, and the Volume Returned per operational day and Batching Plant, and per operational day and customer name, together with the total Site Demurrage charge.
8. IF a request body or query parameter is missing, malformed, violates Requirement 38 criterion 6 or Requirement 37 criterion 6, or describes a range where `from` is later than `to`, THEN THE REST API SHALL return HTTP status 400 with an error description naming the field.
9. IF the ticket, the Pour Record, or the Returned Concrete Record does not exist, THEN THE REST API SHALL return HTTP status 404 for the endpoints of criteria 2, 3, 6 and, for a ticket that does not exist, criterion 4.
10. IF MySQL is unavailable, THEN THE REST API SHALL return HTTP status 503 for each endpoint of this requirement.

---

### Requirement 41: Design System and Design Tokens

**User Story:** As a developer, I want one design token source and a custom component set, so that both apps look like purpose-built industrial operations software and not like a stock component-library theme.

#### Acceptance Criteria

1. THE GhostLink codebase SHALL define the Design Tokens for color, type scale, spacing, radius, border, elevation, and motion in one TypeScript module and SHALL export the Design Tokens as CSS custom properties.
2. THE Driver App and THE Dispatch Dashboard SHALL consume the Design Tokens from that one module.
3. THE Driver App and THE Dispatch Dashboard SHALL reference every color, font size, spacing value, radius, and shadow in component code through a Design Token.
4. THE Driver App and THE Dispatch Dashboard SHALL build interactive components (dialog, menu, tabs, select, tooltip, toggle, and table controls) on Headless Primitives with GhostLink's own styling.
5. THE Driver App and THE Dispatch Dashboard SHALL ship no unmodified default theme of a stock component library, including shadcn/ui, Material UI, and Bootstrap.
6. WHERE a Headless Primitive or utility library is used, THE Design Tokens SHALL be the only source of its visual values.

---

### Requirement 42: Prohibited Template Patterns

**User Story:** As a product owner, I want a defined list of generic "AI template" visual patterns that are excluded, so that the interfaces look like industrial dispatch tools and a reviewer can check each item.

#### Acceptance Criteria

1. THE Driver App and THE Dispatch Dashboard SHALL use no purple, indigo, or violet gradient background and no gradient-filled text.
2. THE Driver App and THE Dispatch Dashboard SHALL render every surface without backdrop blur or frosted-glass effects.
3. THE Driver App and THE Dispatch Dashboard SHALL contain no decorative blobs, orbs, or mesh gradients.
4. THE Driver App and THE Dispatch Dashboard SHALL contain no emoji in icons, labels, buttons, or messages.
5. THE Driver App and THE Dispatch Dashboard SHALL contain no hero section, no marketing-style landing page, and no greeting such as "Welcome back!".
6. THE Design Tokens SHALL limit the corner radius to the values 0 px, 2 px, 4 px, and 6 px, and THE Driver App and THE Dispatch Dashboard SHALL use no other radius except for a circular status lamp.
7. THE Design Tokens SHALL limit the elevation values to a defined set in which no shadow has a blur radius above 8 px, and THE Driver App and THE Dispatch Dashboard SHALL use elevation only to separate overlays from the underlying content.
8. THE Driver App and THE Dispatch Dashboard SHALL contain no lorem ipsum, placeholder, or generic stock copy.
9. THE Driver App and THE Dispatch Dashboard SHALL contain no sparkle icon and no generic "AI" icon.
10. THE Dispatch Dashboard SHALL present its main screen as a multi-panel console as specified in Requirement 46 and SHALL NOT present it as a centered single-column layout.
11. THE Driver App and THE Dispatch Dashboard SHALL render all text in the font families of Requirement 43 and in no system-default font family.

---

### Requirement 43: Typography

**User Story:** As a dispatcher or driver, I want legible, consistent type with aligned numbers, so that I can read tonnage, volumes, times, and call signs quickly and without error.

#### Acceptance Criteria

1. THE Driver App and THE Dispatch Dashboard SHALL bundle their font files and serve the font files from the GhostLink server, so that all text renders with no network access to a third-party font service.
2. THE Design Tokens SHALL define IBM Plex Sans as the text font family and IBM Plex Mono as the monospace font family.
3. THE Design Tokens SHALL define a type scale of named sizes, and THE Driver App and THE Dispatch Dashboard SHALL use only those named sizes.
4. THE Driver App and THE Dispatch Dashboard SHALL render every number, including tonnage, volume, time, coordinate, speed, countdown, and Ticket ID, in a monospace or tabular-figure font setting.
5. THE Driver App and THE Dispatch Dashboard SHALL render every Call Sign and every source, destination, and load status code in the monospace font family in uppercase.
6. WHEN a number is shown in a table column, THE Dispatch Dashboard SHALL right-align the number.

---

### Requirement 44: Color and Status Semantics

**User Story:** As a dispatcher, I want a restrained palette in which color means something, so that status and alerts stand out and can be read by colour-blind users.

#### Acceptance Criteria

1. THE Design Tokens SHALL define a neutral base palette of graphite and steel greys and exactly one brand accent color.
2. THE Driver App and THE Dispatch Dashboard SHALL use status colors only to show a load status, a Severity Level, `NO CONTACT`, a hydration warning or expiry, a Tonnage Review Alert, a Volume Review Alert, or a Delivery State.
3. THE Driver App and THE Dispatch Dashboard SHALL show each status, Severity Level, and alert with a distinct icon shape and a text label in addition to its color.
4. THE Driver App and THE Dispatch Dashboard SHALL provide a text contrast ratio of at least 4.5:1 and a non-text contrast ratio of at least 3:1 in every theme, as required by WCAG 2.2 level AA.
5. THE Driver App SHALL provide a contrast ratio of at least 7:1 for primary text and button labels in Day Mode and in Night Mode.

---

### Requirement 45: Driver App In-Cab Design

**User Story:** As a driver, I want a screen I can read in sunlight, use with gloves, and operate on a bumpy road, so that I can report status safely without looking at the screen for long.

#### Acceptance Criteria

1. THE Driver App SHALL size each status button at least 64 by 64 CSS pixels and every other touch target at least 48 by 48 CSS pixels.
2. THE Driver App SHALL leave at least 12 CSS pixels between adjacent touch targets.
3. THE Driver App SHALL provide Day Mode and Night Mode.
4. WHILE the Driver App theme setting is automatic, THE Driver App SHALL select Day Mode or Night Mode from the ambient light sensor where the device provides one and otherwise from the local time, with sunset and sunrise times defined in the System Configuration.
5. WHEN the driver activates the theme toggle, THE Driver App SHALL switch between Day Mode and Night Mode, SHALL apply the choice at once, and SHALL persist the choice in localStorage.
6. WHILE Night Mode is active, THE Driver App SHALL use a maximum screen luminance lower than Day Mode, with no pure white fill larger than a status text label.
7. THE Driver App SHALL provide every function through tap input and SHALL use no hover-dependent interaction.
8. THE Driver App SHALL provide a portrait layout and a landscape layout, and SHALL keep every status button and the one-touch summary of criterion 9 fully visible without page scrolling in both orientations at a viewport of 360 by 640 CSS pixels.
9. THE Driver App SHALL display on the one-touch screen the Call Sign, the current load status, the current route, the Transport Indicator (`INTERNET` or `VHF`), the GPS fix state, the Beaconing State, and a summary of the Active Ticket.
10. WHEN the driver presses a status button, THE Driver App SHALL show a pressed state within 100 milliseconds.
11. WHEN a status transmission is handed to the Transport Selector, THE Driver App SHALL show a confirmation state that names the load status sent and the Transport Indicator.
12. WHERE the device supports the Vibration API, THE Driver App SHALL vibrate once for 50 milliseconds when a status transmission is confirmed, and THE Driver App SHALL provide a setting to turn the vibration off.
13. THE Driver App SHALL limit animation to state changes of 200 milliseconds or less and SHALL use no looping decorative animation.
14. THE Driver App SHALL render primary labels at a font size of at least 24 CSS pixels and the label text of each status button at a font size of at least 20 CSS pixels in bold weight.

---

### Requirement 46: Dispatch Dashboard Operations Console

**User Story:** As a dispatcher, I want a dense, dark operations console with persistent alerts and keyboard control, so that I can watch the whole fleet and act quickly during a long shift.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL show the map, the fleet table, the Alert Area, the ticket list, and the inventory panel together on the main screen without page scrolling at a viewport of 1920 by 1080 CSS pixels.
2. THE Dispatch Dashboard SHALL keep the main screen usable at a viewport of 1366 by 768 CSS pixels, with scrolling confined to individual panels.
3. THE Dispatch Dashboard SHALL provide a dark theme as the default and a light theme selectable by the dispatcher, and SHALL persist the selection per browser.
4. THE Dispatch Dashboard SHALL render data tables with sortable columns, a fixed header row, right-aligned tabular numbers, and a compact row height of at most 32 CSS pixels.
5. THE Dispatch Dashboard SHALL display the Alert Area at all times on the main screen.
6. THE Dispatch Dashboard SHALL assign each alert one Severity Level, and SHALL list `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry, Tonnage Review Alerts, and Volume Review Alerts in the Alert Area.
7. THE Dispatch Dashboard SHALL keep each alert in the Alert Area until the alert is resolved or the dispatcher acknowledges the alert, and SHALL NOT show any such alert only as a transient toast.
8. THE Dispatch Dashboard SHALL provide keyboard shortcuts for focusing the Alert Area, the fleet table, and the ticket list, for creating a ticket, for acknowledging the selected alert, and for toggling the theme, and SHALL list the shortcuts in a help overlay opened with the `?` key.
9. THE Dispatch Dashboard SHALL provide for every panel a designed empty state, loading state, error state, and offline state, each with a text message naming the panel and the condition.
10. WHEN a panel is loading, THE Dispatch Dashboard SHALL show a placeholder with the layout of the panel content and not a spinner alone.
11. IF the connection to the Sync Server is lost, THEN THE Dispatch Dashboard SHALL show an offline indicator on the main screen and the time of the last update on each panel.

---

### Requirement 47: Offline Map

**User Story:** As a dispatcher, I want a map that keeps working when the internet is down, so that I can still follow the fleet on a radio-only day.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL render the map from a self-hosted Vector Basemap of Trinidad and SHALL make no request to a third-party online tile service.
2. WHEN the internet connection is unavailable and the LAN to the GhostLink server is available, THE Dispatch Dashboard SHALL render the map with the same Vector Basemap.
3. THE Dispatch Dashboard SHALL display one truck marker per call sign whose shape differs by Vehicle Class and whose fill follows the load status color of Requirement 6 criterion 3, with the Call Sign as its label.
4. THE Dispatch Dashboard SHALL display a marker with a text label for each quarry, each plant, and each Customer Pour Site of an open Delivery Ticket, using a distinct marker shape for each of the three site types.
5. WHILE a truck is flagged `NO CONTACT`, THE Dispatch Dashboard SHALL display the marker of the truck with the `NO CONTACT` indicator and the time of its last position.

---

### Requirement 48: Iconography and Operational Copy

**User Story:** As a dispatcher or driver, I want consistent icons and plain operational wording, so that I read the same terms on the screen that I use on the radio and in the yard.

#### Acceptance Criteria

1. THE Driver App and THE Dispatch Dashboard SHALL use one icon set at one stroke weight for general icons.
2. THE Driver App and THE Dispatch Dashboard SHALL use custom icons, drawn in the same stroke weight, for the dump truck, the ready-mix truck, the quarry, the hopper, and the silo.
3. THE Driver App and THE Dispatch Dashboard SHALL label each load status with the operational term of the System Configuration, including "Loaded", "Dumped at Hopper", and "Pour Complete".
4. THE Driver App and THE Dispatch Dashboard SHALL show a unit with every quantity, using `t` for tonnes and `m³` for cubic metres.
5. THE Driver App and THE Dispatch Dashboard SHALL display times in 24-hour local time (America/Port_of_Spain), and THE Dispatch Dashboard SHALL state the time zone in the header of every report and export.
6. THE Driver App and THE Dispatch Dashboard SHALL write every message, label, and error in plain operational language that names the object and the condition and states the action to take, in one consistent term for each concept of the Glossary.

---

### Requirement 49: Accessibility

**User Story:** As a user with limited vision, motor control, or color perception, I want the interfaces to meet accessibility standards, so that I can operate the system with the tools I have.

#### Acceptance Criteria

1. THE Driver App and THE Dispatch Dashboard SHALL conform to WCAG 2.2 level AA.
2. THE Dispatch Dashboard SHALL provide every function through keyboard input alone, with a logical tab order.
3. THE Driver App and THE Dispatch Dashboard SHALL display a visible focus indicator with a contrast ratio of at least 3:1 and a thickness of at least 2 CSS pixels on every focusable element.
4. THE Driver App and THE Dispatch Dashboard SHALL provide an accessible name through an ARIA label on every control that has an icon and no visible text.
5. WHILE the operating system setting `prefers-reduced-motion` is set to reduce, THE Driver App and THE Dispatch Dashboard SHALL disable all non-essential animation and transitions.
6. WHEN an alert is added to the Alert Area, THE Dispatch Dashboard SHALL announce the alert to assistive technology through a live region whose politeness matches the Severity Level.
7. THE Driver App and THE Dispatch Dashboard SHALL show zero serious or critical axe-core violations on every screen in every theme.

---

### Requirement 50: UI Quality Gates

**User Story:** As a product owner, I want automated and checklist-based gates, so that no screen is marked done until it meets the visual and accessibility requirements.

#### Acceptance Criteria

1. THE GhostLink project SHALL maintain a UI Review Checklist that has one pass/fail item for each testable criterion of Requirements 42 through 49.
2. WHEN an implementation task changes a screen, THE GhostLink project SHALL require the screen to pass every item of the UI Review Checklist before the task is marked done.
3. THE GhostLink project SHALL include Playwright visual regression screenshots of every Driver App screen in Day Mode and Night Mode and in portrait and landscape orientation.
4. THE GhostLink project SHALL include Playwright visual regression screenshots of every Dispatch Dashboard screen in the dark theme and the light theme.
5. IF a visual regression screenshot differs from its approved baseline by more than the configured threshold, THEN THE build SHALL fail.
6. THE GhostLink project SHALL include a lint rule that reports any hard-coded color value, font size, or radius in component code outside the Design Tokens module.
7. IF the lint rule of criterion 6 reports a violation, THEN THE build SHALL fail.
8. THE GhostLink project SHALL run axe-core in automated tests against every screen in every theme.
9. IF axe-core reports a serious or critical violation, THEN THE build SHALL fail.
10. WHERE the application runs in development mode, THE GhostLink project SHALL serve the Style Guide at `/styleguide`, rendering every Design Token and every custom component in each theme and each state.
11. WHERE the application runs in production mode, THE GhostLink server SHALL return HTTP status 404 for `/styleguide`.
