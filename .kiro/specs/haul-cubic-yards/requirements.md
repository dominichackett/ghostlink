# Requirements Document

## Introduction

This spec changes the unit of dump truck hauls and of aggregate stockpiles in RadioKiro (GhostLink) from metric tonnes (`t`) to cubic yards (`yd³`), and fixes one defect found in the same area. The original system is specified in `.kiro/specs/radio-kiro/` and the database-backed configuration in `.kiro/specs/ghostlink-admin-maps/`. Requirement numbers prefixed "radio-kiro" or "admin-maps" refer to the `requirements.md` of those specs. The terms of both Glossaries keep their meaning here unless the Glossary of this document redefines them.

The change has two parts.

1. **Cubic yards.** A dump truck driver enters the volume of a haul in cubic yards. The Frame Protocol, the Kiro Crew Agent, the inventory (stockpile) levels, the haul log, the corrections, the System Configuration, the Settings forms, the Driver App and the Dispatch Dashboard all use cubic yards. Storage stays integer tenths, so the stored value is a count of 0.1 yd³. Ready-mix concrete volumes stay in cubic metres (`m³`).
2. **Dump with no route.** Today `onDumpedAtHopper` in `src/server/agent/inventory.ts` returns without writing anything when the aggregate or the plant cannot be determined, so a `DUMPED_AT_HOPPER` frame from a call sign with no stored route changes no inventory and raises no alert. The Driver App will require a destination plant before the frame is sent, and the server will raise a Dashboard alert instead of dropping such a frame.

Section "Decisions" at the end of this document records the answer to each question that the first draft left open, with its consequence. Every requirement below agrees with those decisions.

## Glossary

- **Cubic Yard**: The unit of volume `yd³`, equal to 0.764554857984 m³. The system does not convert between `yd³` and `m³` or `t`.
- **Haul Volume**: The volume of one aggregate haul of a dump truck in cubic yards, with a resolution of 0.1 yd³. It replaces the Net Tonnage of radio-kiro.
- **Haul Volume Tenths**: The Haul Volume as an integer count of 0.1 yd³. The value 185 is 18.5 yd³.
- **Haul Volume Bounds**: The configured minimum and maximum Haul Volume in cubic yards for a dump Vehicle Class. They replace the Tonnage Bounds of radio-kiro.
- **Nominal Load**: The configured Haul Volume in cubic yards used when no usable Haul Volume is carried by a Linked LOADED Frame. It replaces the nominal load tonnage of radio-kiro Requirement 13 criterion 1.
- **Haul Volume Source**: The origin of the Haul Volume recorded for a haul, `ENTERED` or `ESTIMATED`, with the meaning that radio-kiro gives the Tonnage Source.
- **Haul Log**: The `tonnage_log` table and the Dispatch Dashboard log tab that list one entry per completed haul. It replaces the tonnage log of radio-kiro Requirement 10.
- **Haul Volume Correction**: A dispatcher change of the Haul Volume of a Haul Log entry, recorded as a Haul Volume Audit Entry. It replaces the Tonnage Correction of radio-kiro Requirement 30.
- **Haul Volume Audit Entry**: The `tonnage_corrections` row of one Haul Volume Correction.
- **Haul Review Alert**: The alert of type `TONNAGE_REVIEW` raised when a `LOADED` frame carries a Haul Volume outside the Haul Volume Bounds, or when a `LOADED` frame was sent before the Haul Unit Cutover Time. It replaces the Tonnage Review Alert of radio-kiro.
- **Stockpile**: The inventory counter of one aggregate (`QUARTZITE` or `LIMESTONE`) at one plant, held in the `inventory` table in Haul Volume Tenths.
- **Load Ticket Number**: The optional identifier of the load ticket (or scale ticket) of a haul, 1 to 16 characters from the set of ASCII letters, digits and hyphen. It replaces the Scale Ticket Number of radio-kiro.
- **Unrouted Dump Alert**: The alert of type `DUMP_UNROUTED` raised for a `DUMPED_AT_HOPPER` frame whose source code is not a quarry or whose destination code is not a plant.
- **Destination Plant**: One of the six plant destination codes `BLOCK_PLANT` and `CONCRETE_PLANT_1` through `CONCRETE_PLANT_5`.
- **Haul Unit Cutover Time**: The UTC instant recorded in `cfg_meta` when this change is deployed. A `LOADED` frame whose Unix timestamp is earlier than the Haul Unit Cutover Time was created by a Driver App that entered tonnes.
- **Fixture Configuration**: The typed configuration in `tests/fixtures/test-config.ts` that tests use instead of the Seed File (admin-maps Glossary).

## Requirements

### Requirement 1: Cubic Yard Unit and Storage Resolution

**User Story:** As a fleet manager, I want every dump truck haul and every stockpile shown in cubic yards, so that the numbers on the Dashboard and in the Driver App match how the material is sold and measured.

#### Acceptance Criteria

1. THE Driver App and THE Dispatch Dashboard SHALL show every Haul Volume, Stockpile level, Nominal Load, Haul Volume Bound and low-stock threshold in cubic yards with the unit `yd³` (the letters `yd` followed by the superscript three, U+00B3).
2. THE Database Layer SHALL store every Haul Volume, Stockpile level, Nominal Load, Haul Volume Bound and low-stock threshold as integer Haul Volume Tenths.
3. THE formatting function `formatQuantity` in `src/copy/format.ts` SHALL accept the unit `yd³`, SHALL format Haul Volume Tenths with exactly one decimal digit and a non-breaking space before the unit, and SHALL format the value 185 as `18.5 yd³`.
4. THE unit `t` SHALL not appear in any Driver App text, Dispatch Dashboard text, alert text, Settings form or API error message for a dump truck haul or a Stockpile.
5. THE ready-mix volumes (ordered, poured and returned volume, Ticket Body volume, Pour Records, Returned Concrete Records, volume corrections and the volume report) SHALL stay in cubic metres with the unit `m³`.
6. THE GhostLink project SHALL contain no automatic conversion between `yd³`, `m³` and `t`.
7. THE Driver App, THE Dispatch Dashboard and THE REST API SHALL carry the Haul Volume only as integer Haul Volume Tenths, so that no floating-point value is stored, compared or summed.

### Requirement 2: Frame Protocol LOADED Payload

**User Story:** As a maintainer, I want the `LOADED` payload to carry the haul in cubic yards without breaking frames already in flight, so that radio and internet frames keep the same bytes and no haul is silently misread.

#### Acceptance Criteria

1. WHEN a Dispatch Frame carries the load status code `0xA0` (`LOADED`) and a non-zero payload length, THE Dispatch Frame Protocol SHALL interpret the first two payload bytes (unsigned 16-bit integer, big-endian) as the Haul Volume in tenths of a cubic yard, and SHALL keep the payload layout of radio-kiro Requirement 3 criterion 15 otherwise unchanged.
2. THE Dispatch Frame Protocol SHALL keep the protocol version `0x02` and SHALL keep the field order, the payload length rules and the CRC of every other frame type unchanged.
3. THE types and codecs in `src/protocol/` SHALL rename the `LoadedPayload` fields to `volumeTenths` and `loadTicket`, and SHALL keep `0xFFFF` tenths (6553.5 yd³) as the largest encodable value.
4. THE `encodeLoadedPayload` function SHALL not check the Haul Volume against the Haul Volume Bounds, as radio-kiro Requirement 3 criterion 17 requires for tonnage.
5. IF a `LOADED` frame has a Unix timestamp earlier than the Haul Unit Cutover Time, THEN THE Kiro Crew Agent SHALL accept and store the frame, SHALL add no Haul Volume and no Nominal Load of the frame to any Stockpile or Haul Log, SHALL raise a Haul Review Alert that names the frame and states that the frame was sent before the cutover, and SHALL apply the same rule to a `DUMPED_AT_HOPPER` frame that would consume the frame, so that a dispatcher can book the load by hand.
6. WHEN the Driver App starts after the deployment of this change, THE Driver App SHALL replace the stored last entered haul quantity of every call sign, because the stored value is in tonnes.
7. THE Driver App SHALL store the last entered Haul Volume under a new localStorage key `ghostlink_last_haul_volume` and SHALL ignore the key `ghostlink_last_tonnage`.
8. THE protocol property tests SHALL cover the round trip `decodeLoadedPayload(encodeLoadedPayload(p))` equal to `p` for every valid payload, with at least 500 runs, and the protocol tests SHALL reuse the constants of `src/protocol/constants.ts`.

### Requirement 3: Haul Entry Screen in Cubic Yards

**User Story:** As a dump truck driver, I want to enter the volume of my load in cubic yards when I tap Loaded, so that the haul record matches what I loaded.

#### Acceptance Criteria

1. WHEN the driver of a dump truck taps the `LOADED` button, THE Driver App SHALL open the Haul Entry Screen and SHALL withhold the `LOADED` frame until the driver confirms the entry, as radio-kiro Requirement 29 criterion 1 requires.
2. THE Haul Entry Screen SHALL label the numeric keypad field "HAUL VOLUME" with the unit `yd³`, and SHALL replace every use of the words "net tonnage", "tonnes" and "tons" in its text with "haul volume" and `yd³`.
3. WHEN the Haul Entry Screen opens, THE Haul Entry Screen SHALL prefill the Haul Volume with the last Haul Volume entered on the device for the stored call sign, or with the Nominal Load of the call sign when no value was entered before.
4. THE Haul Entry Screen SHALL accept a Haul Volume with at most one digit after the decimal point, giving a resolution of 0.1 yd³.
5. IF the entered Haul Volume is zero, is not a multiple of 0.1 yd³, or lies outside the Haul Volume Bounds of the Vehicle Class of the stored call sign, THEN THE Driver App SHALL keep the Haul Entry Screen open, SHALL display a message in the form object, condition, action that states the entered value and the permitted range in `yd³`, and SHALL NOT transmit a frame.
6. THE Haul Entry Screen SHALL show the optional Load Ticket Number field with the label "Load ticket number" and the hint "Optional", and SHALL apply the validation rule of radio-kiro Requirement 29 criterion 11 to the field.
7. WHEN the driver taps the confirm control with valid values, THE Driver App SHALL assemble the `LOADED` frame with the Haul Volume Tenths and the Load Ticket Number as specified in Requirement 2 criterion 1, and SHALL persist the entered Haul Volume under the key of Requirement 2 criterion 7 only after the frame was handed to the Transport Selector.
8. WHEN the driver taps the confirm control with a valid prefilled Haul Volume and no other changes, THE Driver App SHALL complete the entry with that single tap.
9. THE Haul Entry Screen SHALL keep every touch target at least 56 CSS pixels high and wide and SHALL fit without scrolling at 360x640 and 640x360 CSS pixels.
10. THE pure validation functions in `src/driver/haul-validation.ts` SHALL work on Haul Volume Tenths and SHALL take the bounds in Haul Volume Tenths, so that no tonnes-to-tenths conversion remains in the Driver App.

### Requirement 4: Haul Volume Validation and Haul Review Alerts

**User Story:** As a dispatcher, I want an out-of-range haul volume flagged for review without losing the driver's status report, so that inventory stays accurate and the radio frame is never rejected for a range error.

#### Acceptance Criteria

1. IF the Ingest Endpoint receives a `LOADED` frame carrying a Haul Volume outside the Haul Volume Bounds of the Vehicle Class of the call sign and otherwise valid under radio-kiro Requirement 3, THEN THE Ingest Endpoint SHALL accept the frame, SHALL store the frame row, SHALL record a Haul Review Alert for the frame in the same MySQL transaction, and SHALL return HTTP status 200.
2. IF the Dispatch Dashboard decodes a radio `LOADED` frame carrying a Haul Volume outside the Haul Volume Bounds of the Vehicle Class of the call sign, THEN THE Dispatch Dashboard SHALL submit the frame to the backend with the Channel set to `RADIO`, and THE backend SHALL process the frame as specified in criterion 1.
3. WHEN the Ingest Endpoint accepts a `LOADED` frame carrying a Haul Volume, THE Database Layer SHALL store the Haul Volume Tenths and the Load Ticket Number with the frame row.
4. WHEN a `DUMPED_AT_HOPPER` frame is linked to a `LOADED` frame that carries a Haul Review Alert for a Haul Volume outside the Haul Volume Bounds, THE Kiro Crew Agent SHALL treat the Linked LOADED Frame as carrying no Haul Volume, SHALL use the Nominal Load with the Haul Volume Source `ESTIMATED`, and SHALL associate the Haul Review Alert with the created Haul Log entry.
5. WHEN a `DUMPED_AT_HOPPER` frame is linked to a `LOADED` frame whose Unix timestamp is earlier than the Haul Unit Cutover Time, THE Kiro Crew Agent SHALL create no Haul Log entry, SHALL change no Stockpile, SHALL use no Nominal Load, and SHALL leave the Haul Review Alert of Requirement 2 criterion 5 unresolved until a dispatcher acknowledges it.
6. THE Dispatch Dashboard SHALL display each unacknowledged Haul Review Alert for an out-of-bounds Haul Volume prominently with the call sign, the reported Haul Volume in `yd³`, the Haul Volume Bounds in `yd³`, and a link to the correction control of the associated Haul Log entry.
7. WHEN a Haul Volume Correction is applied to the entry of a Haul Review Alert or a dispatcher acknowledges the alert, THE Dispatch Dashboard SHALL mark the alert as resolved.
8. THE alert text SHALL name the object, the condition and the action, for example "Frame 10482 from T-07 was sent before the haul volume cutover and adds nothing to any stockpile. Book the load by hand if it was delivered." For an out-of-bounds volume, for example "Reported 41.0 yd³ for T-07 is outside the vehicle class bounds of 8.0 yd³ to 24.0 yd³. Correct the haul entry."

### Requirement 5: Stockpile Inventory in Cubic Yards

**User Story:** As a plant operator, I want the aggregate stockpiles at each plant tracked in cubic yards, so that the stock shown matches the unit in which the aggregate is bought and used.

#### Acceptance Criteria

1. WHEN a Dispatch Frame with load status `DUMPED_AT_HOPPER` is processed by the Kiro Crew Agent for a quarry source and a Destination Plant, THE Kiro Crew Agent SHALL increment the Stockpile of the destination plant and the aggregate of the source quarry by the Haul Volume Tenths carried by the Linked LOADED Frame.
2. WHEN no Linked LOADED Frame carrying a usable Haul Volume exists and the Linked LOADED Frame, if any, was not sent before the Haul Unit Cutover Time, THE Kiro Crew Agent SHALL increment the Stockpile by the Nominal Load of the reporting call sign and SHALL record the haul with the Haul Volume Source `ESTIMATED`.
3. THE Kiro Crew Agent SHALL use the same Haul Volume Tenths and Haul Volume Source for the Haul Log entry as for the Stockpile increment.
4. THE Kiro Crew Agent SHALL maintain separate Stockpiles for `QUARTZITE` (source `TAPANA_QTZ`) and `LIMESTONE` (source `MARACAS_LMS`) at each Destination Plant.
5. WHEN the level of a Stockpile falls below the low-stock threshold of its plant and aggregate, THE Kiro Crew Agent SHALL raise a low-stock alert whose level and threshold are in `yd³`.
6. THE Dispatch Dashboard SHALL show each Stockpile level, each low-stock threshold and the low-stock alert text in `yd³`.
7. THE Kiro Crew Agent SHALL persist every Stockpile change inside the ingest transaction and SHALL publish the broadcast events only after commit.
8. THE REST API `GET /api/inventory` SHALL return the Stockpile levels in Haul Volume Tenths.

### Requirement 6: Haul Log and Cumulative Volume

**User Story:** As a fleet manager, I want every completed haul logged with its material and volume, so that I have an auditable record of deliveries in cubic yards.

#### Acceptance Criteria

1. WHEN a `DUMPED_AT_HOPPER` frame that does not consume a pre-cutover `LOADED` frame is processed for a quarry source and a Destination Plant, THE Kiro Crew Agent SHALL create a Haul Log entry with the call sign, source code, destination code, aggregate, Haul Volume Tenths, Haul Volume Source, Load Ticket Number (when carried by the Linked LOADED Frame), GPS coordinates of the frame and the timestamp.
2. THE Kiro Crew Agent SHALL link each Haul Log entry to the most recent `LOADED` frame of the same call sign, as radio-kiro Requirement 10 criterion 2 requires.
3. THE Dispatch Dashboard SHALL display the cumulative Haul Volume per source-destination pair for the current operational day, together with the portion whose Haul Volume Source is `ESTIMATED`, in `yd³`.
4. THE Dispatch Dashboard SHALL display, for each Haul Log entry, the Haul Volume in `yd³`, the Haul Volume Source, the Load Ticket Number when present, and an indicator when the entry has been corrected.
5. THE report endpoint `GET /api/reports` SHALL return the Haul Volume Tenths of the haul entries and SHALL state the unit `yd³` in the response description and in the Dashboard report text.
6. THE Kiro Crew Agent SHALL persist every Haul Log entry through the Database Layer so that the record survives a page reload and a server restart.

### Requirement 7: Haul Volume Correction

**User Story:** As a dispatcher, I want to correct the volume of a haul with an audit trail, so that stockpile and billing records stay accurate and traceable.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL provide a correction control for each Haul Log entry that accepts a new Haul Volume in `yd³` with a resolution of 0.1 yd³ and the name of the correcting dispatcher.
2. WHEN a valid Haul Volume Correction is submitted, THE Kiro Crew Agent SHALL, within a single MySQL transaction, update the Haul Volume of the entry, set the Haul Volume Source to `ENTERED`, set the corrected indicator, write a Haul Volume Audit Entry with the dispatcher name, the UTC time, the old Haul Volume Tenths and the new Haul Volume Tenths, and adjust the Stockpile of the destination plant by the difference.
3. IF any write of the Haul Volume Correction transaction fails, THEN THE Database Layer SHALL roll back the entire transaction.
4. THE Dispatch Dashboard SHALL submit each Haul Volume Correction with a unique Correction ID, and THE Kiro Crew Agent SHALL apply the idempotence, unchanged-value, conflict and replay rules of radio-kiro Requirement 30 criteria 7, 8 and 19 to the Haul Volume Correction.
5. IF the new Haul Volume is outside the Haul Volume Bounds of the Vehicle Class of the call sign of the entry, or the dispatcher name is empty or longer than 64 characters, THEN THE REST API SHALL return HTTP status 400 with an error description in `yd³` and SHALL leave all stored state unchanged.
6. WHEN a Haul Volume Correction adjusts a Stockpile, THE Kiro Crew Agent SHALL re-evaluate the low-stock threshold of the Stockpile and SHALL resolve the Haul Review Alerts linked to the entry.
7. THE Database Layer SHALL retain every Haul Volume Audit Entry without modification or deletion, and THE Dispatch Dashboard SHALL display the entries of a Haul Log entry in ascending time order.
8. WHEN a Haul Volume Correction is applied, THE Sync Server SHALL broadcast the corrected Haul Log entry and the adjusted Stockpile level to all connected Dispatch Dashboard clients within 150 milliseconds.
9. THE REST API SHALL keep the endpoints `POST /api/tonnage/{id}/corrections` and `GET /api/tonnage/{id}/audit` with their status codes (200, 400, 404, 409, 503), and SHALL return Haul Volume Tenths in every body.

### Requirement 8: Configuration in Cubic Yards

**User Story:** As a fleet administrator, I want the nominal load, the bounds and the low-stock thresholds set in cubic yards in Settings, so that the system rules use the units I work in.

#### Acceptance Criteria

1. THE System Configuration SHALL define a Nominal Load in cubic yards for each dump Vehicle Class and, optionally, for each dump call sign.
2. THE System Configuration SHALL define, for each Vehicle Class of kind `DUMP`, a minimum and a maximum Haul Volume in cubic yards, with the Nominal Load of the class and of each call sign within those Haul Volume Bounds.
3. THE System Configuration SHALL define a low-stock threshold in cubic yards for `QUARTZITE` and `LIMESTONE` at each Destination Plant.
4. THE function `validateConfig` in `config/config-schema.ts` SHALL reject a Nominal Load, a Haul Volume Bound or a low-stock threshold that is not a multiple of 0.1 yd³, that is negative, or that violates the ordering of criterion 2, and each message SHALL name the field and the unit.
5. THE Database Layer SHALL keep the columns `nominal_tenths`, `min_tenths`, `max_tenths` of `cfg_vehicle_classes` and `cfg_call_signs` and the column `tenths` of `cfg_low_stock`, and SHALL read their values as Haul Volume Tenths for dump classes.
6. THE Seed File `config/system-config.ts` SHALL hold placeholder dump truck values of 8.0 yd³ minimum, 24.0 yd³ maximum and 16.0 yd³ nominal, and low-stock thresholds in `yd³`, and THE Settings Area SHALL be the place where an administrator enters the real values.
7. THE Settings Form for Vehicle Classes and for Low Stock Thresholds SHALL show the unit `yd³` next to each field of a dump class, and THE conversion functions in `src/dashboard/settings/units.ts` SHALL convert between the displayed `yd³` text and the stored integer tenths, with `storedToDisplay(displayToStored(x))` equal to `x` for every value the unit can hold.
8. THE Settings Area SHALL show the allowed range of each `yd³` field as a hint and SHALL show the validation message of the Admin API on the field that the message names.
9. THE Configuration Audit Entry of a change to a `yd³` field SHALL store the old and new values and SHALL show them in `yd³` in the audit view of the Settings Area.
10. THE Settings Form for the ready-mix Vehicle Class SHALL show its nominal field with the unit `m³` and SHALL leave its stored value unchanged.
11. THE round-trip rule of admin-maps Requirement 1 criterion 9 SHALL continue to hold: writing a valid System Configuration to the Config Tables and assembling it again SHALL produce an equivalent configuration.

### Requirement 9: Existing Data at Deployment

**User Story:** As the owner of the live database, I want the deployment to handle the rows that already exist, so that no number silently changes meaning without my knowledge.

#### Acceptance Criteria

1. THE GhostLink project SHALL add one new `drizzle-kit` migration for this change and SHALL leave every applied migration unchanged.
2. WHEN the migration runs, THE Database Layer SHALL leave the values of `inventory.level_tenths`, `tonnage_log.tonnage_tenths`, `tonnage_corrections.old_tenths`, `tonnage_corrections.new_tenths`, `frames.net_tonnage_tenths`, `cfg_vehicle_classes`, `cfg_call_signs` and `cfg_low_stock` unchanged, and SHALL record the Haul Unit Cutover Time in `cfg_meta`.
3. WHEN the migration runs, THE migration SHALL write one `event_log` entry that states the number of rows of `inventory` with a non-zero level and the number of rows of `tonnage_log`, so that the owner sees what was relabelled.
4. THE Dispatch Dashboard SHALL display every Haul Log entry and every Stockpile level in `yd³` after the migration, including the rows created before the Haul Unit Cutover Time.
5. THE Settings Area SHALL let an administrator edit the dump class bounds, the Nominal Loads and the low-stock thresholds after the migration, because the migrated configuration values were set in tonnes and are not valid cubic yard values.
6. THE `docs/` directory SHALL contain a deployment note that lists the steps of the change: drain the Outbox of every phone, deploy, reload every Driver App, check the Haul Unit Cutover Time, and set the real values in Settings.
7. IF the Outbox of a Driver App holds a `LOADED` frame created before the Haul Unit Cutover Time, THEN THE Driver App SHALL still deliver the frame unchanged, because the frame bytes are identical on HTTP and VHF and deduplication by Frame ID depends on them, and THE server SHALL apply Requirement 2 criterion 5.

### Requirement 10: Naming and Copy

**User Story:** As a dispatcher, I want the words on screen to say volume and cubic yards, so that nothing on the Dashboard or in the Driver App still talks about tonnes or weight.

#### Acceptance Criteria

1. THE copy module `src/copy/terms.ts` SHALL define the terms "haul volume" (singular and plural), "haul review", "load ticket number" and "stockpile", and SHALL remove or rename the terms `netTonnage`, `scaleTicketNumber`, `tonnageLabels`, `tonnageDialogLabels` and `tonnageMessages`.
2. THE Dispatch Dashboard logs panel SHALL name the tab formerly called `TONNAGE` as `HAULS`, and THE Dashboard dialog formerly called "CORRECT TONNAGE" SHALL be called "CORRECT HAUL VOLUME".
3. THE Dispatch Dashboard SHALL name the alert type `TONNAGE_REVIEW` as "HAUL REVIEW" in the Alert Area and SHALL keep the ready-mix "VOLUME REVIEW" alert unchanged, so that the two alerts stay distinct.
4. THE Driver App and THE Dispatch Dashboard SHALL name the field formerly "Scale ticket number" as "Load ticket number".
5. THE internal identifiers that reach storage or the wire (table names `tonnage_log` and `tonnage_corrections`, column names, the alert type value `TONNAGE_REVIEW`, the `/api/tonnage` routes, the event type `tonnage`) SHALL keep their names, so that this change needs no table or column rename.
6. THE messages of this change SHALL follow the form object, condition, action and SHALL show a unit with every quantity.
7. THE copy tests in `tests/ui/` and `tests/design/` SHALL fail WHEN user-facing text of a dump haul or a Stockpile contains the unit `t`, the word "tonnage", the word "tonnes", or the word "scale".

### Requirement 11: Destination Plant Required Before a Dump Is Sent

**User Story:** As a dump truck driver, I want the Driver App to ask me for the plant when I have not set one, so that my Dumped at Hopper report always reaches the stockpile.

#### Acceptance Criteria

1. WHEN the driver of a dump truck taps `DUMPED_AT_HOPPER` and no Destination Plant is stored in the route, THE Driver App SHALL open a plant selection sheet listing the six Destination Plants by name, SHALL withhold the frame, and SHALL transmit nothing until the driver selects a plant.
2. WHEN the driver selects a Destination Plant in the sheet of criterion 1, THE Driver App SHALL store the plant as the destination of the route, SHALL assemble the `DUMPED_AT_HOPPER` frame with that destination code, and SHALL pass the frame to the Transport Selector.
3. WHEN the driver cancels the sheet of criterion 1, THE Driver App SHALL close the sheet, SHALL transmit no frame, and SHALL leave the route unchanged.
4. WHEN the driver confirms the Haul Entry Screen and no route is stored, THE Driver App SHALL store the selected source code as the source of the route, so that the `DUMPED_AT_HOPPER` frame carries a quarry source.
5. IF the stored route holds a source code that is not `TAPANA_QTZ` or `MARACAS_LMS`, THEN THE Driver App SHALL ask for the quarry on the sheet of criterion 1 together with the plant before transmitting the `DUMPED_AT_HOPPER` frame.
6. WHILE a destination is stored in the route, THE Driver App SHALL send `DUMPED_AT_HOPPER` with one tap, as radio-kiro Requirement 5 requires.
7. THE plant selection sheet SHALL keep every touch target at least 64 CSS pixels high, SHALL show the plant name as text, SHALL take focus when it opens, and SHALL return focus to the `DUMPED_AT_HOPPER` button when it closes.
8. THE Driver App SHALL register the plant selection sheet in `src/design/screens.ts` as a screen of its own.

### Requirement 12: Unrouted Dump Alert

**User Story:** As a dispatcher, I want an alert when a dump report cannot be booked to a stockpile, so that a haul never disappears without anyone noticing.

#### Acceptance Criteria

1. IF the Kiro Crew Agent processes a `DUMPED_AT_HOPPER` frame from a dump truck whose source code, after the source of the Linked LOADED Frame is considered, is not a quarry, or whose destination code is not a Destination Plant, THEN THE Kiro Crew Agent SHALL raise an Unrouted Dump Alert inside the ingest transaction and SHALL write no Haul Log entry and no Stockpile change.
2. THE Unrouted Dump Alert SHALL record the call sign, the frame ID, the source code, the destination code and the frame timestamp.
3. THE Kiro Crew Agent SHALL raise at most one Unrouted Dump Alert per frame ID, so that a duplicate frame received over HTTP and VHF raises one alert.
4. WHEN the Unrouted Dump Alert is raised, THE Sync Server SHALL broadcast the alert to all connected Dispatch Dashboard clients after the ingest transaction commits.
5. THE Dispatch Dashboard SHALL show the Unrouted Dump Alert in the Alert Area with a Severity Level equal to that of the Haul Review Alert, and SHALL allow a dispatcher to acknowledge it.
6. THE alert text SHALL follow the form object, condition, action, for example "Dump from T-07 at 14:32 has no destination plant. Call the driver and book the load by hand."
7. THE Database Layer SHALL add the value `DUMP_UNROUTED` to the alert type column in a new migration without changing an applied migration.
8. THE Kiro Crew Agent SHALL still store the frame row and record the load status of an unrouted `DUMPED_AT_HOPPER` frame, and SHALL still consume the open `LOADED` frame of the call sign.
9. WHERE the source of a `DUMPED_AT_HOPPER` frame is a quarry and the destination is a Destination Plant, THE Kiro Crew Agent SHALL raise no Unrouted Dump Alert.

### Requirement 13: UI Quality Gates

**User Story:** As a product owner, I want the changed screens to pass the same gates as every other screen, so that the unit change does not lower the quality of the interface.

#### Acceptance Criteria

1. THE changed and new components SHALL read visual values only from `var(--...)` tokens defined in `src/design/tokens.ts`, SHALL take icons only from `src/ui/icons/registry.ts`, SHALL contain no emoji, and SHALL build on the Radix primitives wrapped in `src/ui/primitives/`.
2. THE GhostLink project SHALL update the records `docs/ui-review/HaulEntry.md`, `docs/ui-review/Main.md`, `docs/ui-review/Console.md` and `docs/ui-review/TonnageCorrectionDialog.md` for the unit change, and SHALL add a completed `docs/ui-review/<screen-id>.md` for the plant selection sheet and for each other new screen.
3. THE Playwright suite SHALL run axe-core with zero serious or critical violations on `HaulEntry`, the plant selection sheet, the Console with the HAULS tab, the Inventory panel, the Alert Area with a Haul Review Alert and an Unrouted Dump Alert, and the correction dialog, in the `driver-day`, `driver-night`, `dash-dark` and `dash-light` themes where each screen applies.
4. THE Playwright suite SHALL update the visual regression baselines of every screen that shows a Haul Volume, a Stockpile level or a changed label, and SHALL keep the committed baselines for unchanged screens.
5. THE Driver App SHALL show the Haul Entry Screen and the plant selection sheet without scrolling at 360x640 and 640x360 CSS pixels, and THE Dispatch Dashboard SHALL keep its main screens without scrolling at 1920x1080 CSS pixels.
6. THE Driver App and THE Dispatch Dashboard SHALL request no host other than the GhostLink server, and THE Playwright suite SHALL block every other host.
7. THE ESLint and Stylelint rules of the project SHALL pass for every changed file, and THE GhostLink project SHALL add no third-party runtime dependency for this change.
8. THE screen-reader pass of `docs/screen-reader-pass.md` SHALL cover the Haul Entry Screen, the plant selection sheet and the Haul Review and Unrouted Dump alerts, and the spoken text SHALL say "cubic yards" for the unit `yd³`.

### Requirement 14: Tests

**User Story:** As a maintainer, I want tests that fail when a quantity keeps its old unit or when conversion drifts, so that the unit change stays correct.

#### Acceptance Criteria

1. THE property tests (fast-check, at least 100 runs, tagged `Feature: haul-cubic-yards, Property N: <title>`) SHALL cover: `parseHaulVolume` and `formatQuantity` round trip for every Haul Volume Tenths from 0 to 65535; `displayToStored` and `storedToDisplay` inverse; the `LOADED` payload round trip (500 runs); the acceptance rule of `validateEntry` for any value and bounds; and `validateConfig` rejection of values that are not multiples of 0.1.
2. THE property tests SHALL cover the invariants that the sum of the Haul Log entries of a plant and aggregate equals the Stockpile level, that a Haul Volume Correction changes the Stockpile by exactly the difference, and that applying the same frame twice changes the Stockpile once.
3. THE property tests SHALL cover that an out-of-bounds Haul Volume is accepted by the Ingest Endpoint with HTTP status 200 and raises a Haul Review Alert, for every value from 0 to 65535 tenths.
4. THE unit tests SHALL cover the Unrouted Dump Alert for each of: no destination, a non-plant destination, no source, a non-quarry source, and a duplicate frame, and SHALL cover the Driver App plant selection sheet for each case of Requirement 11.
5. THE test fixtures, including `tests/fixtures/test-config.ts`, SHALL state every Haul Volume, bound, Nominal Load and threshold in `yd³`, and SHALL contain no value that is a tonnage.
6. THE tests SHALL not import `config/system-config.ts` and SHALL not depend on the live configuration, as admin-maps Requirement 14 requires.
7. THE existing tests under `tests/server`, `tests/driver`, `tests/dashboard`, `tests/protocol`, `tests/modem`, `tests/ui`, `tests/design` and `tests/e2e` that mention tonnes or tonnage SHALL be updated in the same change, and the MySQL integration tests SHALL stay skipped unless `MYSQL_TEST_URL` is set.
8. THE `npm test` run SHALL pass in a single, non-watch run.

### Requirement 15: Steering and Documentation

**User Story:** As a maintainer, I want the written project rules to match the new unit, so that later work does not reintroduce tonnes.

#### Acceptance Criteria

1. THE GhostLink project SHALL change the example in `.kiro/steering/ui.md` from "Every quantity has a unit (`18.5 t`, `6.0 m³`)" to "Every quantity has a unit (`18.5 yd³`, `6.0 m³`)".
2. THE GhostLink project SHALL change the sentence in `.kiro/steering/tech.md` that says "Tonnage and inventory are stored as integer tenths" to say that haul volume (cubic yards) and inventory are stored as integer tenths.
3. THE GhostLink project SHALL update `.kiro/steering/product.md` so that the description of the Kiro Crew Agent says inventory and haul volume.
4. THE GhostLink project SHALL update the comments of the changed source files that cite "tonnes", "tons" or "tonnage" and SHALL keep the citation style `(Req N)` with the numbers of this spec.
5. THE GhostLink project SHALL document the cutover steps of Requirement 9 criterion 6 in `docs/`.

### Requirement 16: Changes to radio-kiro and admin-maps Behaviour (Supersedes)

**User Story:** As a maintainer, I want the criteria of the earlier specs that this spec changes listed in one place, so that the three specs do not contradict each other.

#### Acceptance Criteria

1. THE unit of Haul Volume `yd³` SHALL supersede the unit "metric tonnes" in radio-kiro Glossary entries Net Tonnage, Tonnage Bounds and Scale Ticket Number, the Tonnage Source, Tonnage Correction, Tonnage Review Alert and Tonnage Audit Entry entries as to the unit and the user-facing name, and the Glossary of this document SHALL define the replacement terms.
2. THE Haul Volume SHALL supersede the Net Tonnage in radio-kiro Requirement 3 criteria 15, 16 and 17 as to the unit of the first payload field, and THE protocol version, field order and CRC of radio-kiro Requirement 3 criteria 1 and 8 SHALL stay unchanged.
3. THE Stockpile of Requirements 5 SHALL supersede radio-kiro Requirement 8 criteria 1, 3 and 4 as to the unit of the increment, the level and the threshold, and criterion 2 SHALL continue to apply.
4. THE Haul Log of Requirement 6 SHALL supersede radio-kiro Requirement 10 criteria 1, 3, 5 and 6 as to the unit and the user-facing names.
5. THE Haul Entry Screen of Requirement 3 SHALL supersede radio-kiro Requirement 29 criteria 2, 3, 5, 7, 9 and 10 as to the unit, the label and the storage key, and criteria 1, 4, 6, 8, 11 and 12 SHALL continue to apply.
6. THE Haul Volume validation and correction of Requirements 4 and 7 SHALL supersede radio-kiro Requirement 30 criteria 1 to 5, 9, 10, 14, 17 and 18 as to the unit and the user-facing names, and criteria 6, 7, 8, 11, 12, 13, 15, 16 and 19 SHALL continue to apply with the renamed terms.
7. THE configuration of Requirement 8 SHALL supersede radio-kiro Requirement 13 criteria 1, 3 and 21 as to the unit of the Nominal Load, the low-stock thresholds and the Haul Volume Bounds.
8. THE unit rule of Requirement 1 criterion 1 SHALL supersede radio-kiro Requirement 48 criterion 4 as to the symbol `t`, and the symbol `m³` of that criterion SHALL continue to apply to ready-mix volumes.
9. THE storage rule of Requirement 1 criterion 2 SHALL continue admin-maps Requirement 1 criterion 2 with the meaning "Haul Volume Tenths" for tonnage values, and THE validation rule of Requirement 8 criterion 4 SHALL continue admin-maps Requirement 4 criterion 10 with the unit `yd³`.
10. THE Settings Forms of Requirement 8 SHALL supersede admin-maps Requirement 7 criteria 1 and 7 as to the unit `t` of the vehicle class and low-stock fields, and the field names of the Seed File SHALL be changed or kept as the design decides.
11. THE Tonnage Review, tonnage log, tonnage correction and Tonnage tab terms of admin-maps Requirement 13 criterion 7 SHALL be read as Haul Review, Haul Log, Haul Volume Correction and HAULS tab.
12. THE Driver App plant selection of Requirement 11 SHALL extend radio-kiro Requirement 5 criterion 8, and the Unrouted Dump Alert of Requirement 12 SHALL extend radio-kiro Requirement 8 criterion 1 for the case in which the aggregate or the plant cannot be determined.
13. THE new screens of Requirement 13 SHALL extend radio-kiro Requirement 50 and admin-maps Requirement 23.

## Decisions

Each decision is labelled "confirmed by the user" or "default, not asked". There are 13 entries: 8 confirmed by the user (Scope and former Q2 to Q7 and Q11) and 5 defaults that were not asked (former Q1, Q8, Q9, Q10 and Q12). The user's answers matched the recommended defaults of the first draft, except for the pre-cutover rule of former Q2, which changed Requirement 2 criterion 5, Requirement 4 criteria 4 and 5, Requirement 5 criterion 2 and Requirement 6 criterion 1.

1. **Resolution, former Q1 (default, not asked).** The resolution of a Haul Volume is an integer count of tenths of a yd³ (0.1 yd³), stored as an unsigned 16-bit integer with a maximum of 6553.5 yd³. Consequence: Requirement 1 criteria 2 and 7, Requirement 2 criterion 3 and Requirement 3 criterion 4.
2. **Scope (confirmed by the user).** Only dump truck hauls and plant stockpiles change to cubic yards. Ready-mix volumes (ordered, poured, returned, Ticket Body) stay in `m³`. Consequence: Requirement 1 criterion 5 keeps the ready-mix quantities in `m³`, and Requirement 16 supersedes only the dump truck and stockpile terms.
3. **Frame protocol, former Q2 (confirmed by the user).** The `LOADED` payload reuses the same two-byte field as tenths of a `yd³`, and the protocol version stays `0x02`. Every phone must be reloaded and its Outbox drained before the switch. Frames timestamped before the recorded Haul Unit Cutover Time are stored but not counted. Read literally, a pre-cutover `LOADED` frame, and a `DUMPED_AT_HOPPER` frame that would consume it, adds nothing to any Stockpile and creates no Haul Log entry, and the frame is not booked as an `ESTIMATED` Nominal Load either. A Haul Review Alert names the frame and says it was sent before the cutover, so that a dispatcher can book the load by hand. The ordinary `ESTIMATED` fallback stays for post-cutover frames with no entered volume. Consequence: Requirement 2 criteria 1, 2, 5, 6 and 7, Requirement 4 criteria 4 and 5, Requirement 5 criterion 2, Requirement 6 criterion 1 and Requirement 9 criteria 6 and 7.
4. **Existing data, former Q3 (confirmed by the user).** The numbers are kept and shown as `yd³` with no conversion. The migration records the Haul Unit Cutover Time and logs the row counts. Consequence: Requirement 1 criterion 6 and Requirement 9 criteria 2 to 4.
5. **Bounds and Nominal Load, former Q4 (confirmed by the user).** The placeholders stay for now: dump classes with a minimum of 8.0 yd³, a nominal load of 16.0 yd³ and a maximum of 24.0 yd³. The user sets the real values in Settings. Consequence: Requirement 8 criteria 2 and 6 and Requirement 9 criterion 5.
6. **Low-stock thresholds, former Q5 (confirmed by the user).** The placeholder is 100.0 yd³ for each plant and aggregate, and the user sets the real values in Settings. Consequence: Requirement 8 criteria 3 and 6.
7. **Load ticket field, former Q6 (confirmed by the user).** The optional field is named "Load ticket number". It keeps the format of the old Scale Ticket Number (up to 16 ASCII letters, digits or hyphens) and the same protocol bytes. Consequence: Requirement 3 criterion 6 and Requirement 10 criterion 4.
8. **Naming, former Q7 (confirmed by the user).** The user-facing names are "Haul volume", the HAULS tab, the "Haul review" alert, the "Correct haul volume" dialog, "Stockpile" and "Load ticket number". Internal names stay unchanged: tables, columns, the `/api/tonnage` routes, the `TONNAGE_REVIEW` enum value and the config keys `nominalTons`, `minTons`, `maxTons` and `lowStockTons`. Consequence: Requirement 10 criteria 1 to 5 and Requirement 7 criterion 9. The config keys are not renamed, so Requirement 16 criterion 10 leaves only the design to decide the names of other Seed File fields.
9. **Unit symbol, former Q8 (default, not asked).** The symbol is `yd³`, spoken as "cubic yards". Consequence: Requirement 1 criterion 1, Requirement 13 criterion 8 and Requirement 15 criterion 1.
10. **Billing by volume, former Q9 (default, not asked).** No billing by volume is added. Demurrage keeps using minutes and TTD rates. Consequence: no requirement bills by Haul Volume.
11. **Ready-mix class nominal field, former Q10 (default, not asked).** The `READY_MIX` class nominal field is shown in `m³` and its stored value is unchanged. Consequence: Requirement 8 criterion 10.
12. **Asking for the plant, former Q11 (confirmed by the user).** The Driver App asks at the `DUMPED_AT_HOPPER` tap. When no Destination Plant is stored, a plant picker opens and the dump is sent only after a plant is chosen. The Haul Entry Screen gets no plant selector. Consequence: Requirement 11.
13. **Unrouted Dump Alert, former Q12 (default, not asked).** The alert is informational only. The dispatcher books the load by hand outside this spec, and no control creates a Haul Log entry from the alert. Consequence: Requirement 12 criteria 1, 5 and 6.

## Additional Scope Notes

1. **No unit conversion.** The system stores and shows only the unit it was entered in, because a conversion needs a density per aggregate (Decision 4).
2. **Wire format.** The `LOADED` payload keeps its bytes and its protocol version. Only the meaning of the first two bytes changes (Decision 3).