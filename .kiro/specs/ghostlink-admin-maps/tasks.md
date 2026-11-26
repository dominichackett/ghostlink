# Implementation Plan: GhostLink Admin, Maps and Pin Picker

## Overview

This plan builds the three features in dependency order: the pure configuration modules first, then the database-backed `ConfigService` and `ConfigProvider` rework, then the Admin API and Settings Area, then the satellite tileset and map type control, then the Pin Picker, each ending with a checkpoint. Pure modules (call-sign pattern, config row mapping, change pipeline, password/lockout/session logic, map-type and pin-model helpers) are built and property-tested before the code that wires them to MySQL, HTTP or the DOM, so nothing is left unintegrated. Client config-consumer migration (removing the build-time `config/system-config` imports) happens right after the new `GET /api/config` shape exists, so the app runs on the new path for the rest of the plan instead of carrying two paths in parallel.

Property-based tests use fast-check with Vitest (`npm test` runs `vitest --run`), at least 100 runs, tagged `Feature: ghostlink-admin-maps, Property N: <title>`, placed next to the pure module they exercise. MySQL integration tests run only when `MYSQL_TEST_URL` is set and must never point at a real database. All new tables are added by one new Drizzle migration (task 2.3); no applied migration is edited. This is TypeScript throughout, matching the rest of the repository (`tsconfig.json` strict, ES2022, ESM), so no implementation language choice is needed.

## Tasks

- [ ] 1. Shared pure modules: call sign pattern, Map Bounds, public config shape
  - [ ] 1.1 Extract the shared call sign pattern
    - Create `src/protocol/call-sign.ts` exporting `CALL_SIGN_RE` (built from `CALL_SIGN_LEN`), `isValidCallSign(s)` and `normaliseCallSignInput(s)` (uppercases)
    - Update `src/protocol/frame.ts` to import `CALL_SIGN_RE` from this module instead of its local copy, with no behavior change to `encodeFrame`/`parseFrame`
    - _Requirements: 5.1, 5.2_

  - [ ]* 1.2 Write property test for call sign validation agreement
    - **Property 5: Call sign validation agrees with the frame encoder**
    - **Validates: Requirements 5.1, 5.2**

  - [ ] 1.3 Implement Map Bounds helpers
    - Create `config/map-bounds.ts`: `MapBounds` type, `DEFAULT_MAP_BOUNDS` (west -61.95, south 10.03, east -60.89, north 10.85), `inBounds(lat, lon, bounds)`, `boundsMessage(field, bounds)`
    - _Requirements: 7.9, 20.1, 20.3_

  - [ ] 1.4 Extend `config/config-schema.ts` types and `validateConfig`
    - Add `MapBounds`, `SavedSite`, `savedSites`, `map: { bounds }` to `SystemConfig`; add `retired?: boolean` to `callSigns` entries and `ReturnReason`
    - Add validation: call sign pattern (via `isValidCallSign`), site name length and uniqueness without case, site coordinate ranges, Map Bounds ordering (west < east, south < north), Saved Pour Site code pattern (`^[A-Z0-9_]{1,32}$`), Return Reason label length (1-32), additional credential key names (`pin`, `adminPin`, `setupCode`, `salt`), and rejection of tonnage/volume values that are not multiples of 0.1 or rates not multiples of 0.01
    - Update `config/system-config.ts` (Seed File) to add `savedSites: {}` and `map: { bounds: DEFAULT_MAP_BOUNDS }` so it keeps satisfying `SystemConfig`
    - _Requirements: 1.1, 4.9, 4.10, 5.1, 6.1, 6.4, 6.5, 7.9_

  - [ ]* 1.5 Write unit tests for the extended `validateConfig`
    - Cover each new rule's accept and reject boundary (call sign pattern, site name case-insensitive clash, Map Bounds ordering, Saved Pour Site code pattern, return reason label length, new credential keys, non-multiple-of-0.1 tonnage)
    - _Requirements: 4.9, 4.10_

  - [ ] 1.6 Define the public config shape
    - Create `config/public-config.ts`: `PublicConfig` type (adds `version`, `source`, `savedSites`, `loadingSites`, `lowStockTons`, `hydration`, `map`, `operationalDayOffsetMinutes`, retired flags, to the existing public blocks), `isPublicConfig(v)`, `toPublicConfig(cfg, meta)`
    - Update `src/server/http/query-handlers.ts` `toPublicConfig`/`handleConfig` to delegate to this module, and update `src/driver/ui/public-config.ts` to import `PublicConfig`/`isPublicConfig` from it instead of its local copy
    - _Requirements: 13.1, 13.15_

  - [ ]* 1.7 Write unit tests for `toPublicConfig` and `isPublicConfig`
    - Assert every documented block is present, retired entries keep their flag, and a body missing the new blocks is still accepted (old cache compatibility)
    - _Requirements: 13.1_

- [ ] 2. Checkpoint - Shared modules complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 3. Config storage: tables, row mapping, repo interface
  - [ ] 3.1 Add the configuration tables to the schema
    - Add `cfg_meta`, `cfg_vehicle_classes`, `cfg_call_signs`, `cfg_sites`, `cfg_loading_sites`, `cfg_low_stock`, `cfg_hydration`, `cfg_transport`, `cfg_beacon`, `cfg_tickets`, `cfg_pour`, `cfg_return_reasons`, `cfg_status_labels`, `cfg_theme`, `cfg_server`, `cfg_map`, `cfg_audit`, `admin_credential`, `admin_auth_state` to `src/server/db/schema.ts`, with InnoDB, `utf8mb4`, UTC `datetime(3)`, as specified in design.md Data Models
    - _Requirements: 1.1, 1.3, 1.4_

  - [ ] 3.2 Implement pure row mapping
    - Create `src/server/config/config-rows.ts`: `toRows(config): ConfigRows`, `fromRows(rows): SystemConfig`, converting tons/m³ to tenths and TTD to cents with `Math.round` and back, stable key ordering
    - _Requirements: 1.2, 1.9_

  - [ ]* 3.3 Write property test for the configuration storage round trip
    - **Property 1: Configuration storage round trip**
    - **Validates: Requirements 1.9**

  - [ ] 3.4 Generate the migration
    - Run `npm run db:generate` to produce `drizzle/0003_config_tables.sql` and its meta snapshot from the task 3.1 schema changes; do not hand-edit the generated SQL
    - _Requirements: 1.3_

  - [ ] 3.5 Define the `ConfigRepo` interface and the in-memory implementation
    - Create `src/server/config/config-repo.ts` (interface: `readMeta`, `readRows`, `transaction(fn)` with `lockMeta`, `readRows`, `writeRows(diff)`, `appendAudit(entries)`, `setVersion(n)`, `countReferences(kind, key)`) and `src/server/config/memory-config-repo.ts`
    - _Requirements: 1.5, 4.4, 4.6, 11.1, 11.3_

  - [ ] 3.6 Implement the Drizzle `ConfigRepo`
    - Create `src/server/config/drizzle-config-repo.ts` over the task 3.1 tables, implementing the transaction-scoped interface including `SELECT ... FOR UPDATE` on `cfg_meta` inside `lockMeta`
    - _Requirements: 1.3, 4.4, 4.6, 4.7_

  - [ ]* 3.7 Write MySQL integration test for the Drizzle config repo
    - Gated by `MYSQL_TEST_URL`, skipped otherwise; exercises seeding, a transactional write, and the `cfg_meta` lock against a throwaway database
    - _Requirements: 1.3, 1.5, 4.4_

- [ ] 4. Checkpoint - Config storage complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 5. Configuration change pipeline and seeding
  - [ ] 5.1 Implement the pure change pipeline
    - Create `src/server/config/config-changes.ts`: `ChangeOp` union (create/update/delete/retire/restore per part), `applyChange(current, op): { candidate, audit[], changed }` producing old/new values per entity, no-op detection (criterion 4.8)
    - _Requirements: 4.1, 4.3, 4.8, 11.1_

  - [ ]* 5.2 Write property test for no-op changes
    - **Property 4: A no-op change writes no audit entry and does not advance the version**
    - **Validates: Requirements 4.8**

  - [ ]* 5.3 Write property test for audit reconstruction
    - **Property 13: Audit entries reconstruct prior field values**
    - **Validates: Requirements 11.1, 11.8**

  - [ ]* 5.4 Write property test for credential exclusion from audit entries
    - **Property 14: No credential value appears in an audit entry**
    - **Validates: Requirements 11.4, 8.9**

  - [ ] 5.5 Implement reference-rule checks
    - Create `src/server/config/reference-rules.ts`: `checkReferences(op, counts)` encoding the block/retire-only/allow rules for call signs, vehicle classes, sites, return reasons (Requirements 5.10-5.13, 6.2, 6.3, 7.2, 7.5)
    - _Requirements: 5.10, 5.11, 5.12, 5.13, 6.2, 6.3, 7.2, 7.5_

  - [ ]* 5.6 Write property test for Protocol Site immutability
    - **Property 7: Protocol Site identity is immutable**
    - **Validates: Requirements 6.2, 6.3**

  - [ ]* 5.7 Write property test for retire/restore round trip
    - **Property 6: Retiring then restoring a call sign or return reason is a round trip**
    - **Validates: Requirements 5.7, 5.9, 7.3**

  - [ ]* 5.8 Write property test for Saved Pour Site uniqueness
    - **Property 8: Saved Pour Site codes and names are unique**
    - **Validates: Requirements 6.4, 6.5**

  - [ ] 5.9 Implement `ConfigService`
    - Create `src/server/config/config-service.ts`: `loadOrSeed()` (seed when `cfg_meta` has no seeded marker, in one transaction, rolling back and retrying later on failure), `change(op, operator, baseVersion)` (lock, build candidate, `validateConfig`, reference checks, write rows + audit + version in one transaction, conflict on version mismatch), `listAudit(filter)`
    - _Requirements: 1.5, 1.6, 1.7, 1.8, 4.1, 4.2, 4.4, 4.5, 4.6, 4.7, 4.11 (event_log on failure)_

  - [ ]* 5.10 Write property test for concurrent changes at the same base version
    - **Property 3: Concurrent changes at the same base version: exactly one succeeds**
    - **Validates: Requirements 4.6, 4.7**

  - [ ] 5.11 Implement `src/server/config/config-seed.ts`
    - The only module importing `config/system-config`; exports `seedConfig()` (validates the Seed File before seeding, records `CONFIG_SEED_FAILED` to `event_log` on failure) and `bootstrapSettings()` (the `db` block)
    - _Requirements: 1.6, 2.1, 2.2_

  - [ ]* 5.12 Write unit tests for `ConfigService` against the in-memory repo
    - Seeding idempotency, conflict response shape, reference-blocked delete, retire-then-list, no-op change, rollback on validation failure
    - _Requirements: 1.5, 1.7, 4.3, 4.5, 4.6, 4.7_

- [ ] 6. Checkpoint - Change pipeline complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 7. Config provider rework and snapshot
  - [ ] 7.1 Implement the configuration snapshot module
    - Create `src/server/config/config-snapshot.ts`: `readSnapshot(path)` (validates with `validateConfig`), `writeSnapshot(path, {version, config})` (temp file then rename), path from `GHOSTLINK_CONFIG_SNAPSHOT` or `.cache/config-snapshot.json`
    - _Requirements: 3.4, 3.7_

  - [ ] 7.2 Rework `src/server/config-provider.ts`
    - Replace the file-loader/watcher with: `start()` activates the snapshot, falling back to the Seed File (via `config-seed.ts`) if the snapshot is missing or invalid; add `activate(config, version, source)`, `version()`, `source()`, `subscribe(listener)`, `lastFailure()`; keep `get()`, `reload()`, `stop()`; on activation failure keep the previous config and record `CONFIG_RELOAD_FAILED` to `event_log`; on every successful activation write the snapshot and record the Config Source
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.11_

  - [ ]* 7.3 Write property test for invalid candidates never replacing a valid configuration
    - **Property 2: Invalid candidate never replaces a valid active configuration**
    - **Validates: Requirements 3.3**

  - [ ] 7.4 Wire `ConfigService` and the reworked provider into the service container
    - Update `src/server/container.ts`: `registerConfig(repo)` builds `ConfigService`, subscribes the provider to its commits; the `onFirstConnect` hook order becomes migrations, `configService.loadOrSeed()` then `provider.activate(...)`, then schedulers; `Services` gains `configService?`
    - Update `server.ts` to call `registerConfig` once the pool is built
    - _Requirements: 1.5, 3.1, 3.9_

  - [ ] 7.5 Add the Configuration Version to sync messages and the health endpoint
    - Update `src/server/sync/messages.ts`: `BroadcastMessage` gains `{type:"config", version}`, `SnapshotMessage` gains `configVersion`; update `SyncHub` to broadcast on provider `subscribe` callbacks; update `src/app/api/health/route.ts` to add `config: {source, version}`
    - _Requirements: 3.10, 13.3, 13.4_

  - [ ]* 7.6 Write unit tests for the reworked config provider and sync/health additions
    - Snapshot fallback chain (database → snapshot → seed file), activation failure keeps previous config, health endpoint reports source/version, sync broadcasts a config message on activation
    - _Requirements: 3.1, 3.4, 3.6, 3.10, 13.3, 13.4_

- [ ] 8. Checkpoint - Config provider and sync complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Test isolation: fixture configuration
  - [ ] 9.1 Create the Fixture Configuration
    - Create `tests/fixtures/test-config.ts`: a deeply frozen, typed `SystemConfig` literal with at least one entry per Configuration Part, call sign names different from the Seed File, and does not import `config/system-config`; add `arbConfig`, a fast-check arbitrary for valid configurations, next to it
    - _Requirements: 14.1, 14.2, 14.6_

  - [ ]* 9.2 Write a test asserting the Fixture Configuration passes `validateConfig`
    - _Requirements: 14.3_

  - [ ] 9.3 Migrate existing tests off the Seed File
    - Update every test under `tests/` that imports `config/system-config` (for example `tests/server/crew-agent.test.ts`, `demurrage.test.ts`, `demurrage.property.test.ts`, `completion-once.property.test.ts`, `beacon-ack-state.property.test.ts`, `tests/ui/icons-terms.test.ts`, `tests/ui/map.test.ts`) to import `tests/fixtures/test-config.ts` instead, except the one seed test created in task 9.4
    - _Requirements: 14.7_

  - [ ] 9.4 Create the dedicated seed file test
    - Create `tests/config/seed.test.ts`: asserts the Seed File passes `validateConfig` and that `seedConfig()` against an empty in-memory repo writes every Configuration Part; this is the only test allowed to import `config/system-config`
    - _Requirements: 14.5_

  - [ ] 9.5 Add the static no-live-config scan
    - Create `tests/design/no-live-config.test.ts`: fails if any file under `tests/` or any `src/**/*.test.ts` file imports `config/system-config`, except `tests/config/seed.test.ts`
    - _Requirements: 14.4_

  - [ ] 9.6 Add the ESLint rule banning the static config import outside the seed module
    - Create `eslint-rules/rules/no-static-config.mjs`: reports an import of a specifier ending in `config/system-config` from any file under `src/` other than `src/server/config/config-seed.ts`; register it in `eslint-rules/index.mjs` and `eslint.config.mjs`
    - _Requirements: 13.16_

- [ ] 10. Checkpoint - Test isolation complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 11. Client configuration consumers move to runtime config
  - [ ] 11.1 Implement the Dashboard config store
    - Create `src/dashboard/config/config-store.ts`: framework-free store (`getSnapshot`, `subscribe`, `load`, `applyVersion`) that fetches `/api/config`, validates with `isPublicConfig`, swaps once, retries every 5s on failure while keeping the held value, states `loading`/`ready`/`error`
    - Create `src/dashboard/config/ConfigProvider.tsx` and `useConfig()` (React context over the store with `useSyncExternalStore`)
    - _Requirements: 13.5, 13.6, 13.7, 13.13, 13.14_

  - [ ]* 11.2 Write property test for the config store version monotonicity
    - **Property 17: Config client version never regresses**
    - **Validates: Requirements 13.5, 13.6**

  - [ ] 11.3 Update `fleet-state.ts`, `MapPanel.tsx`, `inventory-model.ts`, `tonnage-model.ts`, `volume-model.ts` to take configuration at runtime
    - `fleet-state.ts`: take `dayOffsetMinutes` from the snapshot message only, remove the Seed File fallback import
    - `MapPanel.tsx`: use `useConfig()` and pass the config into `buildMapViews`
    - `inventory-model.ts`, `tonnage-model.ts`, `volume-model.ts`: change the module-level `const config = systemConfig` into a function parameter (`config` first), update call sites to pass `useConfig()` or the panel's received config
    - _Requirements: 13.15_

  - [ ] 11.4 Update `src/copy/terms.ts`, `src/app/layout.tsx`, and theme consumers
    - `terms.ts`: make the `ui` parameter of `statusLabels`, `statusLabel`, `statusLabelDisplay` required (remove the Seed File default)
    - `layout.tsx`: set `export const dynamic = "force-dynamic"`, build the theme script per request from `getServices().config.get().ui`, falling back to `config-seed.ts`'s bootstrap values only if services are unavailable (for example during `next build`)
    - `theme-store.ts` and the Driver `ThemeController`: subscribe to configuration changes and re-evaluate the theme
    - _Requirements: 13.8, 13.9, 13.15_

  - [ ] 11.5 Update the style guide sample data
    - Create `src/ui/styleguide/sample-config.ts` with local sample data; update `src/ui/styleguide/ComponentSections.tsx` to use it instead of `config/system-config`
    - _Requirements: 13.16_

  - [ ] 11.6 Update the Driver App public config client
    - Update `src/driver/ui/public-config.ts` to import `PublicConfig`/`isPublicConfig` from `config/public-config.ts` (if not already done in task 1.6) and add `refreshPublicConfig(deps)` comparing versions; wire the driver controller to call it on start, on reconnect, and on a `config` event from `/api/tickets/stream`
    - _Requirements: 13.10, 13.11, 13.12_

  - [ ]* 11.7 Write unit tests for the client config migration
    - Dashboard panels render their loading/error states with no configuration, re-render with new values after a swap, Driver App keeps its screen and Active Ticket across a config refresh, offline Driver App keeps using its cache
    - _Requirements: 13.11, 13.12, 13.13, 13.14_

- [ ] 12. Checkpoint - Client configuration migration complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 13. Admin authentication: password, lockout, sessions, setup
  - [ ] 13.1 Implement password hashing and policy
    - Create `src/server/admin/password.ts`: `hashPin(pin, costOverride?)` (scrypt, 16-byte salt, cost embedded in the stored string), `verifyPin(pin, stored)` (constant-time compare), `validatePinPolicy(pin)` (6-64 chars, not a single repeated character)
    - _Requirements: 8.7, 8.8, 8.10_

  - [ ]* 13.2 Write property test for the PIN policy predicate
    - **Property 9: PIN policy predicate**
    - **Validates: Requirements 8.7**

  - [ ]* 13.3 Write property test for the password hash round trip
    - **Property 10: Password hash round trip**
    - **Validates: Requirements 8.7, 8.8, 8.10**

  - [ ] 13.4 Implement the lockout state machine
    - Create `src/server/admin/lockout.ts`: pure `attempt(state, ok, now)` over `{failedCount, lockedUntil}`, five consecutive failures lock for 15 minutes
    - _Requirements: 9.11, 9.12, 9.13, 9.14_

  - [ ]* 13.5 Write property test for the lockout state machine
    - **Property 11: Lockout triggers after five consecutive failures and clears on success**
    - **Validates: Requirements 9.11, 9.14**

  - [ ] 13.6 Implement the session store
    - Create `src/server/admin/session-store.ts`: `create(operator, now)` (32-byte base64url token, stores `sha256(token)`), `touch(token, now)` (15-minute idle, 8-hour absolute limits, injected clock), `end`, `endAllExcept`, `clear`
    - _Requirements: 9.1, 9.2, 9.4, 9.5, 9.6, 9.7, 9.8_

  - [ ]* 13.7 Write property test for session expiry
    - **Property 12: Session expiry is a pure function of elapsed time**
    - **Validates: Requirements 9.5, 9.6**

  - [ ] 13.8 Implement the Setup Code holder
    - Create `src/server/admin/setup-code.ts`: `ensure()` (12 chars from an unambiguous alphabet via `crypto.randomInt`, prints through an injected `print`, keeps only the SHA-256 digest), `verify(code)` (5-failure regeneration), reads `GHOSTLINK_ADMIN_SETUP_CODE` when set
    - _Requirements: 8.2, 8.3, 8.4, 8.6_

  - [ ] 13.9 Implement `AdminService`
    - Create `src/server/admin/admin-service.ts`: `status(req)`, `setup`, `unlock`, `lock`, `changePin`, `resetPinFromHost`; writes auth audit entries through `ConfigRepo` (part `ADMIN`) with no PIN value; `unlock` applies the lockout state machine and session store; `changePin` ends every other session
    - _Requirements: 8.1, 8.5, 8.9, 8.11, 8.13, 9.1, 9.3, 9.9, 9.15_

  - [ ] 13.10 Implement `scripts/admin-reset-pin.ts`
    - `npm run admin:reset-pin`: reads `MYSQL_*` env vars, prompts for a new PIN twice without echo (raw-mode stdin), calls `resetPinFromHost`, ends every session, clears the lockout, writes an audit entry with operator `host-cli` and the OS user name
    - _Requirements: 8.12_

  - [ ]* 13.11 Write unit tests for `AdminService`
    - Setup with correct/wrong Setup Code, five-failure Setup Code regeneration, unlock success/failure/lockout, PIN change ends other sessions, reset-from-host clears lockout, MySQL-unavailable 503 behavior
    - _Requirements: 8.1, 8.5, 8.6, 8.11, 8.12, 8.13, 9.11, 9.12_

- [ ] 14. Checkpoint - Admin authentication logic complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 15. Admin API routes
  - [ ] 15.1 Implement admin HTTP handler guards
    - Create `src/server/http/admin-handlers.ts`: `requireSession`, `requireCsrf` (header `X-GhostLink-Admin: 1` and matching `Origin`), JSON body reader with a 64 KB cap, status code mapping (400/401/403/409/422/429/503), `Cache-Control: no-store` on every response; `server.ts` strips any incoming `x-ghostlink-remote-addr` header and sets it from the socket
    - _Requirements: 9.9, 9.10, 12.6, 12.7, 12.8_

  - [ ] 15.2 Implement the auth routes
    - Create `src/app/api/admin/status/route.ts`, `setup/route.ts`, `session/route.ts` (POST and DELETE), `pin/route.ts`, delegating to `AdminService` through the guards
    - _Requirements: 12.1, 12.2_

  - [ ] 15.3 Implement the config admin routes
    - Create `src/app/api/admin/config/route.ts` (GET: every part with Bootstrap Settings, retired flags, reference counts) and `src/app/api/admin/config/[part]/route.ts` / `[part]/[key]/route.ts` (POST/PUT/DELETE, retire/restore), delegating to `ConfigService.change` with the base Configuration Version from the body
    - _Requirements: 12.3, 12.4_

  - [ ] 15.4 Implement the audit route
    - Create `src/app/api/admin/audit/route.ts` (GET, filters: part, entity, operator, date range, pages of at most 200), delegating to `ConfigService.listAudit`
    - _Requirements: 12.5_

  - [ ]* 15.5 Write integration tests for the admin HTTP routes
    - Status codes for each error path (missing session, bad origin, version conflict, validation error, lockout, MySQL unavailable), body size cap, `Cache-Control` header, end-to-end setup→unlock→change→audit flow against the in-memory config repo
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9_

- [ ] 16. Checkpoint - Admin API complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 17. Settings Area UI
  - [ ] 17.1 Implement the settings descriptor registry and unit conversion
    - Create `src/dashboard/settings/parts.ts` (per-part descriptors: id, kind, fields with unit/input type/min/max/step/hint, identity field) and `src/dashboard/settings/units.ts` (`displayToStored`/`storedToDisplay` per unit)
    - _Requirements: 7.6, 7.7, 7.10_

  - [ ] 17.2 Implement the admin API client and primitive additions
    - Create `src/dashboard/settings/admin-api.ts` (typed client sending `X-GhostLink-Admin` and `baseVersion`, mapping status codes to `src/copy/terms.ts` messages)
    - Extend `src/ui/primitives/ToggleGroup.tsx` with `unavailable?: {description}` per option and `size?: "default" | "compact"` (needed later by the Map Type Control but added here alongside the other primitive work); extend `src/ui/primitives/Dialog.tsx` with a `size="map"` variant
    - Add a `settings` icon to `src/ui/icons/registry.ts`
    - _Requirements: 10.6, 10.7_

  - [ ] 17.3 Implement `UnlockForm` and `SetupForm`
    - Create `src/dashboard/settings/UnlockForm.tsx`, `SetupForm.tsx`: Operator Name, PIN fields, Setup Code field on setup, Lockout end time display in 24-hour America/Port_of_Spain time; register screen `SettingsUnlock`
    - _Requirements: 8.1, 9.16, 10.10_

  - [ ] 17.4 Implement `SettingsRoot` and `SettingsArea` shell
    - Create `src/dashboard/settings/SettingsRoot.tsx` (reads `/api/admin/status`, renders unlock/setup/area, handles 401 by returning to unlock) and `SettingsArea.tsx` (left navigation of the 15 parts plus audit, header with version/source/last change, Lock button); create `src/app/dashboard/settings/page.tsx`; register screen `Settings`; add the console header link and the `,` shortcut in `shortcuts.ts` and `ShortcutHelp`
    - _Requirements: 10.1, 10.2, 10.9, 10.11, 10.12, 10.17_

  - [ ] 17.5 Implement `EntityTable`, `EntityDialog`, `SingletonForm`, `ConfirmDialog`
    - Build the four generic components from the task 17.1 descriptors; `EntityTable`/`EntityDialog` serve Vehicle Classes, Call Signs, Sites, Return Reasons; `SingletonForm` serves the remaining parts; `ConfirmDialog` shows reference counts and (for call sign retirement) open tickets/timers; field errors use the `firstInvalid`/focus pattern of `TicketForm`; unsaved-change navigation prompts a discard confirmation
    - Register screen `SettingsConfirm`
    - _Requirements: 5.3, 5.6, 5.10, 6.10, 7.1, 7.3, 7.8, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.14_

  - [ ] 17.6 Implement the audit view
    - Create `src/dashboard/settings/AuditView.tsx`: paged `DataTable`, filters part/entity/operator/date range, old/new values shown with the descriptor units, times in 24-hour America/Port_of_Spain with the time zone stated in the header
    - _Requirements: 11.5, 11.6, 11.7_

  - [ ] 17.7 Wire read-only and offline states
    - `SettingsArea` shows the active configuration as read-only with a "changes need the database" message while MySQL is unavailable, and a Config Source banner while the source is `SNAPSHOT` or `SEED_FILE`; each form has designed empty/loading/error/offline states
    - _Requirements: 10.11, 10.12, 10.13_

  - [ ]* 17.8 Write component tests for the Settings Area
    - Version conflict shows the offered reload, validation errors focus the named field, confirm dialogs show reference counts, discard-changes prompt on navigation, read-only banner while MySQL is down
    - _Requirements: 10.6, 10.7, 10.8, 10.11, 10.14_

- [ ] 18. Checkpoint - Settings Area complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 19. Ticket Service and Dashboard: Map Bounds validation
  - [ ] 19.1 Apply the Map Bounds rule to ticket validation
    - Update `src/server/tickets/ticket-validation.ts`: after the existing -90/90, -180/180 range check, check `inBounds` against the active Map Bounds, skipping the check when `siteLat`/`siteLon` equal the previous revision's values exactly; update the ticket form's client-side validation in `ticket-form-model.ts` to use the same rule via the config passed in
    - _Requirements: 20.1, 20.2, 20.3, 20.6_

  - [ ]* 19.2 Write property test for combined coordinate bounds acceptance
    - **Property 15: Coordinate acceptance equals the combined bounds rule**
    - **Validates: Requirements 20.1, 20.7, 24.4**

  - [ ]* 19.3 Write property test for unchanged-coordinate updates skipping the bounds check
    - **Property 16: Unchanged coordinates on an update skip the bounds check**
    - **Validates: Requirements 20.2**

  - [ ]* 19.4 Write unit tests for the Map Bounds field messages
    - Message names the field, the allowed range, and the action; 6-decimal acceptance in the form
    - _Requirements: 20.1, 20.4, 20.5_

- [ ] 20. Checkpoint - Map Bounds validation complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 21. Satellite tileset build and serving
  - [ ] 21.1 Implement the PMTiles raster header reader
    - Create `src/server/map/pmtiles-header.ts`: pure `parsePmtilesHeader(buf)` (magic, version, tile_type, min/max zoom, bounds from the 127-byte v3 header), `readSatelliteInfo(path)` (reads header + metadata JSON, catches missing/short/bad files and returns `{available: false, reason}`)
    - _Requirements: 15.9, 18.8_

  - [ ]* 21.2 Write unit tests for the PMTiles header reader
    - Valid v3 raster header, non-PMTiles file, truncated file, non-raster tile type
    - _Requirements: 15.9_

  - [ ] 21.3 Implement `scripts/build-satellite.ts`
    - `npm run map:satellite`: CLI args (`--source`, `--edition`, `--bbox`, `--maxzoom`, `--quality`, `--out`, `--licence-confirmed`), edition allowlist (2016 only without the flag), tile download with concurrency/retry, MBTiles write via `node:sqlite`, `pmtiles convert` invocation, zoom-10 luminance percentile sampling, metadata write (source/edition/licence/attribution/build date/bbox/zooms/bytes/luminance), printed size, non-zero exit above 150 MB
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 16.6, 16.7_

  - [ ] 21.4 Serve the satellite tileset
    - Update `src/server/static-tiles.ts`: `handleStaticRoutes` takes a route table for both tilesets; add `defaultSatellitePath(env)` reading `SATELLITE_TILES_PATH`; 404 text names `npm run map:satellite`
    - Create `src/app/api/map/types/route.ts`: `GET /api/map/types` using `readSatelliteInfo`, 5-second cache
    - _Requirements: 15.7, 15.8, 15.9, 15.10_

  - [ ]* 21.5 Write unit tests for tile serving and the map types endpoint
    - Range/206/416/404 behavior for the satellite path, `available: false` when the file is missing, `available: true` with metadata for a valid fixture file
    - _Requirements: 15.7, 15.9_

  - [ ] 21.6 Document the satellite build
    - Add a "Satellite imagery" section to `docs/basemap.md`: licence (2016 edition, CC BY 4.0, link, date checked, non-commercial-licence warning for later editions), attribution text, command lines, expected size, rebuild steps, luminance step; create `docs/config-in-database.md` with the Requirement 24 change list and Admin Credential/Setup Code/PIN reset/snapshot operating instructions
    - _Requirements: 15.5, 16.5, 24.8_

- [ ] 22. Checkpoint - Satellite tileset build complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 23. Map styles and legibility tokens
  - [ ] 23.1 Add the imagery design tokens
    - Add `marker-outline-imagery-light`, `marker-outline-imagery-dark`, `map-label-plate`, `map-label-on-imagery` to `src/design/tokens.ts` for both Dashboard themes, and `IMAGERY_LUMINANCE = {min: 0.01, max: 0.65}`
    - _Requirements: 19.1, 19.2, 19.3, 19.6_

  - [ ]* 23.2 Extend the token contrast test
    - Add assertions in `tests/design/contrast.test.ts` for the new imagery token pairs against `IMAGERY_LUMINANCE.min`/`.max` in both Dashboard themes
    - _Requirements: 19.2, 19.8_

  - [ ] 23.3 Generate the satellite and hybrid styles
    - Update `src/design/map-style.ts`: `styleFile(kind, theme)`, `buildMapStyle(kind, theme)` accepting `"street" | "satellite" | "hybrid"`; satellite style has one raster source/layer at tileSize 256, maxzoom 14, theme background; hybrid style adds road/boundary/place/water label layers from the vector source over imagery with halos/casings from the new tokens
    - Update `scripts/build-map-style.ts` to generate all four style files into `public/map/` (`style-dark.json`, `style-light.json`, `style-satellite.json`, `style-hybrid.json`)
    - _Requirements: 16.3, 17.2, 17.3, 17.4, 17.5, 17.6, 17.10_

  - [ ]* 23.4 Write unit tests for the generated styles
    - One example per (type, theme) combination asserting expected sources/layers; CI-style check that regenerating produces no diff
    - _Requirements: 17.2, 17.3, 17.4, 17.10_

  - [ ] 23.5 Update `label-layout.ts` for label plates
    - Include the plate padding in `labelSize` so the greedy layout avoids overlap with plates on imagery
    - _Requirements: 19.5_

- [ ] 24. Checkpoint - Map styles complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 25. Map Type Control and MapController integration
  - [ ] 25.1 Implement the pure map-type helpers
    - Create `src/ui/map/map-types.ts`: `MAP_TYPES`, `MAP_TYPE_STORAGE_KEY`, `parseStoredMapType(raw, availability)`, `styleFileFor(type, theme)`, `attributionFor(type, info)`
    - _Requirements: 18.6, 18.7, 18.8_

  - [ ]* 25.2 Write property test for stored map type resolution
    - **Property 18: Stored map type resolves to a valid, available type**
    - **Validates: Requirements 18.6, 18.7, 18.8**

  - [ ] 25.3 Implement the map type store
    - Create `src/ui/map/map-type-store.ts`: `useSyncExternalStore` store over `localStorage`, the `storage` event and an in-tab emitter; loads `GET /api/map/types` once per page and exposes availability
    - _Requirements: 18.13_

  - [ ] 25.4 Extend `MapController` for map types
    - Add `setMapType(type, theme)` (replaces `setStyle`), `container.dataset.mapType`, re-run `layoutLabels` on style load, preserve markers across a type change, revert to the previous type and surface an error on style load failure
    - _Requirements: 17.7, 17.8, 18.9, 18.10, 18.11_

  - [ ] 25.5 Implement `MapTypeControl`
    - Create `src/ui/map/MapTypeControl.tsx`: `ToggleGroup` with `size="compact"`, visible labels `Street`/`Satellite`/`Hybrid`, `role="radiogroup"` with `role="radio"` items (verify via the Radix primitive), unavailable items `aria-disabled` with a description naming `npm run map:satellite`, arrow/Home/End keyboard navigation, polite live region announcing `Map type: <name>`, targets at least 32px with a 2px/3:1 focus indicator
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.12_

  - [ ]* 25.6 Write component tests for `MapTypeControl`
    - Keyboard navigation (arrows, Home, End), unavailable item stays focusable and announces its reason, live region announcement text, persistence round trip through `localStorage`
    - _Requirements: 18.2, 18.3, 18.4, 18.5, 18.8_

  - [ ] 25.7 Wire the control into `MapView`/`MapPanel`
    - Add `MapTypeControl` to the existing control cluster in `MapView.tsx`, draw the Imagery Attribution alongside the Vector Basemap attribution per Requirement 16.1-16.4, read/write the shared `map-type-store`
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 17.1, 17.9_

  - [ ]* 25.8 Write E2E test for map types
    - Playwright + axe-core in both Dashboard themes for the Console with each Map Type selected, visual regression baselines, request-blocking assertion for non-origin hosts
    - _Requirements: 19.9, 23.3, 23.4, 23.8_

- [ ] 26. Checkpoint - Map Type Control complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 27. Pin Picker pure model and marker
  - [ ] 27.1 Implement the pin model
    - Create `src/ui/map/pin-model.ts`: `formatCoord`, `parseCoord`, `roundCoord` (6 decimals), `clampToBounds`, `pixelStep(key, shift)` (8/64px), `movePin(lngLat, zoom, dx, dy)` (Web Mercator project/unproject), `coordLabel(lat, lon)`, `siteSelection(sites, code)`, `attemptPlacePin(point, bounds)` (returns placed or rejected)
    - _Requirements: 21.5, 21.9, 21.17_

  - [ ]* 27.2 Write property test for the pin coordinate round trip
    - **Property 21: Pin coordinate round trip**
    - **Validates: Requirements 21.17**

  - [ ]* 27.3 Write property test for bounded pin movement
    - **Property 19: Pin movement is clamped to the Map Bounds**
    - **Validates: Requirements 21.5**

  - [ ]* 27.4 Write property test for out-of-bounds placement rejection
    - **Property 20: A click or tap outside the Map Bounds leaves the pin unchanged**
    - **Validates: Requirements 21.9**

  - [ ] 27.5 Implement `SitePin`
    - Create `src/ui/map/SitePin.tsx`: crosshair-and-pin icon plus visible "Site" text, two-ring imagery outline, `role="button"`, `tabIndex=0`, accessible name with current coordinates, arrow key and `Escape` handling
    - _Requirements: 21.4, 21.5, 21.6, 21.7, 21.8, 19.7_

  - [ ]* 27.6 Write component tests for `SitePin`
    - Accessible name updates with position, arrow keys move by the pure model's step, Escape moves focus to the latitude field (via a test harness), announcement debounced to 500ms
    - _Requirements: 21.5, 21.6, 21.8_

- [ ] 28. Checkpoint - Pin model complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 29. Pin Picker component and TicketForm integration
  - [ ] 29.1 Extend `MapController` for picker mode
    - Add `mode: "picker"` (no trucks, camera starts on Map Bounds or ticket coordinates), `setPin(lngLat | null)`, `onMapClick`, `onPinDrag` (draggable `Marker`, `drag` throttled to one call per animation frame, `dragend` final value), `focusPin()`, `panTo(lngLat)` using `cameraOptions(reducedMotion)`
    - _Requirements: 21.2, 21.3, 21.10, 21.11, 21.15_

  - [ ] 29.2 Implement `PinPicker`
    - Create `src/ui/map/PinPicker.tsx`: owns a picker-mode `MapController`, renders `MapTypeControl`, `SitePin`, the live region, and a `Clear pin` button; props `lat`, `lon`, `bounds`, `sites`, `onChange(lat, lon)`, `onClear`; shows site/quarry/plant markers for reference with no truck markers; shows an error strip (map interaction only) when the basemap fails to load, leaving the rest of the form enabled
    - _Requirements: 21.1, 21.12, 21.15, 21.16, 22.5, 22.7, 22.8_

  - [ ]* 29.3 Write component tests for `PinPicker`
    - Field edit (debounced 300ms) moves the pin and pans into view, selecting a configured site fills fields/name and resets on further edits, `Clear pin` empties fields and removes the pin, basemap failure leaves fields and Site select enabled
    - _Requirements: 21.10, 21.11, 21.13, 21.14, 21.16, 22.5, 22.9_

  - [ ] 29.4 Integrate the Pin Picker into `TicketForm`
    - Update `ticket-form-model.ts` (`siteChoice`, `applySite`, `TicketValidationConfig` gains `map: {bounds}`) and `TicketForm.tsx` (two-column layout: fields left, Site select + `PinPicker` + readout right; `Dialog` `size="map"`; edit form centers the map on the ticket's coordinates at zoom 14; focus order fields → Site select → Map Type Control → Pin Picker → actions; release the map/WebGL context on dialog close)
    - _Requirements: 21.13, 22.1, 22.2, 22.3, 22.4, 22.6, 22.7, 22.9_

  - [ ] 29.5 Implement the ticket form layout budget
    - Add `ticketFormBudget(viewport)` to `src/design/layout-budget.ts` computed from tokens; assert the 1366x768 fit in a layout test
    - _Requirements: 22.2, 22.3_

  - [ ]* 29.6 Write layout and E2E tests for the ticket Pin Picker
    - Dialog fits with no page/dialog scroll at 1366x768 and 1920x1080; Playwright + axe-core for `TicketForm` with the Pin Picker in both Dashboard themes; visual regression baselines; request-blocking assertion for non-origin hosts
    - _Requirements: 22.2, 22.4, 23.3, 23.4, 23.8_

- [ ] 30. Checkpoint - Pin Picker complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 31. UI review records and final wiring
  - [ ] 31.1 Register the new screens and write UI review records
    - Add `SettingsUnlock`, `Settings`, `SettingsConfirm` to `src/design/screens.ts`; create `docs/ui-review/SettingsUnlock.md`, `docs/ui-review/Settings.md`, `docs/ui-review/SettingsConfirm.md` from `docs/ui-review-checklist.md` with every applicable item ticked; update `docs/ui-review/Console.md` and `docs/ui-review/TicketForm.md` for the Map Type Control and the Pin Picker
    - _Requirements: 23.1, 23.2_

  - [ ] 31.2 Run the project-wide gates
    - Run `npm run tokens`, `npm run lint`, `npm run check:ui-review`, `npm test`, and the Playwright suites; fix any violation surfaced by the new screens or components
    - _Requirements: 23.5, 23.6, 23.7_

  - [ ]* 31.3 Write the end-to-end Settings Area E2E spec
    - Playwright + axe-core for setup, unlock, editing each kind of form, confirm dialogs, audit view, in both Dashboard themes; visual regression baselines; request-blocking assertion for non-origin hosts
    - _Requirements: 23.3, 23.4, 23.8_

- [ ] 32. Final checkpoint - All features complete
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP; they are all test-writing tasks and are not required to make the feature work, only to verify it.
- Every property test cites its design.md property number and the requirements it validates, per the project's property-based testing convention.
- The client configuration migration (task 11) happens before the Admin API and Settings Area (tasks 13-18) so the Dashboard already reads configuration at runtime when Settings starts writing to it, avoiding a window where two configuration paths must be kept consistent by hand.
- The satellite tileset build (task 21) can run in parallel with the admin/config work once task 1 is done, since it has no dependency on the configuration store; the dependency graph reflects this.
- `npm run map:satellite` requires internet access and the `pmtiles` CLI tool on the machine that runs it, same as the existing `npm run map:style` extract step; it is not run in CI.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.3"] },
    { "id": 1, "tasks": ["1.2", "1.4"] },
    { "id": 2, "tasks": ["1.5", "1.6"] },
    { "id": 3, "tasks": ["1.7", "3.1"] },
    { "id": 4, "tasks": ["2"] },
    { "id": 5, "tasks": ["3.2", "3.5"] },
    { "id": 6, "tasks": ["3.3", "3.4", "3.6"] },
    { "id": 7, "tasks": ["3.7"] },
    { "id": 8, "tasks": ["4"] },
    { "id": 9, "tasks": ["5.1", "5.5", "21.1"] },
    { "id": 10, "tasks": ["5.2", "5.3", "5.4", "21.2", "21.3"] },
    { "id": 11, "tasks": ["5.6", "5.7", "5.8", "21.4"] },
    { "id": 12, "tasks": ["5.9", "21.5", "21.6"] },
    { "id": 13, "tasks": ["5.10", "5.11"] },
    { "id": 14, "tasks": ["5.12"] },
    { "id": 15, "tasks": ["6"] },
    { "id": 16, "tasks": ["22"] },
    { "id": 17, "tasks": ["7.1"] },
    { "id": 18, "tasks": ["7.2"] },
    { "id": 19, "tasks": ["7.3", "7.4"] },
    { "id": 20, "tasks": ["7.5"] },
    { "id": 21, "tasks": ["7.6"] },
    { "id": 22, "tasks": ["8"] },
    { "id": 23, "tasks": ["9.1"] },
    { "id": 24, "tasks": ["9.2", "9.3", "9.4"] },
    { "id": 25, "tasks": ["9.5", "9.6"] },
    { "id": 26, "tasks": ["10"] },
    { "id": 27, "tasks": ["11.1"] },
    { "id": 28, "tasks": ["11.2", "11.3", "11.4", "11.5", "11.6"] },
    { "id": 29, "tasks": ["11.7"] },
    { "id": 30, "tasks": ["12"] },
    { "id": 31, "tasks": ["13.1", "13.4", "13.6", "13.8"] },
    { "id": 32, "tasks": ["13.2", "13.3", "13.5", "13.7", "13.9"] },
    { "id": 33, "tasks": ["13.10", "13.11"] },
    { "id": 34, "tasks": ["14"] },
    { "id": 35, "tasks": ["15.1"] },
    { "id": 36, "tasks": ["15.2", "15.3", "15.4"] },
    { "id": 37, "tasks": ["15.5"] },
    { "id": 38, "tasks": ["16"] },
    { "id": 39, "tasks": ["17.1"] },
    { "id": 40, "tasks": ["17.2"] },
    { "id": 41, "tasks": ["17.3"] },
    { "id": 42, "tasks": ["17.4"] },
    { "id": 43, "tasks": ["17.5"] },
    { "id": 44, "tasks": ["17.6", "17.7"] },
    { "id": 45, "tasks": ["17.8"] },
    { "id": 46, "tasks": ["18"] },
    { "id": 47, "tasks": ["19.1"] },
    { "id": 48, "tasks": ["19.2", "19.3", "19.4"] },
    { "id": 49, "tasks": ["20"] },
    { "id": 50, "tasks": ["23.1"] },
    { "id": 51, "tasks": ["23.2", "23.3", "23.5"] },
    { "id": 52, "tasks": ["23.4"] },
    { "id": 53, "tasks": ["24"] },
    { "id": 54, "tasks": ["25.1"] },
    { "id": 55, "tasks": ["25.2", "25.3", "25.4"] },
    { "id": 56, "tasks": ["25.5"] },
    { "id": 57, "tasks": ["25.6", "25.7"] },
    { "id": 58, "tasks": ["25.8"] },
    { "id": 59, "tasks": ["26"] },
    { "id": 60, "tasks": ["27.1"] },
    { "id": 61, "tasks": ["27.2", "27.3", "27.4", "27.5"] },
    { "id": 62, "tasks": ["27.6"] },
    { "id": 63, "tasks": ["28"] },
    { "id": 64, "tasks": ["29.1"] },
    { "id": 65, "tasks": ["29.2"] },
    { "id": 66, "tasks": ["29.3", "29.4", "29.5"] },
    { "id": 67, "tasks": ["29.6"] },
    { "id": 68, "tasks": ["30"] },
    { "id": 69, "tasks": ["31.1"] },
    { "id": 70, "tasks": ["31.2", "31.3"] },
    { "id": 71, "tasks": ["32"] }
  ]
}
```
