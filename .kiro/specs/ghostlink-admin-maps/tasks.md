# Implementation Plan: GhostLink Admin, Maps and Pin Picker

## Overview

This plan builds the three features in dependency order: the pure configuration modules first, then the database-backed `ConfigService` and `ConfigProvider` rework, then admin accounts, sessions and the Host Commands with the Admin API, then the Settings Area, then satellite tileset serving and the map type control, then the Pin Picker, then the offline Imagery Pipeline that builds the tileset, each ending with a checkpoint. Pure modules (call-sign pattern, config row mapping, change pipeline, password/lockout/session logic, map-type and pin-model helpers) are built and property-tested before the code that wires them to MySQL, HTTP or the DOM, so nothing is left unintegrated. Client config-consumer migration (removing the build-time `config/system-config` imports) happens right after the new `GET /api/config` shape exists, so the app runs on the new path for the rest of the plan instead of carrying two paths in parallel.

Property-based tests use fast-check with Vitest (`npm test` runs `vitest --run`), at least 100 runs, tagged `Feature: ghostlink-admin-maps, Property N: <title>`, placed next to the pure module they exercise. MySQL integration tests run only when `MYSQL_TEST_URL` is set and must never point at a real database. All new tables are added by one new Drizzle migration (task 3.4); no applied migration is edited. This is TypeScript throughout, matching the rest of the repository (`tsconfig.json` strict, ES2022, ESM), so no implementation language choice is needed.

## Tasks

- [x] 1. Shared pure modules: call sign pattern, Map Bounds, public config shape
  - [x] 1.1 Extract the shared call sign pattern
    - Create `src/protocol/call-sign.ts` exporting `CALL_SIGN_RE` (built from `CALL_SIGN_LEN`), `isValidCallSign(s)` and `normaliseCallSignInput(s)` (uppercases)
    - Update `src/protocol/frame.ts` to import `CALL_SIGN_RE` from this module instead of its local copy, with no behavior change to `encodeFrame`/`parseFrame`
    - _Requirements: 5.1, 5.2_

  - [x]* 1.2 Write property test for call sign validation agreement
    - **Property 5: Call sign validation agrees with the frame encoder**
    - **Validates: Requirements 5.1, 5.2**

  - [x] 1.3 Implement Map Bounds helpers
    - Create `config/map-bounds.ts`: `MapBounds` type, `DEFAULT_MAP_BOUNDS` (west -61.95, south 10.03, east -60.89, north 10.85), `inBounds(lat, lon, bounds)`, `boundsMessage(field, bounds)`
    - _Requirements: 7.9, 20.1, 20.3_

  - [x] 1.4 Extend `config/config-schema.ts` types and `validateConfig`
    - Add `MapBounds`, `SavedSite`, `savedSites`, `map: { bounds }` to `SystemConfig`; add `retired?: boolean` to `callSigns` entries and `ReturnReason`
    - Add validation: call sign pattern (via `isValidCallSign`), site name length and uniqueness without case, site coordinate ranges, Map Bounds ordering (west < east, south < north), Saved Pour Site code pattern (`^[A-Z0-9_]{1,32}$`), Return Reason label length (1-32), additional credential key names (`pin`, `adminPin`, `setupCode`, `salt`, `password`, `passwordHash`, `sessionToken`), and rejection of tonnage/volume values that are not multiples of 0.1 or rates not multiples of 0.01
    - Update `config/system-config.ts` (Seed File) to add `savedSites: {}` and `map: { bounds: DEFAULT_MAP_BOUNDS }` so it keeps satisfying `SystemConfig`
    - _Requirements: 1.1, 4.9, 4.10, 5.1, 6.1, 6.4, 6.5, 7.9_

  - [x]* 1.5 Write unit tests for the extended `validateConfig`
    - Cover each new rule's accept and reject boundary (call sign pattern, site name case-insensitive clash, Map Bounds ordering, Saved Pour Site code pattern, return reason label length, new credential keys, non-multiple-of-0.1 tonnage)
    - _Requirements: 4.9, 4.10_

  - [x] 1.6 Define the public config shape
    - Create `config/public-config.ts`: `PublicConfig` type (adds `version`, `source`, `savedSites`, `loadingSites`, `lowStockTons`, `hydration`, `map`, `operationalDayOffsetMinutes`, retired flags, to the existing public blocks), `isPublicConfig(v)`, `toPublicConfig(cfg, meta)`
    - Update `src/server/http/query-handlers.ts` `toPublicConfig`/`handleConfig` to delegate to this module, and update `src/driver/ui/public-config.ts` to import `PublicConfig`/`isPublicConfig` from it instead of its local copy
    - _Requirements: 13.1, 13.15_

  - [x]* 1.7 Write unit tests for `toPublicConfig` and `isPublicConfig`
    - Assert every documented block is present, retired entries keep their flag, and a body missing the new blocks is still accepted (old cache compatibility)
    - _Requirements: 13.1_

- [x] 2. Checkpoint - Shared modules complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. Config storage: tables, row mapping, repo interface
  - [x] 3.1 Add the configuration tables to the schema
    - Add `cfg_meta`, `cfg_vehicle_classes`, `cfg_call_signs`, `cfg_sites`, `cfg_loading_sites`, `cfg_low_stock`, `cfg_hydration`, `cfg_transport`, `cfg_beacon`, `cfg_tickets`, `cfg_pour`, `cfg_return_reasons`, `cfg_status_labels`, `cfg_theme`, `cfg_server`, `cfg_map`, `cfg_audit`, `admin_accounts`, `admin_sessions` to `src/server/db/schema.ts`, with InnoDB, `utf8mb4`, UTC `datetime(3)`, as specified in design.md Data Models
    - _Requirements: 1.1, 1.3, 1.4_

  - [x] 3.2 Implement pure row mapping
    - Create `src/server/config/config-rows.ts`: `toRows(config): ConfigRows`, `fromRows(rows): SystemConfig`, converting tons/m³ to tenths and TTD to cents with `Math.round` and back, stable key ordering
    - _Requirements: 1.2, 1.9_

  - [x]* 3.3 Write property test for the configuration storage round trip
    - **Property 1: Configuration storage round trip**
    - **Validates: Requirements 1.9**

  - [x] 3.4 Generate the migration
    - Run `npm run db:generate` to produce `drizzle/0003_config_tables.sql` and its meta snapshot from the task 3.1 schema changes; do not hand-edit the generated SQL
    - _Requirements: 1.3_

  - [x] 3.5 Define the `ConfigRepo` interface and the in-memory implementation
    - Create `src/server/config/config-repo.ts` (interface: `readMeta`, `readRows`, `transaction(fn)` with `lockMeta`, `readRows`, `writeRows(diff)`, `appendAudit(entries)`, `setVersion(n)`, `countReferences(kind, key)`) and `src/server/config/memory-config-repo.ts`
    - _Requirements: 1.5, 4.4, 4.6, 11.1, 11.3_

  - [x] 3.6 Implement the Drizzle `ConfigRepo`
    - Create `src/server/config/drizzle-config-repo.ts` over the task 3.1 tables, implementing the transaction-scoped interface including `SELECT ... FOR UPDATE` on `cfg_meta` inside `lockMeta`
    - _Requirements: 1.3, 4.4, 4.6, 4.7_

  - [x]* 3.7 Write MySQL integration test for the Drizzle config repo
    - Gated by `MYSQL_TEST_URL`, skipped otherwise; exercises seeding, a transactional write, and the `cfg_meta` lock against a throwaway database
    - _Requirements: 1.3, 1.5, 4.4_

- [x] 4. Checkpoint - Config storage complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Configuration change pipeline and seeding
  - [x] 5.1 Implement the pure change pipeline
    - Create `src/server/config/config-changes.ts`: `ChangeOp` union (create/update/delete/retire/restore per part), `applyChange(current, op): { candidate, audit[], changed }` producing old/new values per entity, no-op detection (criterion 4.8)
    - _Requirements: 4.1, 4.3, 4.8, 11.1_

  - [x]* 5.2 Write property test for no-op changes
    - **Property 4: A no-op change writes no audit entry and does not advance the version**
    - **Validates: Requirements 4.8**

  - [x]* 5.3 Write property test for audit reconstruction
    - **Property 13: Audit entries reconstruct prior field values**
    - **Validates: Requirements 11.1, 11.8**

  - [x]* 5.4 Write property test for credential exclusion from audit entries
    - **Property 14: No credential value appears in an audit entry**
    - **Validates: Requirements 11.4, 8.12, 25.16**

  - [x] 5.5 Implement reference-rule checks
    - Create `src/server/config/reference-rules.ts`: `checkReferences(op, counts)` encoding the block/retire-only/allow rules for call signs, vehicle classes, sites, return reasons (Requirements 5.10-5.13, 6.2, 6.3, 7.2, 7.5)
    - _Requirements: 5.10, 5.11, 5.12, 5.13, 6.2, 6.3, 7.2, 7.5_

  - [x]* 5.6 Write property test for Protocol Site immutability
    - **Property 7: Protocol Site identity is immutable**
    - **Validates: Requirements 6.2, 6.3**

  - [x]* 5.7 Write property test for retire/restore round trip
    - **Property 6: Retiring then restoring a call sign or return reason is a round trip**
    - **Validates: Requirements 5.7, 5.9, 7.3**

  - [x]* 5.8 Write property test for Saved Pour Site uniqueness
    - **Property 8: Saved Pour Site codes and names are unique**
    - **Validates: Requirements 6.4, 6.5**

  - [x] 5.9 Implement `ConfigService`
    - Create `src/server/config/config-service.ts`: `loadOrSeed()` (seed when `cfg_meta` has no seeded marker, in one transaction, rolling back and retrying later on failure), `change(op, actor, baseVersion)` (lock, build candidate, `validateConfig`, reference checks, write rows + audit + version in one transaction, conflict on version mismatch), `listAudit(filter)`
    - _Requirements: 1.5, 1.6, 1.7, 1.8, 4.1, 4.2, 4.4, 4.5, 4.6, 4.7, 4.11 (event_log on failure)_

  - [x]* 5.10 Write property test for concurrent changes at the same base version
    - **Property 3: Concurrent changes at the same base version: exactly one succeeds**
    - **Validates: Requirements 4.6, 4.7**

  - [x] 5.11 Implement `src/server/config/config-seed.ts`
    - The only module importing `config/system-config`; exports `seedConfig()` (validates the Seed File before seeding, records `CONFIG_SEED_FAILED` to `event_log` on failure) and `bootstrapSettings()` (the `db` block)
    - _Requirements: 1.6, 2.1, 2.2_

  - [x]* 5.12 Write unit tests for `ConfigService` against the in-memory repo
    - Seeding idempotency, conflict response shape, reference-blocked delete, retire-then-list, no-op change, rollback on validation failure
    - _Requirements: 1.5, 1.7, 4.3, 4.5, 4.6, 4.7_

- [x] 6. Checkpoint - Change pipeline complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Config provider rework and snapshot
  - [x] 7.1 Implement the configuration snapshot module
    - Create `src/server/config/config-snapshot.ts`: `readSnapshot(path)` (validates with `validateConfig`), `writeSnapshot(path, {version, config})` (temp file then rename), path from `GHOSTLINK_CONFIG_SNAPSHOT` or `.cache/config-snapshot.json`
    - _Requirements: 3.4, 3.7_

  - [x] 7.2 Rework `src/server/config-provider.ts`
    - Replace the file-loader/watcher with: `start()` activates the snapshot, falling back to the Seed File (via `config-seed.ts`) if the snapshot is missing or invalid; add `activate(config, version, source)`, `version()`, `source()`, `subscribe(listener)`, `lastFailure()`; keep `get()`, `reload()`, `stop()`; on activation failure keep the previous config and record `CONFIG_RELOAD_FAILED` to `event_log`; on every successful activation write the snapshot and record the Config Source
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.11_

  - [x]* 7.3 Write property test for invalid candidates never replacing a valid configuration
    - **Property 2: Invalid candidate never replaces a valid active configuration**
    - **Validates: Requirements 3.3**

  - [x] 7.4 Wire `ConfigService` and the reworked provider into the service container
    - Update `src/server/container.ts`: `registerConfig(repo)` builds `ConfigService`, subscribes the provider to its commits; the `onFirstConnect` hook order becomes migrations, `configService.loadOrSeed()` then `provider.activate(...)`, then schedulers; `Services` gains `configService?`
    - Update `server.ts` to call `registerConfig` once the pool is built
    - _Requirements: 1.5, 3.1, 3.9_

  - [x] 7.5 Add the Configuration Version to sync messages and the health endpoint
    - Update `src/server/sync/messages.ts`: `BroadcastMessage` gains `{type:"config", version}`, `SnapshotMessage` gains `configVersion`; update `SyncHub` to broadcast on provider `subscribe` callbacks; update `src/app/api/health/route.ts` to add `config: {source, version}`
    - _Requirements: 3.10, 13.3, 13.4_

  - [x]* 7.6 Write unit tests for the reworked config provider and sync/health additions
    - Snapshot fallback chain (database → snapshot → seed file), activation failure keeps previous config, health endpoint reports source/version, sync broadcasts a config message on activation
    - _Requirements: 3.1, 3.4, 3.6, 3.10, 13.3, 13.4_

- [x] 8. Checkpoint - Config provider and sync complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Test isolation: fixture configuration
  - [x] 9.1 Create the Fixture Configuration
    - Create `tests/fixtures/test-config.ts`: a deeply frozen, typed `SystemConfig` literal with at least one entry per Configuration Part, call sign names different from the Seed File, and does not import `config/system-config`; add `arbConfig`, a fast-check arbitrary for valid configurations, next to it
    - _Requirements: 14.1, 14.2, 14.6_

  - [x]* 9.2 Write a test asserting the Fixture Configuration passes `validateConfig`
    - _Requirements: 14.3_

  - [x] 9.3 Migrate existing tests off the Seed File
    - Update every test under `tests/` that imports `config/system-config` (for example `tests/server/crew-agent.test.ts`, `demurrage.test.ts`, `demurrage.property.test.ts`, `completion-once.property.test.ts`, `beacon-ack-state.property.test.ts`, `tests/ui/icons-terms.test.ts`, `tests/ui/map.test.ts`) to import `tests/fixtures/test-config.ts` instead, except the one seed test created in task 9.4
    - _Requirements: 14.7_

  - [x] 9.4 Create the dedicated seed file test
    - Create `tests/config/seed.test.ts`: asserts the Seed File passes `validateConfig` and that `seedConfig()` against an empty in-memory repo writes every Configuration Part; this is the only test allowed to import `config/system-config`
    - _Requirements: 14.5_

  - [x] 9.5 Add the static no-live-config scan
    - Create `tests/design/no-live-config.test.ts`: fails if any file under `tests/` or any `src/**/*.test.ts` file imports `config/system-config`, except `tests/config/seed.test.ts`
    - _Requirements: 14.4_

  - [x] 9.6 Add the ESLint rule banning the static config import outside the seed module
    - Create `eslint-rules/rules/no-static-config.mjs`: reports an import of a specifier ending in `config/system-config` from any file under `src/` other than `src/server/config/config-seed.ts`; register it in `eslint-rules/index.mjs` and `eslint.config.mjs`
    - _Requirements: 13.16_

- [x] 10. Checkpoint - Test isolation complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Client configuration consumers move to runtime config
  - [x] 11.1 Implement the Dashboard config store
    - Create `src/dashboard/config/config-store.ts`: framework-free store (`getSnapshot`, `subscribe`, `load`, `applyVersion`) that fetches `/api/config`, validates with `isPublicConfig`, swaps once, retries every 5s on failure while keeping the held value, states `loading`/`ready`/`error`
    - Create `src/dashboard/config/ConfigProvider.tsx` and `useConfig()` (React context over the store with `useSyncExternalStore`)
    - _Requirements: 13.5, 13.6, 13.7, 13.13, 13.14_

  - [x]* 11.2 Write property test for the config store version monotonicity
    - **Property 17: Config client version never regresses**
    - **Validates: Requirements 13.5, 13.6**

  - [x] 11.3 Update `fleet-state.ts`, `MapPanel.tsx`, `inventory-model.ts`, `tonnage-model.ts`, `volume-model.ts` to take configuration at runtime
    - `fleet-state.ts`: take `dayOffsetMinutes` from the snapshot message only, remove the Seed File fallback import
    - `MapPanel.tsx`: use `useConfig()` and pass the config into `buildMapViews`
    - `inventory-model.ts`, `tonnage-model.ts`, `volume-model.ts`: change the module-level `const config = systemConfig` into a function parameter (`config` first), update call sites to pass `useConfig()` or the panel's received config
    - _Requirements: 13.15_

  - [x] 11.4 Update `src/copy/terms.ts`, `src/app/layout.tsx`, and theme consumers
    - `terms.ts`: make the `ui` parameter of `statusLabels`, `statusLabel`, `statusLabelDisplay` required (remove the Seed File default)
    - `layout.tsx`: set `export const dynamic = "force-dynamic"`, build the theme script per request from `getServices().config.get().ui`, falling back to `config-seed.ts`'s bootstrap values only if services are unavailable (for example during `next build`)
    - `theme-store.ts` and the Driver `ThemeController`: subscribe to configuration changes and re-evaluate the theme
    - _Requirements: 13.8, 13.9, 13.15_

  - [x] 11.5 Update the style guide sample data
    - Create `src/ui/styleguide/sample-config.ts` with local sample data; update `src/ui/styleguide/ComponentSections.tsx` to use it instead of `config/system-config`
    - _Requirements: 13.16_

  - [x] 11.6 Update the Driver App public config client
    - Update `src/driver/ui/public-config.ts` to import `PublicConfig`/`isPublicConfig` from `config/public-config.ts` (if not already done in task 1.6) and add `refreshPublicConfig(deps)` comparing versions; wire the driver controller to call it on start, on reconnect, and on a `config` event from `/api/tickets/stream`
    - _Requirements: 13.10, 13.11, 13.12_

  - [x]* 11.7 Write unit tests for the client config migration
    - Dashboard panels render their loading/error states with no configuration, re-render with new values after a swap, Driver App keeps its screen and Active Ticket across a config refresh, offline Driver App keeps using its cache
    - _Requirements: 13.11, 13.12, 13.13, 13.14_

- [x] 12. Checkpoint - Client configuration migration complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Admin accounts, passwords and sessions: server logic
  - [x] 13.1 Implement username rules and the common password list
    - Create `src/server/admin/username.ts`: `normaliseUsername` (lowercase), `validateUsername` (pattern `^[a-z0-9][a-z0-9._-]{2,31}$`, reserved `system` and `host-cli`)
    - Create `src/server/admin/common-passwords.ts`: a `Set` of at least 200 lowercase entries of 10 or more characters, and `isCommonPassword(p)` (case-insensitive)
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.8_

  - [x]* 13.2 Write property test for the username rule
    - **Property 22: Username validation predicate**
    - **Validates: Requirements 8.2, 8.3, 8.4, 8.21**

  - [x] 13.3 Implement the password module
    - Create `src/server/admin/password.ts`: `normalisePassword` (NFKC), `validatePasswordPolicy(password, username)` (10 to 128 characters, not common, not equal to the username without case), `hashPassword` and `verifyPassword` with `crypto.scrypt` (N=131072, r=8, p=1, 16-byte salt, `maxmem` 256 MiB, stored as `scrypt$N$r$p$salt$hash`), `needsRehash`, `generateTemporaryPassword` (16 characters, `crypto.randomInt`), and a semaphore of 2 concurrent hashes
    - Add a test-only cost override (N=16) as a parameter, not a global
    - _Requirements: 8.6, 8.7, 8.9, 8.10, 8.11, 25.3_

  - [x]* 13.4 Write property test for the password policy predicate
    - **Property 9: Password policy predicate**
    - **Validates: Requirements 8.6, 8.8, 8.20**

  - [x]* 13.5 Write property test for the password hash round trip
    - **Property 10: Password hash round trip**
    - **Validates: Requirements 8.9, 8.10, 8.11**

  - [x] 13.6 Implement the per-account lockout state machine
    - Create `src/server/admin/lockout.ts`: pure `attempt(state, ok, now)` over `{failedCount, lockedUntil}`, five consecutive failures lock for 15 minutes, success resets the count
    - _Requirements: 9.16, 9.17, 9.18, 9.19, 9.20_

  - [x]* 13.7 Write property test for the lockout state machine
    - **Property 11: Lockout is per account, starts on the fifth consecutive failure and clears on success**
    - **Validates: Requirements 9.16, 9.17, 9.19, 9.20**

  - [x] 13.8 Implement the pure session module
    - Create `src/server/admin/session.ts`: `newToken` (32 random bytes, base64url), `hashToken` (SHA-256 hex), `csrfFor(token)` (HMAC-SHA-256), `evaluateSession(row, accountEnabled, now)` returning `valid`, `idle`, `absolute` or `disabled`, with the 15-minute and 8-hour limits and an injected clock
    - _Requirements: 9.5, 9.6, 9.7, 9.14, 9.23_

  - [x]* 13.9 Write property test for session validity
    - **Property 12: Session validity is a pure function of time and account state**
    - **Validates: Requirements 9.6, 9.7, 9.23**

  - [x] 13.10 Implement the account rules
    - Create `src/server/admin/account-rules.ts`: pure `planAccountChange(accounts, op)` for create, enable, disable and delete, returning the new list or a refusal (`LAST_ENABLED_ADMIN`, `DUPLICATE`, `NOT_FOUND`, `RESERVED`)
    - _Requirements: 8.5, 25.2, 25.8_

  - [x]* 13.11 Write property test for the last administrator rule
    - **Property 23: At least one enabled administrator always remains**
    - **Validates: Requirements 25.8, 25.9, 25.18**

  - [x] 13.12 Define `AccountRepo` and the in-memory implementation
    - Create `src/server/admin/account-repo.ts` (transaction-scoped interface: `lockEnabledAccounts`, `findByUsername`, `list`, `insert`, `update`, `delete`, `insertSession`, `findSessionByHash`, `touchSession`, `deleteSession`, `deleteSessionsOf(accountId, exceptSessionId?)`, `deleteExpired(now)`, `appendAudit`) and `memory-account-repo.ts`
    - _Requirements: 8.1, 9.5, 9.18_

  - [x] 13.13 Implement the Drizzle `AccountRepo`
    - Create `src/server/admin/drizzle-account-repo.ts` over the `admin_accounts` and `admin_sessions` tables of task 3.1, with `SELECT ... FOR UPDATE` in `lockEnabledAccounts` and a delete that relies on the cascade for sessions
    - _Requirements: 8.1, 9.5, 9.18, 25.9_

  - [x]* 13.14 Write MySQL integration test for the Drizzle account repo
    - Gated by `MYSQL_TEST_URL`, skipped otherwise: unique username without case, lockout state survives a new connection, session rows hold only a digest, the cascade on delete, `deleteExpired`, and two concurrent disables of the last two administrators
    - _Requirements: 8.1, 9.5, 9.12, 9.18, 25.9_

  - [x] 13.15 Implement `AdminService` sign-in, sessions and own password change
    - Create `src/server/admin/admin-service.ts`: `status`, `signIn` (dummy-hash path for unknown or disabled accounts, lockout, rehash on success, audit entries with the real account or `unknown`), `signOut`, `authenticate(cookie, now)` (touches `last_seen_at`, returns account, session and CSRF Token), `changeOwnPassword` (current password, policy, differs from current, clears must-change, deletes other sessions of the account)
    - _Requirements: 8.11, 8.19, 9.1, 9.2, 9.8, 9.9, 9.10, 9.13, 9.19, 9.21, 11.9, 25.11, 25.12_

  - [x] 13.16 Implement `AdminService` account management and Host Command methods
    - Extend `admin-service.ts`: `listAccounts`, `createAccount` (Temporary Password, must-change), `setEnabled`, `resetPassword`, `deleteAccount` (each inside one transaction with `lockEnabledAccounts`, `planAccountChange`, session deletion and an `ACCOUNT` audit entry, Configuration Version unchanged), `createFirstAccountFromHost` (refuses when an account exists) and `resetPasswordFromHost` (sets must-change, clears Lockout, deletes sessions, actor `host-cli` and the operating system user name)
    - _Requirements: 8.13, 8.15, 8.16, 9.11, 11.10, 11.11, 25.3, 25.5, 25.6, 25.7, 25.8, 25.9, 25.13, 25.14, 25.16, 25.17_

  - [x]* 13.17 Write property test for session revocation
    - **Property 24: Account changes revoke sessions**
    - **Validates: Requirements 9.10, 9.11, 25.5, 25.6, 25.19**

  - [x] 13.18 Implement session cleanup
    - Create `src/server/admin/session-cleanup.ts`: `startSessionCleanup(repo, clock)` runs `deleteExpired` at start and every 10 minutes with an `unref`'d timer, and writes no audit entry
    - _Requirements: 9.12_

  - [x]* 13.19 Write unit tests for `AdminService`
    - Unknown, disabled and wrong-password sign-ins return the same 401 and message, lockout then 429 without a password check, a new service instance on the same repo keeps a valid session (restart), idle and absolute expiry, cleanup, the forced-change gate data, first-account creation refused when an account exists, audit entries hold the real account and no secret
    - _Requirements: 8.15, 9.2, 9.8, 9.12, 9.16, 9.17, 9.21, 11.9, 25.11_

- [x] 14. Checkpoint - Admin account logic complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 15. Host Commands and Admin API routes
  - [x] 15.1 Implement the Host Command prompt helper and `admin:create`
    - Create `scripts/lib/host-prompt.ts` (hidden prompt in raw-mode stdin, `--password-stdin`, refusal of a `--password` argument with the reason) and `scripts/admin-create.ts` (reads the `MYSQL_*` variables, builds its own pool and `drizzle-account-repo`, calls `createFirstAccountFromHost`, exits non-zero when an account exists); add `admin:create` to `package.json`
    - _Requirements: 8.13, 8.14, 8.15, 8.16_

  - [x] 15.2 Implement `admin:reset-password`
    - Create `scripts/admin-reset-password.ts` (`--username <name>`, same prompt helper, calls `resetPasswordFromHost`, exits non-zero for an unknown username); add `admin:reset-password` to `package.json`
    - _Requirements: 25.13, 25.14_

  - [x]* 15.3 Write unit tests for the Host Commands
    - With injected prompt and in-memory repo: `--password` is refused, `--password-stdin` and prompt paths create or reset, `admin:create` fails when an account exists, reset of an unknown username fails and changes nothing, the audit actor is `host-cli` with the operating system user name
    - _Requirements: 8.13, 8.14, 8.15, 8.16, 25.13, 25.14_

  - [x] 15.4 Implement admin HTTP guards and wire the admin service
    - Create `src/server/http/admin-handlers.ts`: body cap of 64 KB, `requireSession` (401), `requireCsrf` (header `X-GhostLink-CSRF` and `Origin`, 403), `requirePasswordChanged` (403 `PASSWORD_CHANGE_REQUIRED`, allowing status, sign-out and password change), status mapping 400/401/403/409/422/429/503, `Cache-Control: no-store`
    - Update `src/server/container.ts` with `registerAdmin(...)` (builds `AdminService`, starts session cleanup after migrations), and `server.ts` to delete incoming `x-ghostlink-remote-addr` and `x-ghostlink-https` headers and set both from the socket
    - _Requirements: 9.4, 9.13, 9.15, 12.6, 12.7, 12.8, 25.11_

  - [x] 15.5 Implement the auth routes
    - Create `src/app/api/admin/status/route.ts`, `session/route.ts` (POST sign-in and DELETE sign-out, cookie flags `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` on HTTPS) and `password/route.ts`
    - _Requirements: 9.1, 9.3, 9.4, 9.9, 12.1, 12.2, 25.12_

  - [x] 15.6 Implement the account routes
    - Create `src/app/api/admin/accounts/route.ts` (GET and POST), `accounts/[username]/route.ts` (PUT enable or disable, DELETE) and `accounts/[username]/reset-password/route.ts`; the Temporary Password appears only in the response of the create and reset requests
    - _Requirements: 12.2, 25.1, 25.3, 25.5, 25.6, 25.7, 25.8_

  - [x] 15.7 Implement the config admin routes
    - Create `src/app/api/admin/config/route.ts` (GET: every part with Bootstrap Settings, retired flags, reference counts) and `config/[part]/route.ts` and `[part]/[key]/route.ts` (POST, PUT, DELETE, retire, restore), delegating to `ConfigService.change` with the Actor from the Admin Session and the base Configuration Version from the body; no Actor field is read from the request
    - _Requirements: 11.9, 12.3, 12.4_

  - [x] 15.8 Implement the audit route
    - Create `src/app/api/admin/audit/route.ts` (GET, filters part, entity, Actor, date range, pages of at most 200), delegating to `ConfigService.listAudit`
    - _Requirements: 11.5, 12.5_

  - [x]* 15.9 Write integration tests for the admin HTTP routes
    - Status codes for each error path (missing session, bad CSRF token, bad origin, required password change, version conflict, validation error, lockout, MySQL unavailable), body size cap, `Cache-Control` header, cookie flags, a request body that carries an `operator` field is ignored, and the flow create first account on the host, sign in, change password, create account, change a setting, read the audit with the right actors
    - _Requirements: 9.3, 9.15, 11.9, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 25.11_

- [x] 16. Checkpoint - Admin API complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 17. Settings Area UI
  - [x] 17.1 Implement the settings descriptor registry and unit conversion
    - Create `src/dashboard/settings/parts.ts` (per-part descriptors: id, kind, fields with unit/input type/min/max/step/hint, identity field) and `src/dashboard/settings/units.ts` (`displayToStored`/`storedToDisplay` per unit)
    - _Requirements: 7.6, 7.7, 7.10_

  - [x] 17.2 Implement the admin API client and primitive additions
    - Create `src/dashboard/settings/admin-api.ts` (typed client that sends `X-GhostLink-CSRF` from the status response and `baseVersion`, and maps status codes to messages in `src/copy/terms.ts`)
    - Extend `src/ui/primitives/ToggleGroup.tsx` with `unavailable?: {description}` per option and `size?: "default" | "compact"`; extend `src/ui/primitives/Dialog.tsx` with a `size="map"` variant; add `settings` and the icons the Accounts section needs to `src/ui/icons/registry.ts`
    - _Requirements: 10.6, 10.7, 25.4_

  - [x] 17.3 Implement the sign-in form
    - Create `src/dashboard/settings/SignInForm.tsx`: Admin Username and password fields, the same generic error for every 401, Lockout end time in 24-hour America/Port_of_Spain time, and the no-account notice that names `npm run admin:create`; register screen `SettingsSignIn`
    - _Requirements: 8.17, 9.2, 9.22, 10.10_

  - [x] 17.4 Implement the password change form
    - Create `src/dashboard/settings/ChangePasswordForm.tsx`: current password, new password twice, policy hints and the 422 message on the field; used for the forced change (only this form and Sign out are shown) and for the voluntary change; register screen `SettingsPassword`
    - _Requirements: 25.11, 25.12_

  - [x] 17.5 Implement `SettingsRoot` and the `SettingsArea` shell
    - Create `src/dashboard/settings/SettingsRoot.tsx` (reads `/api/admin/status`, renders the sign-in form, the password change form or the area, returns to sign-in on 401) and `SettingsArea.tsx` (navigation of the 15 parts plus Accounts and Audit, header with version, source, last change, the signed-in Admin Username, Change password and Sign out); create `src/app/dashboard/settings/page.tsx`; register screen `Settings`; add the console header link and the `,` shortcut in `shortcuts.ts` and `ShortcutHelp`
    - _Requirements: 10.1, 10.2, 10.9, 10.12, 10.17_

  - [x] 17.6 Implement `EntityTable`, `EntityDialog`, `SingletonForm`, `ConfirmDialog`
    - Build the four generic components from the task 17.1 descriptors; `EntityTable`/`EntityDialog` serve Vehicle Classes, Call Signs, Sites, Return Reasons; `SingletonForm` serves the remaining parts; `ConfirmDialog` shows reference counts and (for call sign retirement) open tickets and timers; field errors use the `firstInvalid`/focus pattern of `TicketForm`; unsaved-change navigation prompts a discard confirmation; register screen `SettingsConfirm`
    - _Requirements: 5.3, 5.6, 5.10, 6.10, 7.1, 7.3, 7.8, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.14_

  - [x] 17.7 Implement the Accounts section
    - Create `src/dashboard/settings/AccountsView.tsx` (table with username, enabled, must-change, Lockout end, last sign-in, creator) with dialogs to create, enable or disable, reset the password and delete, and `TempPasswordDialog.tsx` that shows a Temporary Password once with a copy action and discards it on close; the own-account disable and delete dialogs name the sign-out consequence; the 409 for the last administrator is shown on the dialog
    - _Requirements: 25.1, 25.3, 25.4, 25.5, 25.6, 25.7, 25.8, 25.10_

  - [x] 17.8 Implement the audit view
    - Create `src/dashboard/settings/AuditView.tsx`: paged `DataTable`, filters part, entity, Actor and date range, old and new values shown with the descriptor units, times in 24-hour America/Port_of_Spain with the time zone stated in the header
    - _Requirements: 11.5, 11.6, 11.7_

  - [x] 17.9 Wire unavailable and offline states
    - `SettingsRoot` shows the message that Settings needs the database, and a retry action, while MySQL is unavailable; a Config Source banner shows while the source is `SNAPSHOT` or `SEED_FILE`; each form has designed empty, loading, error and offline states
    - _Requirements: 10.11, 10.12, 10.13_

  - [x]* 17.10 Write component tests for the Settings Area
    - Sign-in generic error, forced password change shows only its form, version conflict offers the reload, validation errors focus the named field, confirm dialogs show reference counts, the Temporary Password is shown once and discarded, discard-changes prompt, database-unavailable message
    - _Requirements: 8.17, 10.6, 10.7, 10.8, 10.11, 10.14, 25.4, 25.11_

- [x] 18. Checkpoint - Settings Area complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 19. Ticket Service and Dashboard: Map Bounds validation
  - [x] 19.1 Apply the Map Bounds rule to ticket validation
    - Update `src/server/tickets/ticket-validation.ts`: after the existing -90/90, -180/180 range check, check `inBounds` against the active Map Bounds, skipping the check when `siteLat`/`siteLon` equal the previous revision's values exactly; update the ticket form's client-side validation in `ticket-form-model.ts` to use the same rule via the config passed in
    - _Requirements: 20.1, 20.2, 20.3, 20.6_

  - [x]* 19.2 Write property test for combined coordinate bounds acceptance
    - **Property 15: Coordinate acceptance equals the combined bounds rule**
    - **Validates: Requirements 20.1, 20.7, 24.4**

  - [x]* 19.3 Write property test for unchanged-coordinate updates skipping the bounds check
    - **Property 16: Unchanged coordinates on an update skip the bounds check**
    - **Validates: Requirements 20.2**

  - [x]* 19.4 Write unit tests for the Map Bounds field messages
    - Message names the field, the allowed range, and the action; 6-decimal acceptance in the form
    - _Requirements: 20.1, 20.4, 20.5_

- [x] 20. Checkpoint - Map Bounds validation complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 21. Satellite tileset reading and serving
  - [x] 21.1 Implement the PMTiles raster header and metadata reader
    - Create `src/server/map/pmtiles-header.ts`: pure `parsePmtilesHeader(buf)` (magic, version, internal compression, tile_type, min and max zoom, bounds from the 127-byte v3 header, metadata offset and length), `readSatelliteInfo(path)` (reads the header, then the metadata block and gunzips it when the internal compression says gzip, returns `{available, bytes, minZoom, maxZoom, bounds, attribution, period, luminance}`, and `{available: false, reason}` for a missing, short or non-raster file)
    - _Requirements: 15.9, 18.8_

  - [x]* 21.2 Write unit tests for the PMTiles header and metadata reader
    - Valid v3 raster header with gzip and uncompressed metadata, non-PMTiles file, truncated file, non-raster tile type, metadata without an attribution
    - _Requirements: 15.9_

  - [x] 21.3 Implement the imagery metadata helpers
    - Add `imageryAttribution(years)` to `src/copy/terms.ts` (`Contains modified Copernicus Sentinel data 2025`, or `2024-2025` for two years); create `src/server/map/imagery-metadata.ts`: `sensingYears(sceneDates)`, `buildTilesetMetadata(report, build)` (keys of the design Metadata table), `checkTilesetSize(bytes)` (fails above 150 MB)
    - _Requirements: 15.3, 16.1, 16.3, 16.7, 26.16, 26.17_

  - [x] 21.4 Serve the satellite tileset
    - Update `src/server/static-tiles.ts`: `handleStaticRoutes` takes a route table for both tilesets (`/tiles/trinidad.pmtiles`, `/tiles/trinidad-imagery.pmtiles`); add `defaultImageryPath(env)` reading `IMAGERY_TILES_PATH`; the 404 text names `npm run map:imagery`
    - Create `src/app/api/map/types/route.ts`: `GET /api/map/types` using `readSatelliteInfo`, 5-second cache, returns the attribution text and the luminance percentiles from the metadata
    - _Requirements: 15.7, 15.8, 15.9, 15.10, 16.3_

  - [x]* 21.5 Write unit tests for tile serving and the map types endpoint
    - Range, 206, 416 and 404 behaviour for the imagery path, `IMAGERY_TILES_PATH` override, `available: false` when the file is missing, `available: true` with the attribution for a valid fixture file
    - _Requirements: 15.7, 15.8, 15.9_

  - [x]* 21.6 Write unit tests for the imagery metadata helpers
    - Attribution for one year and two years, sensing years from scene dates across a year boundary, size gate at 150 MB, metadata keys complete
    - _Requirements: 16.1, 16.7, 26.16, 26.17_

- [x] 22. Checkpoint - Satellite tileset serving complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 23. Map styles and legibility tokens
  - [x] 23.1 Add the imagery design tokens
    - Add `marker-outline-imagery-light`, `marker-outline-imagery-dark`, `map-label-plate`, `map-label-on-imagery` to `src/design/tokens.ts` for both Dashboard themes, and `IMAGERY_LUMINANCE = {min: 0.01, max: 0.65}`
    - _Requirements: 19.1, 19.2, 19.3, 19.6_

  - [x]* 23.2 Extend the token contrast test
    - Add assertions in `tests/design/contrast.test.ts` for the new imagery token pairs against `IMAGERY_LUMINANCE.min`/`.max` in both Dashboard themes
    - _Requirements: 19.2, 19.8_

  - [x] 23.3 Generate the satellite and hybrid styles
    - Update `src/design/map-style.ts`: `styleFile(kind, theme)`, `buildMapStyle(kind, theme)` accepting `"street" | "satellite" | "hybrid"`; satellite style has one raster source/layer at tileSize 256, maxzoom 14, theme background and no `attribution` (the controller sets it at runtime); hybrid style adds road/boundary/place/water label layers from the vector source over imagery with halos/casings from the new tokens
    - Update `scripts/build-map-style.ts` to generate all four style files into `public/map/` (`style-dark.json`, `style-light.json`, `style-satellite.json`, `style-hybrid.json`)
    - _Requirements: 17.2, 17.3, 17.4, 17.5, 17.6, 17.10_

  - [x]* 23.4 Write unit tests for the generated styles
    - One example per (type, theme) combination asserting expected sources/layers; CI-style check that regenerating produces no diff
    - _Requirements: 17.2, 17.3, 17.4, 17.10_

  - [x] 23.5 Update `label-layout.ts` for label plates
    - Include the plate padding in `labelSize` so the greedy layout avoids overlap with plates on imagery
    - _Requirements: 19.5_

- [x] 24. Checkpoint - Map styles complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 25. Map Type Control and MapController integration
  - [x] 25.1 Implement the pure map-type helpers
    - Create `src/ui/map/map-types.ts`: `MAP_TYPES`, `MAP_TYPE_STORAGE_KEY`, `parseStoredMapType(raw, availability)`, `styleFileFor(type, theme)`, `attributionFor(type, info)`
    - _Requirements: 18.6, 18.7, 18.8_

  - [x]* 25.2 Write property test for stored map type resolution
    - **Property 18: Stored map type resolves to a valid, available type**
    - **Validates: Requirements 18.6, 18.7, 18.8**

  - [x] 25.3 Implement the map type store
    - Create `src/ui/map/map-type-store.ts`: `useSyncExternalStore` store over `localStorage`, the `storage` event and an in-tab emitter; loads `GET /api/map/types` once per page and exposes availability
    - _Requirements: 18.13_

  - [x] 25.4 Extend `MapController` for map types
    - Add `setMapType(type, theme)` (loads the style JSON, sets `sources.imagery.attribution` from `/api/map/types`, then calls `setStyle`), `container.dataset.mapType`, re-run `layoutLabels` on style load, preserve markers across a type change, revert to the previous type and surface an error on style load failure
    - _Requirements: 16.3, 17.7, 17.8, 18.9, 18.10, 18.11_

  - [x] 25.5 Implement `MapTypeControl`
    - Create `src/ui/map/MapTypeControl.tsx`: `ToggleGroup` with `size="compact"`, visible labels `Street`/`Satellite`/`Hybrid`, `role="radiogroup"` with `role="radio"` items (verify via the Radix primitive), unavailable items `aria-disabled` with a description naming `npm run map:imagery`, arrow/Home/End keyboard navigation, polite live region announcing `Map type: <name>`, targets at least 32px with a 2px/3:1 focus indicator
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.12_

  - [x]* 25.6 Write component tests for `MapTypeControl`
    - Keyboard navigation (arrows, Home, End), unavailable item stays focusable and announces its reason, live region announcement text, persistence round trip through `localStorage`
    - _Requirements: 18.2, 18.3, 18.4, 18.5, 18.8_

  - [x] 25.7 Wire the control into `MapView`/`MapPanel`
    - Add `MapTypeControl` to the existing control cluster in `MapView.tsx`, draw the Imagery Attribution alongside the Vector Basemap attribution per Requirement 16.1-16.4, read/write the shared `map-type-store`
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 17.1, 17.9_

  - [x]* 25.8 Write E2E test for map types
    - Playwright + axe-core in both Dashboard themes for the Console with each Map Type selected, visual regression baselines, request-blocking assertion for non-origin hosts
    - _Requirements: 19.9, 23.3, 23.4, 23.8_

- [x] 26. Checkpoint - Map Type Control complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 27. Pin Picker pure model and marker
  - [x] 27.1 Implement the pin model
    - Create `src/ui/map/pin-model.ts`: `formatCoord`, `parseCoord`, `roundCoord` (6 decimals), `clampToBounds`, `pixelStep(key, shift)` (8/64px), `movePin(lngLat, zoom, dx, dy)` (Web Mercator project/unproject), `coordLabel(lat, lon)`, `siteSelection(sites, code)`, `attemptPlacePin(point, bounds)` (returns placed or rejected)
    - _Requirements: 21.5, 21.9, 21.17_

  - [x]* 27.2 Write property test for the pin coordinate round trip
    - **Property 21: Pin coordinate round trip**
    - **Validates: Requirements 21.17**

  - [-]* 27.3 Write property test for bounded pin movement
    - **Property 19: Pin movement is clamped to the Map Bounds**
    - **Validates: Requirements 21.5**

  - [-]* 27.4 Write property test for out-of-bounds placement rejection
    - **Property 20: A click or tap outside the Map Bounds leaves the pin unchanged**
    - **Validates: Requirements 21.9**

  - [-] 27.5 Implement `SitePin`
    - Create `src/ui/map/SitePin.tsx`: crosshair-and-pin icon plus visible "Site" text, two-ring imagery outline, `role="button"`, `tabIndex=0`, accessible name with current coordinates, arrow key and `Escape` handling
    - _Requirements: 21.4, 21.5, 21.6, 21.7, 21.8, 19.7_

  - [-]* 27.6 Write component tests for `SitePin`
    - Accessible name updates with position, arrow keys move by the pure model's step, Escape moves focus to the latitude field (via a test harness), announcement debounced to 500ms
    - _Requirements: 21.5, 21.6, 21.8_

- [~] 28. Checkpoint - Pin model complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 29. Pin Picker component and TicketForm integration
  - [~] 29.1 Extend `MapController` for picker mode
    - Add `mode: "picker"` (no trucks, camera starts on Map Bounds or ticket coordinates), `setPin(lngLat | null)`, `onMapClick`, `onPinDrag` (draggable `Marker`, `drag` throttled to one call per animation frame, `dragend` final value), `focusPin()`, `panTo(lngLat)` using `cameraOptions(reducedMotion)`
    - _Requirements: 21.2, 21.3, 21.10, 21.11, 21.15_

  - [~] 29.2 Implement `PinPicker`
    - Create `src/ui/map/PinPicker.tsx`: owns a picker-mode `MapController`, renders `MapTypeControl`, `SitePin`, the live region, and a `Clear pin` button; props `lat`, `lon`, `bounds`, `sites`, `onChange(lat, lon)`, `onClear`; shows site/quarry/plant markers for reference with no truck markers; shows an error strip (map interaction only) when the basemap fails to load, leaving the rest of the form enabled
    - _Requirements: 21.1, 21.12, 21.15, 21.16, 22.5, 22.7, 22.8_

  - [ ]* 29.3 Write component tests for `PinPicker`
    - Field edit (debounced 300ms) moves the pin and pans into view, selecting a configured site fills fields/name and resets on further edits, `Clear pin` empties fields and removes the pin, basemap failure leaves fields and Site select enabled
    - _Requirements: 21.10, 21.11, 21.13, 21.14, 21.16, 22.5, 22.9_

  - [~] 29.4 Integrate the Pin Picker into `TicketForm`
    - Update `ticket-form-model.ts` (`siteChoice`, `applySite`, `TicketValidationConfig` gains `map: {bounds}`) and `TicketForm.tsx` (two-column layout: fields left, Site select + `PinPicker` + readout right; `Dialog` `size="map"`; edit form centers the map on the ticket's coordinates at zoom 14; focus order fields → Site select → Map Type Control → Pin Picker → actions; release the map/WebGL context on dialog close)
    - _Requirements: 21.13, 22.1, 22.2, 22.3, 22.4, 22.6, 22.7, 22.9_

  - [~] 29.5 Implement the ticket form layout budget
    - Add `ticketFormBudget(viewport)` to `src/design/layout-budget.ts` computed from tokens; assert the 1366x768 fit in a layout test
    - _Requirements: 22.2, 22.3_

  - [ ]* 29.6 Write layout and E2E tests for the ticket Pin Picker
    - Dialog fits with no page/dialog scroll at 1366x768 and 1920x1080; Playwright + axe-core for `TicketForm` with the Pin Picker in both Dashboard themes; visual regression baselines; request-blocking assertion for non-origin hosts
    - _Requirements: 22.2, 22.4, 23.3, 23.4, 23.8_

- [~] 30. Checkpoint - Pin Picker complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 31. Imagery Pipeline
  - [~] 31.1 Implement the pure compositing functions
    - Create `scripts/imagery/composite.py`: `classify(scl)` (Clear 4, 5, 6; Marginal 2, 7, 10; Cloudy 3, 8, 9; Invalid 0, 1; Cloudy and thin cirrus dilated by 2 pixels), `select_composite(values, classes)` (median of Clear, else Marginal, else Cloudy of the lowest rank 3, 8, 9, else Residual Gap), `stretch(reflectance)` (`round(255 * clamp(r / 0.30, 0, 1) ** (1 / 2.2))`)
    - Create `scripts/imagery/requirements-dev.txt` with `pytest` and `hypothesis`
    - _Requirements: 26.8, 26.9, 26.10, 26.11, 26.13_

  - [ ]* 31.2 Write property test for the composite selection
    - **Property 25: Composite selection ignores observation order and prefers clear observations**
    - Hypothesis test in `scripts/imagery/tests/test_composite_properties.py`, at least 100 examples, tagged `Feature: ghostlink-admin-maps, Property 25: ...`
    - **Validates: Requirements 26.8, 26.10, 26.11, 26.22**

  - [ ]* 31.3 Write property test for the colour stretch
    - **Property 26: Colour stretch is monotonic and bounded**
    - Hypothesis test in `scripts/imagery/tests/test_composite_properties.py`, at least 100 examples, tagged `Feature: ghostlink-admin-maps, Property 26: ...`
    - **Validates: Requirements 26.13, 26.23**

  - [~] 31.4 Implement the composite build script
    - Create `scripts/imagery/build_composite.py`: arguments `--start`, `--end`, `--max-cloud` (40), `--min-scenes` (5), `--max-gap-percent` (1), `--stac-url`, `--scenes`, `--collection`, `--cache`, `--out-dir`; STAC search with `pystac-client`; collection allowlist and `--licence-confirmed`; `scenes.json`; windowed COG reads of `red`, `green`, `blue`, `scl` with scale and offset from `raster:bands`, 3 retries, cache in `.cache/imagery/`; strips of 256 rows through `composite.py`; `gdal_fillnodata -md 5` and the neutral grey; writes `composite.tif` (8-bit, EPSG:32620) and `composite-report.json` (scene count, shares by class, skipped scenes, sensing dates, stretch constants, tool versions, luminance percentiles of the result)
    - _Requirements: 16.6, 26.2, 26.3, 26.4, 26.5, 26.6, 26.7, 26.12, 26.18, 26.19, 26.20_

  - [ ]* 31.5 Write unit tests for the composite build script
    - With a stubbed STAC client and tiny synthetic rasters: too few scenes stops with the count, `--scenes` skips the search, a scene that fails 3 times is skipped and reported, residual gap above the limit stops, an unlisted collection is refused without `--licence-confirmed`
    - _Requirements: 16.6, 26.4, 26.5, 26.12, 26.20_

  - [~] 31.6 Pin the pipeline tools
    - Create `scripts/imagery/requirements.txt` (exact `==` versions of `pystac-client`, `rasterio`, `numpy` and the other imports, taken from the package index on the day) and `scripts/imagery/Dockerfile` (official GDAL image tag fixed, Python packages installed from the requirements file, go-pmtiles release fixed); record every version in the file header comments
    - _Requirements: 26.21_

  - [~] 31.7 Implement the Node wrapper `npm run map:imagery`
    - Create `scripts/build-imagery.ts` and add `map:imagery` and `map:imagery:test` to `package.json`: pure `planBuild(args)` that returns the ordered commands (Python composite, `gdalwarp -t_srs EPSG:3857 -r bilinear` at the zoom 14 resolution on the tile grid, `gdal_translate -of MBTILES -co TILE_FORMAT=JPEG -co QUALITY=85`, `gdaladdo -r average`), a prerequisite check (Python, GDAL, `pmtiles`, or Docker), an assertion that the MBTiles `maxzoom` is 14, metadata rows inserted with `node:sqlite` through `buildTilesetMetadata`, `pmtiles convert` to a temporary path that is renamed onto the target only after the size and metadata checks pass, then printed size and run time and a non-zero exit above 150 MB
    - _Requirements: 15.3, 16.7, 26.1, 26.14, 26.15, 26.16, 26.17_

  - [ ]* 31.8 Write unit tests for the wrapper
    - `planBuild` order and arguments, `--out` override, prerequisite failure messages, size gate, `maxzoom` assertion
    - _Requirements: 26.14, 26.15, 26.17_

  - [~] 31.9 Document the Imagery Pipeline
    - Add a "Satellite imagery" section to `docs/basemap.md`: Copernicus Sentinel data terms and notice text, link and date checked, the STAC provider terms, prerequisites, Docker and native command lines, the options, the tiering and gap handling, the pinned versions, the estimate table of the design with an empty "measured" column for the maintainer, and the yearly rebuild steps with `--scenes`
    - _Requirements: 15.5, 16.5, 26.21_

- [~] 32. Checkpoint - Imagery Pipeline complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 33. UI review records, operations guide and final wiring
  - [~] 33.1 Register the new screens and write UI review records
    - Add `SettingsSignIn`, `SettingsPassword`, `Settings`, `SettingsConfirm` to `src/design/screens.ts`; create `docs/ui-review/SettingsSignIn.md`, `SettingsPassword.md`, `Settings.md`, `SettingsConfirm.md` from `docs/ui-review-checklist.md` with every applicable item ticked; update `docs/ui-review/Console.md` and `docs/ui-review/TicketForm.md` for the Map Type Control and the Pin Picker
    - _Requirements: 23.1, 23.2_

  - [~] 33.2 Write the operations guide
    - Create `docs/config-in-database.md`: the Requirement 24 change list, the Admin Accounts, `admin:create` and `admin:reset-password`, sessions and lockout, MySQL dependency of Settings, the Last Known Configuration Snapshot
    - _Requirements: 24.8_

  - [~] 33.3 Run the project-wide gates
    - Run `npm run tokens`, `npm run lint`, `npm run check:ui-review`, `npm test`, and the Playwright suites; fix any violation surfaced by the new screens or components
    - _Requirements: 23.5, 23.6, 23.7_

  - [x]* 33.4 Write the Settings Area E2E spec
    - Playwright + axe-core for sign-in, forced password change, editing each kind of form, the Accounts section, confirm dialogs, audit view, in both Dashboard themes; visual regression baselines; request-blocking assertion for non-origin hosts
    - _Requirements: 23.3, 23.4, 23.8_

- [~] 34. Final checkpoint - All features complete
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP; they are all test-writing tasks and are not required to make the feature work, only to verify it.
- Every property test cites its design.md property number and the requirements it validates, per the project's property-based testing convention. Properties 25 and 26 are Python functions and use Hypothesis under pytest (`npm run map:imagery:test`), because Vitest cannot run them.
- The client configuration migration (task 11) happens before the Admin API and Settings Area (tasks 13-18) so the Dashboard already reads configuration at runtime when Settings starts writing to it.
- Accounts, sessions and the Host Commands (tasks 13-15) come before the Settings UI (task 17), which needs `GET /api/admin/status`, the account routes and the CSRF Token.
- Satellite serving (task 21) needs no database and only reads a file. The Imagery Pipeline (task 31) runs outside the app on a PC with internet and is not run in CI. No task runs the pipeline against the real STAC API, because that is a maintainer's operation. The maintainer fills in the measured run time and size in `docs/basemap.md` after the first build.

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
    { "id": 9, "tasks": ["5.1", "5.5"] },
    { "id": 10, "tasks": ["5.2", "5.3", "5.4"] },
    { "id": 11, "tasks": ["5.6", "5.7", "5.8"] },
    { "id": 12, "tasks": ["5.9"] },
    { "id": 13, "tasks": ["5.10", "5.11"] },
    { "id": 14, "tasks": ["5.12"] },
    { "id": 15, "tasks": ["6"] },
    { "id": 16, "tasks": ["7.1"] },
    { "id": 17, "tasks": ["7.2"] },
    { "id": 18, "tasks": ["7.3", "7.4"] },
    { "id": 19, "tasks": ["7.5"] },
    { "id": 20, "tasks": ["7.6"] },
    { "id": 21, "tasks": ["8"] },
    { "id": 22, "tasks": ["9.1"] },
    { "id": 23, "tasks": ["9.2", "9.3", "9.4"] },
    { "id": 24, "tasks": ["9.5", "9.6"] },
    { "id": 25, "tasks": ["10"] },
    { "id": 26, "tasks": ["11.1"] },
    { "id": 27, "tasks": ["11.2", "11.3", "11.4", "11.5", "11.6"] },
    { "id": 28, "tasks": ["11.7"] },
    { "id": 29, "tasks": ["12"] },
    { "id": 30, "tasks": ["13.1", "13.6", "13.8"] },
    { "id": 31, "tasks": ["13.2", "13.3", "13.7", "13.9", "13.10"] },
    { "id": 32, "tasks": ["13.4", "13.5", "13.11", "13.12"] },
    { "id": 33, "tasks": ["13.13", "13.18"] },
    { "id": 34, "tasks": ["13.14", "13.15"] },
    { "id": 35, "tasks": ["13.16"] },
    { "id": 36, "tasks": ["13.17", "13.19"] },
    { "id": 37, "tasks": ["14"] },
    { "id": 38, "tasks": ["15.1", "15.4"] },
    { "id": 39, "tasks": ["15.2", "15.5", "15.6", "15.7", "15.8"] },
    { "id": 40, "tasks": ["15.3", "15.9"] },
    { "id": 41, "tasks": ["16"] },
    { "id": 42, "tasks": ["17.1"] },
    { "id": 43, "tasks": ["17.2"] },
    { "id": 44, "tasks": ["17.3"] },
    { "id": 45, "tasks": ["17.4"] },
    { "id": 46, "tasks": ["17.5"] },
    { "id": 47, "tasks": ["17.6"] },
    { "id": 48, "tasks": ["17.7"] },
    { "id": 49, "tasks": ["17.8"] },
    { "id": 50, "tasks": ["17.9"] },
    { "id": 51, "tasks": ["17.10"] },
    { "id": 52, "tasks": ["18"] },
    { "id": 53, "tasks": ["19.1"] },
    { "id": 54, "tasks": ["19.2", "19.3", "19.4"] },
    { "id": 55, "tasks": ["20"] },
    { "id": 56, "tasks": ["21.1", "21.3"] },
    { "id": 57, "tasks": ["21.2", "21.4", "21.6"] },
    { "id": 58, "tasks": ["21.5"] },
    { "id": 59, "tasks": ["22"] },
    { "id": 60, "tasks": ["23.1"] },
    { "id": 61, "tasks": ["23.2", "23.3", "23.5"] },
    { "id": 62, "tasks": ["23.4"] },
    { "id": 63, "tasks": ["24"] },
    { "id": 64, "tasks": ["25.1"] },
    { "id": 65, "tasks": ["25.2", "25.3", "25.4"] },
    { "id": 66, "tasks": ["25.5"] },
    { "id": 67, "tasks": ["25.6", "25.7"] },
    { "id": 68, "tasks": ["25.8"] },
    { "id": 69, "tasks": ["26"] },
    { "id": 70, "tasks": ["27.1"] },
    { "id": 71, "tasks": ["27.2", "27.3", "27.4", "27.5"] },
    { "id": 72, "tasks": ["27.6"] },
    { "id": 73, "tasks": ["28"] },
    { "id": 74, "tasks": ["29.1"] },
    { "id": 75, "tasks": ["29.2"] },
    { "id": 76, "tasks": ["29.3", "29.4", "29.5"] },
    { "id": 77, "tasks": ["29.6"] },
    { "id": 78, "tasks": ["30"] },
    { "id": 79, "tasks": ["31.1"] },
    { "id": 80, "tasks": ["31.2", "31.4"] },
    { "id": 81, "tasks": ["31.3", "31.5", "31.6", "31.7"] },
    { "id": 82, "tasks": ["31.8", "31.9"] },
    { "id": 83, "tasks": ["32"] },
    { "id": 84, "tasks": ["33.1", "33.2"] },
    { "id": 85, "tasks": ["33.3", "33.4"] },
    { "id": 86, "tasks": ["34"] }
  ]
}
```
