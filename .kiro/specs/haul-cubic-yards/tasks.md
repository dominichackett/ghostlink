# Implementation Plan: Haul Cubic Yards

## Overview

This plan changes the unit of dump truck hauls and aggregate stockpiles from tonnes to cubic yards (`yd³`) and closes the unrouted `DUMPED_AT_HOPPER` gap. It builds on `.kiro/specs/radio-kiro/` and `.kiro/specs/ghostlink-admin-maps/`. Internal names (tables, columns, `/api/tonnage` routes, `TONNAGE_REVIEW`, config keys `nominalTons`, `minTons`, `maxTons`, `lowStockTons`) stay as they are (Req 10.5).

The order is: protocol field names, copy and unit helpers, configuration and fixtures, migrations and cutover storage, ingest and agent logic, Driver App logic, Driver App screens, Dashboard, a sweep of existing tests, Playwright baselines, steering and documentation, then a final gate. Pure modules and tests come before the screens that use them, and each group ends with a checkpoint.

Implementation language is TypeScript, matching the design and the rest of the repository.

Rules that apply to every task:

- Migrations: `0004` is generated with `npm run db:generate -- --name haul_dump_unrouted` and never hand-edited. `0005` is created with `npx drizzle-kit generate --custom --name haul_unit_cutover` and holds the `INSERT IGNORE` cutover statement. The user's real database already has `0000`-`0003` applied. No applied migration is edited.
- Tests use `tests/fixtures/test-config.ts`, never the Seed File (`config/system-config.ts`). Fixture values are in `yd³`.
- Property tests use fast-check, at least 100 runs (500 for the `LOADED` payload round trip), and are tagged `Feature: haul-cubic-yards, Property N: <title>`.
- MySQL integration tests run only when `MYSQL_TEST_URL` is set and never point at a real database. Playwright servers use `BLANK_DB_ENV` and never reach the real database.
- UI work follows `.kiro/steering/ui.md`: tokens only, icons only from `src/ui/icons/registry.ts`, no emoji, copy in `src/copy/terms.ts` and `src/copy/format.ts`, object-condition-action messages, a unit on every quantity.
- Use `npm test` (single run). Never start watch mode. Shell is PowerShell, so chain commands with `;`.
- Update the checkbox of each task here when it is finished.

## Tasks

- [x] 1. Protocol: rename `LOADED` payload fields
  - [x] 1.1 Rename the payload fields and fix every caller
    - In `src/protocol/types.ts` rename `LoadedPayload.tonnageTenths` to `volumeTenths` and `scaleTicket` to `loadTicket`, and update the doc comments to cite this spec
    - Update `src/protocol/loaded-payload.ts` field names only. Keep byte offsets, `LOADED_FIXED_LEN`, `MAX_SCALE_TICKET_LEN`, the ticket character check, protocol version `0x02` and the `0xFFFF` ceiling. `encodeLoadedPayload` must not check bounds
    - Fix compile errors in `src/` callers with `npx tsc --noEmit`, renaming the payload fields only (server, driver and dashboard logic are renamed further in later tasks)
    - Update `tests/protocol/payloads.test.ts` and `tests/protocol/protocol-spec.test.ts` for the new names and re-assert the CRC vector `0x29B1` via the constants in `src/protocol/constants.ts`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 16.2_

  - [x]* 1.2 Write property test for the `LOADED` payload round trip
    - Create `tests/protocol/loaded-payload.property.test.ts`, 500 runs
    - **Property 3: `LOADED` payload round trip**
    - **Validates: Requirements 2.1, 2.3, 2.8**

  - [x]* 1.3 Write property test that encoding enforces no bounds
    - In `tests/protocol/loaded-payload.property.test.ts`
    - **Property 4: `encodeLoadedPayload` enforces no Haul Volume Bounds**
    - **Validates: Requirements 2.4**

- [x] 2. Copy and unit helpers
  - [x] 2.1 Add the `yd³` unit to `formatQuantity` and the spoken units
    - In `src/copy/format.ts` change `formatQuantity(tenths, unit)` to accept `"yd³" | "m³"` (drop `"t"`), format with one decimal and a non-breaking space, so 185 gives `18.5 yd³`
    - Add a parser for the formatted text that accepts both units, for the round trip test
    - Add `"yd³": "cubic yards"` to `SPOKEN_UNITS` in `src/copy/terms.ts`
    - Change every `formatQuantity`/`quantityParts` call that passes `"t"` to `"yd³"` (`src/dashboard/panels/tonnage-model.ts`, `TonnageLog.tsx`, `TonnageCorrectionDialog.tsx`, `InventoryPanel.tsx`, `inventory-model.ts`, `quantity.ts`, `fleet-model.ts`, `src/driver/ui/HaulEntry.tsx`) so the type check finds any missed call
    - _Requirements: 1.1, 1.3, 1.4, 1.6, 13.8_

  - [x]* 2.2 Write property test for the haul volume quantity round trip
    - Create `tests/copy/format.property.test.ts`
    - **Property 1: Haul volume quantity round trip**
    - **Validates: Requirements 1.3, 14.1**

  - [x] 2.3 Rename the copy terms and alert text
    - In `src/copy/terms.ts` replace `netTonnage` with `haulVolume`/`haulVolumePlural`, `scaleTicketNumber` with `loadTicketNumber`, fold the Log panel labels into `haulLabels` (`netTonnage` becomes `haulVolume`), rename `tonnageDialogLabels` to `haulVolumeDialogLabels` (title "CORRECT HAUL VOLUME"), `tonnageMessages` to `haulVolumeMessages` (unit `yd³`), `tonnageOutOfRange` to `haulVolumeOutOfRange`, and add the terms "haul review" and "stockpile"
    - Rename the Log tab label from "TONNAGE" to "HAULS" in the labels while keeping the internal tab id `TONNAGE`
    - In `src/copy/alert-text.ts` rename `tonnageReviewDetail` to `haulReviewDetail` with a `preCutover` branch (text of Req 4.8), rename `tonnageEntryMissingMessage` to `haulEntryMissingMessage`, and add `dumpUnroutedDetail(callSign, frameId, sourceCode, destCode, frameTs)` (text of Req 12.6)
    - Update the importers so the project type-checks
    - _Requirements: 4.8, 10.1, 10.2, 10.3, 10.4, 10.6, 12.6_

  - [x] 2.4 Switch the Settings unit symbol and labels
    - In `src/dashboard/settings/units.ts` change `UNIT_SPECS.t.symbol` to `"yd³"`, keeping the key `t` and the decimals rules
    - In `src/copy/settings-parts.ts` change the labels to "Nominal haul volume", "Minimum haul volume", "Maximum haul volume" and the summary to "haul volume limits". Leave `src/copy/settings-forms.ts` `tonnage_log` as it is (Req 10.5)
    - Confirm the ready-mix fields still use `m³`
    - _Requirements: 8.7, 8.8, 8.10, 10.5_

  - [x]* 2.5 Write property test for the Settings unit round trip
    - Create `tests/dashboard/units.property.test.ts`
    - **Property 2: Settings unit round trip**
    - **Validates: Requirements 8.7, 14.1**

- [x] 3. Configuration values and fixtures
  - [x] 3.1 Set the Seed File placeholders and `yd³` validation messages
    - In `config/system-config.ts` set dump class values to 8.0 minimum, 16.0 nominal and 24.0 maximum, and each low-stock threshold to 100.0, keeping the key names
    - In `config/config-schema.ts` make the `validateConfig` messages for these fields name the field and the unit `yd³`, with the rules unchanged (multiple of 0.1, not negative, `min <= nominal <= max`)
    - Update comments to cite this spec
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.5_

  - [x] 3.2 Update the test fixtures
    - In `tests/fixtures/test-config.ts` state every dump Nominal Load, Haul Volume Bound and low-stock threshold in `yd³` with the placeholder bounds (8.0 to 24.0, nominal 16.0), leaving no value that reads as a tonnage
    - Check that no test imports `config/system-config.ts`
    - _Requirements: 14.5, 14.6_

  - [x]* 3.3 Write property test for configuration validation
    - Create `tests/config/config-schema.property.test.ts`
    - **Property 7: Config bounds and multiple-of-0.1 validation**
    - **Validates: Requirements 8.4, 14.1**

  - [x]* 3.4 Write property test for the configuration storage round trip with `yd³` values
    - Extend `tests/config/config-rows.property.test.ts` with `yd³`-scale generators
    - **Property 19: Settings round trip continues to hold with `yd³` values**
    - **Validates: Requirements 8.11**

- [x] 4. Checkpoint - Protocol, copy and configuration
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Migrations and cutover storage
  - [x] 5.1 Generate migration 0004 for the `DUMP_UNROUTED` alert type
    - Add `"DUMP_UNROUTED"` to `ALERT_TYPES` in `src/server/db/schema.ts`
    - Run `npm run db:generate -- --name haul_dump_unrouted` and commit the generated `drizzle/0004_haul_dump_unrouted.sql`, its snapshot and the journal entry exactly as generated. Do not edit the SQL
    - Do not touch `0000`-`0003`
    - _Requirements: 9.1, 12.7_

  - [x] 5.2 Create custom migration 0005 for the cutover time
    - Run `npx drizzle-kit generate --custom --name haul_unit_cutover`, then write one statement into the empty file: `INSERT IGNORE INTO cfg_meta (`key`, int_value, updated_at) VALUES ('haul_unit_cutover_at', UNIX_TIMESTAMP(), NOW(3));`
    - Add the `event_log` entry statement that records the count of `inventory` rows with a non-zero level and the count of `tonnage_log` rows (Req 9.3), in the same file
    - Do not run `db:migrate` against the user's real database
    - _Requirements: 9.1, 9.2, 9.3_

  - [x] 5.3 Read the cutover time through `ConfigRepo`
    - Add `readHaulUnitCutoverAt(): Promise<number | undefined>` to `src/server/config/config-repo.ts`
    - Implement it in `drizzle-config-repo.ts` with one select on `cfg_meta` key `haul_unit_cutover_at`, and in `memory-config-repo.ts` as an in-memory field that defaults to `undefined`, with a `setHaulUnitCutoverAt(at)` test helper
    - _Requirements: 2.5, 9.2_

  - [x] 5.4 Expose the cutover time on the resolved configuration
    - Add `haulUnitCutoverAt: number | undefined` to `ResolvedConfig["derived"]` in `config/config-schema.ts`
    - In `src/server/config-provider.ts` read it once with the database configuration load and attach it. The seed file and snapshot sources leave it `undefined`
    - Add `withHaulUnitCutoverAt(cfg, unixSeconds)` to `tests/fixtures/test-config.ts`, setting the same field, for the pre-cutover tests
    - _Requirements: 2.5, 9.2_

  - [x] 5.5 Rename the agent repo field aliases
    - In `src/server/db/agent-repo.ts` rename the TypeScript fields `FrameRow.netTonnageTenths` to `netVolumeTenths`, `scaleTicket` to `loadTicket`, `tonnageInBounds` to `volumeInBounds`, and the matching `TonnageLogRow` fields. Keep the Drizzle column key strings unchanged
    - Update `memory-repo.ts` and every user so the project type-checks
    - _Requirements: 4.3, 10.5_

  - [x]* 5.6 Write the MySQL integration test for migrations 0004 and 0005
    - In `tests/integration/mysql-schema.test.ts`, gated by `MYSQL_TEST_URL` and skipped otherwise, apply both migrations to a throwaway database and assert that `alerts.type` accepts `DUMP_UNROUTED`, that `cfg_meta` holds one `haul_unit_cutover_at` row with a plausible Unix-seconds value, and that running the `0005` SQL a second time leaves one row with the original value
    - Add a static check that the `0004` SQL contains no `cfg_meta` statement and that `0000`-`0003` are unchanged
    - _Requirements: 9.1, 9.2, 12.7_

- [x] 6. Checkpoint - Migrations and cutover storage
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Ingest: haul volume check and pre-cutover flag
  - [x] 7.1 Extend the alert helpers
    - In `src/server/agent/alerts.ts` let `TonnageReviewInput` carry `preCutover: true` as an alternative to `reportedTenths`, `minTenths` and `maxTenths`
    - Add `hasPreCutoverReview(repo, loadedFrameId)` beside `hasTonnageReview` (true when a `TONNAGE_REVIEW` alert on that frame has `detail.preCutover === true`)
    - Add `raiseDumpUnrouted(repo, input, events)` that inserts one `DUMP_UNROUTED` alert keyed by Frame ID with `detail { sourceCode, destCode }`, relying on the `uq_alerts_type_frame` index
    - _Requirements: 2.5, 12.2, 12.3, 12.4_

  - [x] 7.2 Flag pre-cutover and out-of-bounds `LOADED` frames at ingest
    - In `src/server/ingest/ingest-service.ts` rename `checkTonnage` to `checkHaulVolume` (reads `volumeTenths`) and add `isPreCutover(frame, cfg)` comparing the frame timestamp with `cfg.derived.haulUnitCutoverAt`
    - Check pre-cutover first. When true, store the frame with `volumeInBounds = null` and raise the Haul Review Alert with `{ preCutover: true }` in the same transaction. Otherwise keep the out-of-bounds rule (accept, store, alert, HTTP 200)
    - The agent layer must not read the cutover time or compare timestamps
    - Update `tests/server/ingest-service.test.ts` for the renames and add a pre-cutover example using the fixture helper
    - _Requirements: 2.5, 4.1, 4.2, 4.3_

  - [x]* 7.3 Write property test for out-of-bounds haul volume at ingest
    - Rename `tests/server/out-of-bounds-tonnage.property.test.ts` to `out-of-bounds-haul-volume.property.test.ts` and cover every `volumeTenths` from 0 to 65535
    - **Property 11: Out-of-bounds Haul Volume is accepted and flagged, never rejected**
    - **Validates: Requirements 4.1, 4.2, 4.3, 14.3**

- [x] 8. Crew Agent: haul volume decision, unrouted dumps, corrections
  - [x] 8.1 Replace `decideTonnage` with `decideHaulVolume`
    - In `src/server/agent/inventory.ts` return `ENTERED`, `ESTIMATED` or `PRE_CUTOVER` as in the design. `PRE_CUTOVER` is chosen only from `hasPreCutoverReview` on the linked frame
    - In `onDumpedAtHopper`, when the decision is `PRE_CUTOVER`, write no `tonnage_log` row, call no `addInventory`, publish no event, and leave the alert unresolved
    - Rename `TonnageDecision` to `HaulVolumeDecision` and update the callers
    - _Requirements: 2.5, 4.4, 4.5, 5.1, 5.2, 5.3, 6.1_

  - [x] 8.2 Raise `DUMP_UNROUTED` when the aggregate or plant is unknown
    - In `onDumpedAtHopper`, when `aggregateForSource` or `plantForDestination` is undefined, call `raiseDumpUnrouted` inside the ingest transaction, write no Haul Log entry and no Stockpile change, then return. Collect the broadcast event and publish only after commit
    - Keep the frame row stored, the load status recorded and the open `LOADED` frame consumed before the check
    - Raise no alert for a quarry source and a plant destination
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.8, 12.9, 5.7_

  - [x]* 8.3 Write property test for pre-cutover frames
    - Create `tests/server/pre-cutover-haul.property.test.ts` using `withHaulUnitCutoverAt`
    - **Property 8: Pre-cutover `LOADED` frame adds nothing and is flagged**
    - **Validates: Requirements 2.5, 4.4, 4.5, 5.2, 6.1**

  - [x]* 8.4 Write property test for stockpile and Haul Log agreement
    - Extend `tests/server/inventory.property.test.ts`
    - **Property 9: Stockpile equals the sum of its Haul Log entries**
    - **Validates: Requirements 5.1, 5.2, 5.3, 6.1**

  - [x]* 8.5 Write property test for re-ingest idempotence
    - Extend `tests/server/ingest-idempotence.property.test.ts`
    - **Property 10: Re-ingesting a frame changes the Stockpile once**
    - **Validates: Requirements 5.1, 5.2**

  - [x]* 8.6 Write property test for unrouted dumps writing nothing
    - Create `tests/server/dump-unrouted.property.test.ts`
    - **Property 14: Unrouted `DUMPED_AT_HOPPER` writes no Haul Log entry or Stockpile change**
    - **Validates: Requirements 12.1, 12.2**

  - [x]* 8.7 Write property test for one Unrouted Dump Alert per Frame ID
    - In `tests/server/dump-unrouted.property.test.ts`
    - **Property 15: At most one Unrouted Dump Alert per Frame ID**
    - **Validates: Requirements 12.3**

  - [x]* 8.8 Write property test that routed dumps raise no alert
    - In `tests/server/dump-unrouted.property.test.ts`
    - **Property 16: A routed `DUMPED_AT_HOPPER` never raises an Unrouted Dump Alert**
    - **Validates: Requirements 12.9**

  - [x]* 8.9 Write unit tests for the unrouted and pre-cutover cases
    - In `tests/server/inventory.test.ts` cover the Unrouted Dump Alert for no destination, a non-plant destination, no source, a non-quarry source and a duplicate frame, the unrouted-and-pre-cutover case, and the `decideHaulVolume` cases (linked and clean, linked with a pre-cutover alert, not linked). Use the fixture config only
    - _Requirements: 12.1, 12.3, 12.8, 14.4_

  - [x] 8.10 Move corrections and low-stock text to haul volume wording
    - In `src/server/agent/corrections.ts` route error messages through the renamed `haulVolumeMessages` and `alert-text.ts` functions so they say "haul volume" and `yd³`. Logic, `tonnageBoundsTenths` and `MAX_TENTHS` stay
    - Make the low-stock alert text in `src/copy/alert-text.ts` state level and threshold in `yd³`
    - Confirm `GET /api/inventory` and `GET /api/reports` return tenths and state `yd³` in their descriptions
    - Update `tests/server/corrections.test.ts` and `tests/server/low-stock.property.test.ts` unit literals
    - _Requirements: 5.5, 5.8, 6.5, 7.5, 7.6, 7.9, 10.6_

  - [x]* 8.11 Write property test for correction stockpile difference
    - Extend `tests/server/tonnage-correction.property.test.ts`
    - **Property 12: Haul Volume Correction changes the Stockpile by exactly the difference**
    - **Validates: Requirements 7.2, 7.4, 14.2**

  - [x]* 8.12 Write property test for rejected corrections
    - Extend `tests/server/correction-validation.property.test.ts`
    - **Property 13: Invalid or out-of-bounds Haul Volume Correction changes nothing**
    - **Validates: Requirements 7.5**

- [x] 9. Checkpoint - Server logic
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Driver App logic
  - [x] 10.1 Rename haul validation to haul volume
    - In `src/driver/haul-validation.ts` rename `TonnageBoundsTenths` to `HaulVolumeBoundsTenths`, `TonnageError` to `HaulVolumeError`, `validateScaleTicket` to `validateLoadTicket`, and use `haulVolumeMessages`. Keep `boundsFromTons` and the tenths arithmetic
    - Update `tests/driver/haul-validation.test.ts` for the new names and `yd³` text
    - _Requirements: 3.4, 3.5, 3.6, 3.10_

  - [x]* 10.2 Write property test for the haul entry acceptance rule
    - Rename `tests/driver/haul-validation.property.test.ts` content to the new names and unit text
    - **Property 5: Haul Entry acceptance rule**
    - **Validates: Requirements 3.4, 3.5, 3.10**

  - [x]* 10.3 Write property test for the haul entry prefill rule
    - In `tests/driver/haul-validation.property.test.ts`
    - **Property 6: Haul Entry prefill rule**
    - **Validates: Requirements 3.3**

  - [x] 10.4 Store the last haul volume under the new key
    - In `src/driver/session-store.ts` replace `LAST_TONNAGE_KEY` with `LAST_HAUL_VOLUME_KEY = "ghostlink_last_haul_volume"` and rename the getter and setter. Remove the old `ghostlink_last_tonnage` key once at startup and never parse it
    - Update `tests/driver/session-store.test.ts` to assert the new key and that the old key is never read as a haul volume
    - _Requirements: 2.6, 2.7_

  - [x] 10.5 Use haul volume in the Haul Entry controller path
    - In `src/driver/ui/driver-controller.ts` use the renamed payload fields and session methods in `haulEntryDefaults` and `confirmHaulEntry`. Persist the volume only after the frame is handed to the Transport Selector, and store the selected source as the route source when no route is stored
    - Update `src/driver/frame-assembler.ts` types if needed
    - _Requirements: 3.1, 3.3, 3.7, 3.8, 11.4_

  - [x] 10.6 Add the plant picker gate and confirm path
    - In `driver-controller.ts` make the `DUMPED_AT_HOPPER` branch of `tapStatus` return `{ kind: "open", screen: "plantPicker" }` when the route has no destination or its source is not `TAPANA_QTZ` or `MARACAS_LMS`, otherwise send at once
    - Add `plantPickerDefaults()` and `confirmPlantPicker({ source, destination })`: on confirm store the route and send through the existing `buildStatus`/`transmit` path, and keep the stored route unchanged on cancel or a failed send
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

  - [x]* 10.7 Write property test for the plant picker gate
    - Create `tests/driver/plant-picker.property.test.ts`
    - **Property 17: Plant Picker gate agrees with the stored route**
    - **Validates: Requirements 11.1, 11.6**

  - [x]* 10.8 Write property test for plant picker confirm and cancel
    - In `tests/driver/plant-picker.property.test.ts`, including a failing send
    - **Property 18: Plant Picker confirm stores the route and sends; cancel leaves it unchanged**
    - **Validates: Requirements 11.2, 11.3, 11.4, 11.5**

  - [x]* 10.9 Write unit tests for the controller
    - In `tests/driver/driver-controller.test.ts` cover each case of Requirement 11 (no route, non-quarry source, full route, confirm, cancel, failed send) and that `confirmHaulEntry` writes the new storage key
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 14.4_

- [x] 11. Driver App screens
  - [x] 11.1 Update the Haul Entry screen text
    - In `src/driver/ui/HaulEntry.tsx` and `HaulEntry.module.css` use `haulLabels`, the label "HAUL VOLUME" with `yd³`, the field "Load ticket number" with the hint "Optional", and `yd³` in the messages. Remove the words "net tonnage", "tonnes" and "tons"
    - Keep targets at 56 px or more and the layout free of scrolling at 360x640 and 640x360. Use tokens only
    - _Requirements: 1.1, 1.4, 3.2, 3.6, 3.9, 10.4, 13.1_

  - [x] 11.2 Build the Plant Picker screen
    - Create `src/driver/ui/PlantPicker.tsx` and `PlantPicker.module.css` as a `<main data-screen="PlantPicker">` with a title, a plant `Select` of the six Destination Plants by name, a quarry `Select` shown only when the stored source is not a quarry, and Confirm and Cancel buttons. Confirm is disabled until the required choices are made
    - Use the Radix wrappers in `src/ui/primitives/`, tokens only, icons only from the registry, copy from `src/copy/terms.ts`, targets of 64 px or more, focus on the title when it opens and back on the `DUMPED_AT_HOPPER` button when it closes, no scrolling at 360x640 and 640x360
    - _Requirements: 11.1, 11.2, 11.3, 11.5, 11.7, 13.1, 13.5_

  - [x] 11.3 Register and route the Plant Picker
    - Add `"plantPicker"` to `DriverScreenId` and `SCREEN_RENDERERS` in `src/driver/ui/screen-router.ts`, and render the open intent from `DriverShell`
    - Add `{ id: "PlantPicker", app: "driver", module: "src/driver/ui/PlantPicker.tsx" }` to `src/design/screens.ts`
    - Update `tests/design/checklist.test.ts` so `PlantPicker` is checked
    - _Requirements: 11.8, 13.2_

  - [x] 11.4 Write the UI review records
    - Create `docs/ui-review/PlantPicker.md` from `docs/ui-review-checklist.md`, fully completed
    - Update `docs/ui-review/HaulEntry.md` and `docs/ui-review/Main.md` for the unit change
    - Run `npm run check:ui-review`
    - _Requirements: 13.2_

  - [x] 11.5 Update and add Driver Playwright specs
    - Update `tests/e2e/driver/haul-entry.spec.ts`, `main.spec.ts`, `a11y.spec.ts`, `ui-review.spec.ts` and `screen-reader.spec.ts` for `yd³` text and the renamed labels
    - Add `tests/e2e/driver/plant-picker.spec.ts` covering open, confirm and cancel, axe-core with no serious or critical violations in `driver-day` and `driver-night`, and the no-scroll check at 360x640 and 640x360
    - Servers use `BLANK_DB_ENV`, and no host other than the GhostLink server is requested. Do not update baselines in this task
    - _Requirements: 13.3, 13.5, 13.6_

- [x] 12. Checkpoint - Driver App
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Dispatch Dashboard
  - [x] 13.1 Show haul volumes and stockpiles in `yd³`
    - In `src/dashboard/panels/` (`tonnage-model.ts`, `TonnageLog.tsx`, `TonnageCorrectionDialog.tsx`, `InventoryPanel.tsx`, `inventory-model.ts`, `quantity.ts`) and `fleet-model.ts` use the renamed copy and show the Haul Volume, Load Ticket Number, source, corrected indicator, cumulative and `ESTIMATED` portion, stockpile and low-stock threshold in `yd³`. Keep file names and internal identifiers
    - The dialog title is "CORRECT HAUL VOLUME"
    - _Requirements: 1.1, 5.6, 6.3, 6.4, 7.1, 7.7, 10.2, 10.4_

  - [x] 13.2 Rename the log tab label and keep its id
    - In `src/dashboard/console/layout.ts` and `Console.tsx` show the label "HAULS" from the copy module while the tab id and slot key `logs:TONNAGE` stay
    - _Requirements: 10.2, 10.5_

  - [x] 13.3 Add the Unrouted Dump and Haul Review alert display
    - In `src/ui/alerts/severity.ts` add `DUMP_UNROUTED` to `ALERT_TYPE_NAMES` and `SEVERITY_BY_TYPE` at `"warning"` (same as `TONNAGE_REVIEW`), and add the label override map so `TONNAGE_REVIEW` shows "HAUL REVIEW" and `DUMP_UNROUTED` shows "UNROUTED DUMP". The ready-mix "VOLUME REVIEW" stays
    - In `src/dashboard/fleet-state.ts` make `alertDetail` branch on `detail.preCutover === true` for `TONNAGE_REVIEW` and add the `DUMP_UNROUTED` case using `dumpUnroutedDetail`
    - Make `hasOpenAction` return false for `DUMP_UNROUTED`, and keep the Acknowledge control. Show the out-of-bounds alert with call sign, reported volume, bounds and a link to the correction control
    - _Requirements: 4.6, 4.7, 10.3, 12.5, 12.6_

  - [x] 13.4 Check the Settings Area for the unit change
    - Confirm the vehicle class, call sign and low-stock forms show `yd³` next to each dump field, a range hint and the Admin API message on the named field, the ready-mix nominal field shows `m³`, and the audit view shows old and new values in `yd³`
    - Fix any remaining `t` label in `src/dashboard/settings/` and `src/copy/`
    - _Requirements: 8.7, 8.8, 8.9, 8.10, 9.5_

  - [x] 13.5 Update the Dashboard UI review records
    - Update `docs/ui-review/Console.md` and `docs/ui-review/TonnageCorrectionDialog.md` for the unit and label changes
    - Run `npm run check:ui-review`
    - _Requirements: 13.2_

  - [x] 13.6 Update the Dashboard Playwright specs
    - Update `tests/e2e/dashboard/alerts-inventory-logs.spec.ts` with a `DUMP_UNROUTED` alert row, a pre-cutover Haul Review alert, the HAULS tab name and axe-core checks in `dash-dark` and `dash-light`. Update `console-layout.spec.ts`, `console-shell.spec.ts`, `settings.spec.ts`, `screen-reader.spec.ts` and `fleet-map-frames.spec.ts` where they show tonnes or the old labels
    - Servers use `BLANK_DB_ENV`. Check no scrolling at 1920x1080. Do not update baselines in this task
    - _Requirements: 13.3, 13.5, 13.6_

  - [x]* 13.7 Update the Dashboard unit tests
    - Update `tests/dashboard/settings-entities.test.ts`, `dashboard-units.test.ts`, `tonnage-correction.test.ts`, `alerts-inventory-logs.test.ts`, `alerts-inventory-logs-render.test.ts` and `fleet-state.test.ts` for `yd³`, the HAULS label, and the `DUMP_UNROUTED` row and severity
    - _Requirements: 10.2, 10.3, 12.5, 14.7_

- [ ] 14. Sweep of existing tests and copy scan
  - [x] 14.1 Update every remaining test that mentions tonnes
    - Run `rg -i "tonne|tonnage|\bt\b|scale ticket" tests` and update each hit in `tests/server`, `tests/driver`, `tests/dashboard`, `tests/protocol`, `tests/modem`, `tests/ui`, `tests/design` and `tests/e2e` that concerns a dump haul or stockpile. Keep identifiers that stay (Req 10.5)
    - Run `npm test` and `npx tsc --noEmit`
    - _Requirements: 14.5, 14.7, 14.8_

  - [ ]* 14.2 Write the copy scan test
    - In `tests/ui/` add a static scan, in the style of `tests/design/no-live-config.test.ts`, that fails when user-facing copy for a dump haul or a stockpile contains the unit `t`, "tonnage", "tonnes" or "scale"
    - Extend `tests/ui/screen-reader-copy.test.ts` so `yd³` is spoken as "cubic yards"
    - _Requirements: 10.7, 13.8_

- [~] 15. Checkpoint - All code and tests
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 16. Playwright baselines
  - [~] 16.1 Regenerate the baselines that show tonnes
    - Run `npm run worklets`, then update only the affected specs with `npx playwright test <spec files> --update-snapshots` for the Driver projects (`driver-day-portrait`, `driver-night-portrait`, `driver-day-landscape`, `driver-night-landscape`) and the Dashboard projects (`dash-dark`, `dash-light`, `dash-dark-compact`, `dash-light-compact`) as each spec applies
    - Expected changes: `driver/haul-entry`, `driver/main`, new `driver/plant-picker`, `dashboard/alerts-inventory-logs`, `dashboard/console-shell`, `dashboard/console-layout` and `dashboard/fleet-map-frames` if they show a haul volume, stockpile or changed label, and `dashboard/settings` if it shows a `yd³` field
    - Run `git status` and `git diff --stat` and review each changed image. Revert any baseline that changed for a reason other than the unit or label change. Keep committed baselines of unchanged screens
    - _Requirements: 13.4_

- [ ] 17. Steering and documentation
  - [~] 17.1 Update the steering files
    - `.kiro/steering/ui.md`: change the example to "Every quantity has a unit (`18.5 yd³`, `6.0 m³`)"
    - `.kiro/steering/tech.md`: say that haul volume (cubic yards) and inventory are stored as integer tenths
    - `.kiro/steering/product.md`: say that the Kiro Crew Agent handles inventory and haul volume
    - _Requirements: 15.1, 15.2, 15.3_

  - [~] 17.2 Write the deployment document
    - Create `docs/deploying-haul-cubic-yards.md` with the ordered steps: drain the Outbox of every phone, deploy and run `npm run db:migrate` (migrations `0004` and `0005`), reload every Driver App so the new bundle and the new storage key are used, check the Haul Unit Cutover Time in `cfg_meta` and the `event_log` row counts, then set the real bounds, Nominal Loads and low-stock thresholds in Settings
    - Explain that a `LOADED` frame still in an Outbox is delivered unchanged and is flagged as sent before the cutover, that its volume is not booked and that a dispatcher books it by hand, and that a retried `0005` keeps the original cutover time. State that migrated numbers are shown as `yd³` without conversion
    - _Requirements: 9.6, 9.7, 15.5_

  - [~] 17.3 Update comments and the screen-reader document
    - Replace "tonnes", "tons" and "tonnage" in the comments of the changed source files with this spec's wording, keeping the `(Req N)` citation style with this spec's numbers
    - Update `docs/screen-reader-pass.md` to cover the Haul Entry Screen, the plant selection screen and the Haul Review and Unrouted Dump alerts, with the spoken unit "cubic yards"
    - Update `docs/server.md` where it describes the tonnage units or the migration list
    - _Requirements: 13.8, 15.4_

- [~] 18. Final checkpoint - Run every gate
  - Run each gate and fix failures before moving on: `npm run tokens`, `npm run tokens:check`, `npm run lint`, `npm run check:ui-review`, `npm test`, `npx tsc --noEmit`, `npm run build`, and `npx playwright test` in all 8 projects (`driver-day-portrait`, `driver-night-portrait`, `driver-day-landscape`, `driver-night-landscape`, `dash-dark`, `dash-light`, `dash-dark-compact`, `dash-light-compact`)
  - If `MYSQL_TEST_URL` points at a throwaway database, run `npm test` once with it set so the migration test runs. Never use the real database
  - Confirm `git diff --stat` shows no edit to `drizzle/0000`-`0003` or to the generated `0004` SQL
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties (Properties 1 to 19 of `design.md`)
- Unit tests validate specific examples and edge cases

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["1.3", "2.2", "2.3"] },
    { "id": 3, "tasks": ["2.4"] },
    { "id": 4, "tasks": ["2.5", "3.1"] },
    { "id": 5, "tasks": ["3.2"] },
    { "id": 6, "tasks": ["3.3", "3.4"] },
    { "id": 7, "tasks": ["4"] },
    { "id": 8, "tasks": ["5.1"] },
    { "id": 9, "tasks": ["5.2"] },
    { "id": 10, "tasks": ["5.3"] },
    { "id": 11, "tasks": ["5.4"] },
    { "id": 12, "tasks": ["5.5"] },
    { "id": 13, "tasks": ["5.6"] },
    { "id": 14, "tasks": ["6"] },
    { "id": 15, "tasks": ["7.1"] },
    { "id": 16, "tasks": ["7.2"] },
    { "id": 17, "tasks": ["7.3", "8.1"] },
    { "id": 18, "tasks": ["8.2"] },
    { "id": 19, "tasks": ["8.3", "8.4", "8.5", "8.9"] },
    { "id": 20, "tasks": ["8.6", "8.10"] },
    { "id": 21, "tasks": ["8.7", "8.11"] },
    { "id": 22, "tasks": ["8.8", "8.12"] },
    { "id": 23, "tasks": ["9"] },
    { "id": 24, "tasks": ["10.1"] },
    { "id": 25, "tasks": ["10.2", "10.4"] },
    { "id": 26, "tasks": ["10.3", "10.5"] },
    { "id": 27, "tasks": ["10.6"] },
    { "id": 28, "tasks": ["10.7", "10.9"] },
    { "id": 29, "tasks": ["10.8"] },
    { "id": 30, "tasks": ["11.1", "11.2"] },
    { "id": 31, "tasks": ["11.3"] },
    { "id": 32, "tasks": ["11.4", "11.5"] },
    { "id": 33, "tasks": ["12"] },
    { "id": 34, "tasks": ["13.1", "13.2"] },
    { "id": 35, "tasks": ["13.3"] },
    { "id": 36, "tasks": ["13.4"] },
    { "id": 37, "tasks": ["13.5", "13.6", "13.7"] },
    { "id": 38, "tasks": ["14.1"] },
    { "id": 39, "tasks": ["14.2"] },
    { "id": 40, "tasks": ["15"] },
    { "id": 41, "tasks": ["16.1"] },
    { "id": 42, "tasks": ["17.1", "17.2", "17.3"] },
    { "id": 43, "tasks": ["18"] }
  ]
}
```
