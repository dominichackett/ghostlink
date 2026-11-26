# Design Document

## Overview

This design adds three features to GhostLink: a database-backed System Configuration with an admin Settings area, a map type control with self-hosted satellite imagery, and a pin-drop picker on the Delivery Ticket form. It builds on the radio-kiro design (`.kiro/specs/radio-kiro/design.md`) and keeps its layering: pure logic first, thin I/O wrappers, thin pages.

### What the code showed

| Finding | Consequence for the design |
|---|---|
| `config/config-schema.ts` holds `validateConfig`, the single validation implementation, and is free of side effects. | Settings reuses it unchanged. New rules are added there, so the file and the database path cannot drift (Req 4.2). |
| `ConfigProvider` already swaps atomically and keeps the last valid config, but it loads a TS module and watches the file. | The provider keeps its `get()` contract and swap behaviour. Its source changes from a file loader to a `ConfigService` (Req 3). |
| `server.ts` builds the MySQL pool from `config.db`, so the `db` block is needed before MySQL is reachable. | The `db` block stays in the Seed File as Bootstrap Settings (Req 2). It cannot move into the database. |
| `src/protocol/types.ts` gives the eight sites fixed numeric codes, and `demurrage.ts` / `inventory.ts` map `TAPANA_QTZ` and `MARACAS_LMS` to quarry roles in code. | The eight Protocol Sites can be edited but not added or removed. Saved Pour Sites cover "add a site" (Req 6). |
| `CALL_SIGN_RE` exists twice: `/^[A-Z0-9-]+$/` in `frame.ts` (not exported) and a 1-16 variant in `sync/messages.ts`. | One exported pattern and `isValidCallSign` in `src/protocol/call-sign.ts`, used by the encoder, `validateConfig` and the Settings form (Req 5.2). |
| `GET /api/config` omits `loadingSites`, `lowStockTons`, `hydration` and the day offset. `inventory-model.ts`, `map-model.ts` and the volume model need them. | The public config grows by those blocks. None is secret (Req 13.1). |
| Seven modules import `config/system-config` at build time: `fleet-state.ts`, `MapPanel.tsx`, `inventory-model.ts`, `tonnage-model.ts`, `volume-model.ts`, `src/copy/terms.ts`, `src/app/layout.tsx`. `ComponentSections.tsx` (style guide) imports it too, and about 20 tests import it. | A client store plus React context replaces the imports. An ESLint rule keeps them out (Req 13.15, 13.16). Tests move to a fixture (Req 14). |
| The only operator identity today is a typed `dispatcher` name on correction requests. No login exists. | Admins get individual accounts and persistent sessions (Req 8, 9, 25). Dispatchers stay anonymous, as today. |
| `Dialog` has `size` `default` or `wide`, the `ToggleGroup` primitive has 48 px items and no way to show an unavailable option, and `MapController` knows only the two street styles. | The primitives get small additions (Components section). |
| The Vector Basemap is 15.4 MB, extracted from Protomaps for bbox `-61.95,10.03,-60.89,10.85`, zoom 0 to 15. | The Satellite Tileset reuses the bbox. Zoom stops at 14, where Sentinel-2 at 10 m reaches its native resolution. |

### Key design decisions

| Decision | Rationale |
|---|---|
| One Config Table per Configuration Part, singleton parts as one row with `id = 1` and a `CHECK (id = 1)`. | Meets "separate tables for each part", gives typed columns that MySQL can constrain, and keeps each edit form to one table. |
| Pure `toRows(config)` and `fromRows(rows)` convert between the typed config and table rows. | The storage round trip is a property test with no database (Property 1). The Drizzle repo only moves rows. |
| A change is built in memory as a candidate config, validated by `validateConfig`, and then written in one transaction with its audit rows and the version bump. | Invalid changes never touch a table. The active config is replaced by the validated candidate, so memory and database agree by Property 1. |
| Optimistic concurrency through `baseVersion`. | Two administrators cannot overwrite each other. The cost is one extra field. A row lock on `cfg_meta` serialises the commits. |
| Call sign and site code are permanent keys. Call signs and return reasons are retired, not renamed. | Frames, tickets and records carry the key. A rename would orphan history. |
| Delete is allowed only for an entity with zero references, and the Admin API counts references inside the transaction. | Resolves "block, soft-delete or keep history" as: retire by default, delete when provably unused. |
| Individual admin accounts with scrypt hashes in MySQL, the first one created by a Host Command. | Every audit row names a real person. There is no shared secret, no setup code in the browser, and no email on an offline LAN. `node:crypto` needs no new dependency. |
| Sessions are rows in MySQL that hold only a token digest. | A server restart keeps administrators signed in. Revoking is deleting the row. A copy of the table gives no usable cookie. |
| The Last Known Configuration Snapshot is a file in `.cache/`, written by temp file and rename. | Starts the server with the last good config when MySQL is down (Req 3.4). The `.cache/` folder is already git-ignored. |
| Satellite is a second raster PMTiles file, not a layer in the vector file. | The vector file stays small and rebuildable. A missing imagery file degrades one option, not the map. |
| The hybrid style reuses the vector tileset's road, boundary and place layers over imagery. | No extra data. Labels get halos and plates from tokens. |
| Imagery is a current Sentinel-2 L2A composite that a Python and GDAL pipeline builds offline. | Raw Copernicus Sentinel data is free, full and open including commercial use, so the licence limits of the 2016 EOX edition do not apply. The pipeline runs about once a year outside the app, so the app stays offline. |
| The pin picker only fills the form fields. The form validates as before, plus the bounds rule. | The picker can fail or be absent without blocking a ticket (Req 22.5, 22.9). |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    SET[Settings Area]
    CON[Console and panels]
    FORM[Ticket form + Pin Picker]
    DRV[Driver App]
    CC[Config Client store]
  end
  subgraph Server["Custom Node server"]
    ADM[Admin handlers]
    AUTH[Admin auth: password, sessions, lockout]
    CS[ConfigService]
    CP[ConfigProvider]
    SNAP[Snapshot file]
    SYNC[SyncHub]
    TILES[Tile routes]
    AG[Crew Agent and Ticket Service]
  end
  subgraph MySQL
    CFG[(cfg_* tables)]
    AUD[(cfg_audit)]
    ACC[(admin_accounts, admin_sessions)]
  end
  SET -->|/api/admin/*| ADM
  ADM --> AUTH
  AUTH --> ACC
  ADM --> CS
  CS --> CFG
  CS --> AUD
  CS -->|activate| CP
  CP --> SNAP
  CP -->|config event| SYNC
  SYNC -->|config message| CC
  CC -->|GET /api/config| CP
  CON --> CC
  FORM --> CC
  DRV -->|GET /api/config, ticket stream| CP
  AG --> CP
  CON -->|pmtiles range| TILES
  FORM -->|pmtiles range| TILES
```

### Startup and database outage

```mermaid
stateDiagram-v2
  [*] --> LoadBootstrap: server start
  LoadBootstrap --> TrySnapshot: read db block from Seed File
  TrySnapshot --> Active_SNAPSHOT: snapshot valid
  TrySnapshot --> Active_SEED_FILE: snapshot missing or invalid
  Active_SNAPSHOT --> Listening
  Active_SEED_FILE --> Listening
  Listening --> DbConnected: pool first connects
  DbConnected --> Seeding: no seeded marker
  DbConnected --> Assemble: seeded marker set
  Seeding --> Assemble: seed committed
  Assemble --> Active_DATABASE: valid
  Assemble --> Listening: invalid, keep active, log CONFIG_RELOAD_FAILED
  Active_DATABASE --> Active_DATABASE: committed change
```

The server listens in state `Listening` before MySQL is reachable. The `onFirstConnect` hook order becomes: migrations, `ConfigService.loadOrSeed()`, schedulers. A later MySQL outage changes nothing: the active config stays.

### Change pipeline

```mermaid
sequenceDiagram
  participant UI as Settings form
  participant H as Admin handler
  participant A as AdminAuth
  participant S as ConfigService
  participant DB as MySQL
  participant P as ConfigProvider
  participant Y as SyncHub
  UI->>H: PUT /api/admin/config/{part}/{key} {baseVersion, value}
  H->>A: check session, CSRF token, origin
  H->>S: change(op, actor)
  S->>DB: BEGIN, SELECT version FROM cfg_meta FOR UPDATE
  alt baseVersion differs
    S-->>H: conflict {current version, last actor, time}
  else same version
    S->>S: apply(op, current) gives candidate
    S->>S: validateConfig(candidate), reference checks
    alt invalid
      S->>DB: ROLLBACK
      S-->>H: 422 errors
    else valid
      S->>DB: write rows, audit rows, version = version + 1
      S->>DB: COMMIT
      S->>P: activate(candidate, version, DATABASE)
      P->>P: write snapshot (temp file, rename)
      P->>Y: publish config event after commit
      S-->>H: 200 {version}
    end
  end
```

## Components and Interfaces

### Shared pure modules

| File | Content |
|---|---|
| `src/protocol/call-sign.ts` | `CALL_SIGN_RE = /^[A-Z0-9-]{1,8}$/` built from `CALL_SIGN_LEN`, `isValidCallSign(s)`, `normaliseCallSignInput(s)` (uppercases). `frame.ts` and `config-schema.ts` import it. `encodeFrame` keeps its length check and its error message. |
| `config/config-schema.ts` | Additions to `validateConfig`: call sign pattern, site name length, site coordinate ranges, Saved Pour Site code pattern, return reason label length, Map Bounds order, multiples of 0.1 for tonnage and volume and of 0.01 for rates, extra credential key names. The `SystemConfig` type gains `map: { bounds: MapBounds }`, `retired?: boolean` on call signs and return reasons, and `savedSites`. See Data Models. |
| `config/public-config.ts` | `PublicConfig` type, `isPublicConfig`, and `toPublicConfig(cfg, meta)`. Moves from `src/server/http/query-handlers.ts` and `src/driver/ui/public-config.ts` so both apps and the server share one shape. No side effects. |
| `config/map-bounds.ts` | `MapBounds`, `DEFAULT_MAP_BOUNDS`, `inBounds(lat, lon, bounds)`, `boundsMessage(field, bounds)`. Used by `validateConfig`, `ticket-validation.ts`, `ticket-form-model.ts` and `pin-model.ts`. |

### Server: configuration

| Module | Responsibility |
|---|---|
| `src/server/config/config-rows.ts` | Pure `toRows(config): ConfigRows` and `fromRows(rows): SystemConfig`. Converts tons to tenths and TTD to cents with `Math.round`, and back. Sorts rows by key so the output is stable. |
| `src/server/config/config-changes.ts` | Pure `applyChange(current, op): { candidate, audit[] }`. `ChangeOp` is a union: `{part, action: "create" or "update" or "delete" or "retire" or "restore", key, value?}`. Produces the audit entries (old and new value per entity). Pure so Property 5 tests it with no database. |
| `src/server/config/reference-rules.ts` | Pure `checkReferences(op, counts)`. `counts` is what the repo returns. Encodes the rules of Requirements 5.10 to 5.13, 6.2, 6.3 and 7.2 to 7.5: block, retire-only or allow. |
| `src/server/config/config-repo.ts` | Interface `ConfigRepo`: `readMeta()`, `readRows()`, `transaction(fn)` where the transaction object has `lockMeta()`, `readRows()`, `writeRows(diff)`, `appendAudit(entries)`, `setVersion(n)`, `countReferences(kind, key)`. Two implementations: `drizzle-config-repo.ts` and `memory-config-repo.ts` (same pattern as `agent-repo.ts` and `memory-repo.ts`). |
| `src/server/config/config-service.ts` | `loadOrSeed()`, `change(op, actor, baseVersion)`, `listAudit(filter)`. Owns the pipeline of the sequence diagram. |
| `src/server/config/config-snapshot.ts` | `readSnapshot(path)`, `writeSnapshot(path, {version, config})`. Path from `GHOSTLINK_CONFIG_SNAPSHOT`, default `.cache/config-snapshot.json`. Validates on read with `validateConfig`. |
| `src/server/config/config-seed.ts` | The only module that imports `config/system-config`. Exports `seedConfig()` and `bootstrapSettings()` (the `db` block). |
| `src/server/config-provider.ts` | Reworked. Keeps `get()`, `reload()`, `stop()`. Adds `activate(config, version, source)`, `version()`, `source()`, `subscribe(listener)` and `lastFailure()`. The file watcher and file loader go away. `start()` takes the snapshot, then the seed file, as in the state diagram. The `ConfigProviderOptions.loader` stays for tests and for the seed file path. |
| `src/server/db/schema.ts` | New Drizzle tables, below. Migration `drizzle/0003_config_tables.sql` is generated with `npm run db:generate`. |

`ConfigService` and the provider are built in `container.ts`. `Services` gains `configService?: ConfigService` and `admin?: AdminService`, set by `registerConfig(repo)` and `registerAdmin(...)`. `registerConfig` runs after `registerIngest` and before `registerSync`. The crew agent already calls `config.get()` once per frame transaction, which satisfies Requirement 3.8. A test asserts that no rule calls `get()` twice for one frame.

### Server: admin accounts, passwords and sessions

#### Choices

| Question | Choice | Why |
|---|---|---|
| Password hash | `crypto.scrypt` from `node:crypto`, N=131072 (2^17), r=8, p=1, random 16-byte salt, 64-byte key, `maxmem` 256 MiB. | Memory-hard and slow, and built into Node, so no native dependency (Req 23.7). `argon2` and `bcrypt` need native add-ons, and bcrypt truncates at 72 bytes. N=2^17 is the OWASP minimum for scrypt with r=8, p=1. It uses 128 MiB per hash and takes a few tenths of a second on a PC. |
| Hash concurrency | A semaphore allows 2 hashes at once. | Bounds peak memory to about 256 MiB when several people sign in at the same moment. Other attempts wait in a queue. |
| Stored form | `scrypt$N$r$p$saltB64$hashB64`. | The cost travels with the hash, so the cost can rise later and `needsRehash` upgrades a hash at the next successful sign-in (Req 8.11). |
| Password input | NFKC normalisation, then 10 to 128 characters, not on the Common Password List, not equal to the username. | No composition rules (Req 8.7). The 128-character cap bounds the work per request. The list holds at least 200 entries of 10 characters or more, so each entry can actually meet the length rule. |
| Unknown or disabled username | Verify the submitted password against a fixed dummy hash of the current cost, then return the same 401 as a wrong password. | Equal time and equal message (Req 9.2). |
| Session token | 32 random bytes, base64url. The database holds `SHA-256(token)` as 64 hex characters. | A copy of the database does not give a usable cookie. SHA-256 is enough for a 256-bit random value, so no salt or slow hash is needed. |
| CSRF Token | `base64url(HMAC-SHA256(key = token bytes, data = "ghostlink-csrf-v1"))`, sent as header `X-GhostLink-CSRF`. | Derived, so nothing more is stored. The page learns it from the sign-in response or `GET /api/admin/status` and keeps it in memory only. A forged cross-site request cannot read it. `SameSite=Strict` and the `Origin` check add two more layers. |
| Idle timeout | 15 minutes. The Admin API updates `last_seen_at` on every authenticated request. | Settings traffic is a few requests per minute, so the write cost is negligible and the timeout is exact. |

#### Modules

| Module | Responsibility |
|---|---|
| `src/server/admin/username.ts` | Pure `normaliseUsername(s)` (lowercase), `validateUsername(s)` (pattern `^[a-z0-9][a-z0-9._-]{2,31}$` on the normalised value, not in `RESERVED_USERNAMES = ["system", "host-cli"]`). |
| `src/server/admin/common-passwords.ts` | `COMMON_PASSWORDS` (at least 200 lowercase entries of 10 or more characters, listed as a `Set`) and `isCommonPassword(p)`. A test asserts the size and the minimum entry length. |
| `src/server/admin/password.ts` | `normalisePassword`, `validatePasswordPolicy(password, username)`, `hashPassword(password, params?)`, `verifyPassword(password, stored)` (parses the cost from the string, `timingSafeEqual`), `needsRehash(stored)`, `generateTemporaryPassword()` (16 characters from `ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789` with `crypto.randomInt`), and the semaphore. |
| `src/server/admin/lockout.ts` | Pure per-account state machine: `attempt(state, ok, now)` over `{failedCount, lockedUntil}`. Five consecutive failures lock for 15 minutes. |
| `src/server/admin/session.ts` | Pure `newToken()`, `hashToken(token)`, `csrfFor(token)`, and `evaluateSession(row, accountEnabled, now)` that returns `valid`, `idle`, `absolute` or `disabled`. The clock is a parameter. |
| `src/server/admin/account-rules.ts` | Pure `planAccountChange(accounts, op)`. It returns the new account list or a refusal (`LAST_ENABLED_ADMIN`, `DUPLICATE`, `NOT_FOUND`, `RESERVED`). It is the single place that holds the last-administrator rule (Req 25.8). |
| `src/server/admin/account-repo.ts` | Interface `AccountRepo` with a transaction object: `lockEnabledAccounts()` (`SELECT ... FOR UPDATE`), `findByUsername`, `list`, `insert`, `update`, `delete`, `insertSession`, `findSessionByHash`, `touchSession`, `deleteSession`, `deleteSessionsOf(accountId, exceptSessionId?)`, `deleteExpired(now)`, `appendAudit`. Implementations: `drizzle-account-repo.ts` and `memory-account-repo.ts`. |
| `src/server/admin/admin-service.ts` | `status(req)`, `signIn`, `signOut`, `changeOwnPassword`, `authenticate(cookie, now)` (returns account, session and CSRF Token, and touches the session), `listAccounts`, `createAccount`, `setEnabled`, `resetPassword`, `deleteAccount`, `createFirstAccountFromHost`, `resetPasswordFromHost`. Each state change and its audit entry share one transaction. |
| `src/server/admin/session-cleanup.ts` | `startSessionCleanup(repo, clock)` runs `deleteExpired` at start and every 10 minutes. The timer is `unref`'d so it never keeps the process alive. |
| `src/server/http/admin-handlers.ts` | Guards in a fixed order: body cap (64 KB), `requireSession` (401), `requireCsrf` (403, header and `Origin`), `requirePasswordChanged` (403 `PASSWORD_CHANGE_REQUIRED`, except `status`, sign-out and password change), then the handler. Status mapping and `Cache-Control: no-store`. Sign-in is exempt from the CSRF header (no session exists yet) and keeps the `Origin` check. |
| `src/app/api/admin/**/route.ts` | Thin routes using `withRoute`: `status`, `session`, `password`, `accounts`, `accounts/[username]`, `accounts/[username]/reset-password`, `config` (GET and part routes) and `audit`. |
| `scripts/lib/host-prompt.ts` | Reads a value without echo (raw-mode stdin), reads standard input for `--password-stdin`, and refuses `--password`. |
| `scripts/admin-create.ts` | `npm run admin:create`. Reads the `MYSQL_*` variables, builds its own pool and `drizzle-account-repo`, and calls `createFirstAccountFromHost`. It exits non-zero when an account exists (Req 8.15). |
| `scripts/admin-reset-password.ts` | `npm run admin:reset-password --username <name>`. Calls `resetPasswordFromHost`, which sets the must-change flag, clears the Lockout and deletes the sessions of the account (Req 25.13). |

`server.ts` deletes any incoming `x-ghostlink-remote-addr` and `x-ghostlink-https` header and sets both from the socket (`socket.remoteAddress` and `socket.encrypted`). Route handlers cannot see the socket, so audit entries record a real remote address and the cookie gets `Secure` only on a TLS connection (Req 9.4).

#### Sign-in

```mermaid
sequenceDiagram
  participant B as Browser
  participant H as Admin handler
  participant S as AdminService
  participant DB as MySQL
  B->>H: POST /api/admin/session {username, password}
  H->>S: signIn(username, password, remoteAddr)
  S->>DB: BEGIN, SELECT account FOR UPDATE
  alt account locked
    S->>DB: COMMIT
    S-->>H: 429 Retry-After
  else not locked
    S->>S: verifyPassword (dummy hash when unknown or disabled)
    alt wrong
      S->>DB: failed_count + 1, lock at 5, audit, COMMIT
      S-->>H: 401 generic message
    else correct
      S->>DB: failed_count = 0, insert session (token hash), audit, COMMIT
      S-->>H: 200 {csrfToken, mustChangePassword}, Set-Cookie
    end
  end
```

#### Revocation and cleanup

Sessions are rows, so revoking is deleting. The account service deletes sessions in the same transaction as the account change: on sign-out (that session), on a self password change (the other sessions of the account), on a reset, disable or delete (all sessions of the account). The foreign key from `admin_sessions.account_id` cascades on delete as a second guard. A session is also treated as absent as soon as `evaluateSession` says `idle` or `absolute`, so a late cleanup never extends a session. `deleteExpired` removes rows with `absolute_expires_at < now` or `last_seen_at < now - 15 minutes`, backed by an index on each column.

#### Account changes and the last administrator

`createAccount`, `setEnabled`, `deleteAccount` run in one transaction: `lockEnabledAccounts()` takes row locks, `planAccountChange` applies the rule on the locked list, and a refusal rolls back. Two concurrent disables of the last two administrators therefore serialise, and the second one gets 409 (Req 25.9). Account changes write audit entries with part `ACCOUNT` and keep the Configuration Version unchanged (Req 25.17). Audit values hold only `enabled`, `mustChangePassword` and the username, never a hash or a Temporary Password.

### Server: sync, health and map routes

- `messages.ts`: `BroadcastMessage` gains `{ type: "config"; version: number }`, and `SnapshotMessage` gains `configVersion: number`. `ConfigProvider.subscribe` feeds `SyncHub`, which broadcasts after commit like other events.
- `src/app/api/tickets/stream/route.ts`: emits `event: config` with the version when the provider changes, and once on connect. The Driver App uses this stream already for tickets.
- `src/app/api/health/route.ts`: adds `config: {source, version}`.
- `src/server/static-tiles.ts`: `serveTiles` stays. `handleStaticRoutes` takes a route table `{ "/tiles/trinidad.pmtiles": vectorPath, "/tiles/trinidad-imagery.pmtiles": imageryPath }`. `defaultImageryPath(env)` reads `IMAGERY_TILES_PATH` and falls back to `public/tiles/trinidad-imagery.pmtiles`, the way `defaultTilesPath` reads `TILES_PATH`. The 404 text names `npm run map:imagery`.
- `src/server/map/pmtiles-header.ts`: pure `parsePmtilesHeader(buf: Uint8Array)` for the 127-byte v3 header (magic `PMTiles` at 0, version at 7, metadata offset at 24 and length at 32 as uint64, `internal_compression` at 97 where 2 is gzip, `tile_type` at 99 where 3 is JPEG, `min_zoom` at 100, `max_zoom` at 101, and the bounds as int32 e7 at 102 to 117). `readSatelliteInfo(path)` reads 127 bytes, then the metadata block, gunzips it when needed and parses the JSON (`attribution`, `period`, `luminance_p02`, `luminance_p98`).
- `src/app/api/map/types/route.ts`: `GET /api/map/types` returns `{ satellite: { available, bytes?, minZoom?, maxZoom?, bounds?, attribution?, period?, luminance? } }`. `available` is true only for a valid v3 raster archive. The result is cached for 5 seconds.

### Client: configuration

- `src/dashboard/config/config-store.ts`: framework-free store with `getSnapshot()`, `subscribe()`, `load()`, `applyVersion(v)`. `load()` fetches `/api/config`, checks `isPublicConfig`, swaps once, and retries every 5 s on failure while keeping the held value. `applyVersion(v)` ignores `v` less than or equal to the held version. The store state is `loading`, `ready` or `error`.
- `src/dashboard/config/ConfigProvider.tsx` and `useConfig()`: React context over the store with `useSyncExternalStore`. Panels render their loading or error state until `ready` (Req 13.13, 13.14).
- `sync-client.ts` handles `config` messages and the snapshot's `configVersion` by calling `store.applyVersion`.
- Modules that import the Seed File change as follows.

| Module | Change |
|---|---|
| `fleet-state.ts` | Takes `dayOffsetMinutes` from the snapshot message only. The fallback import is removed, and the field starts as `0` until the snapshot arrives. |
| `MapPanel.tsx` | `useConfig()` and `buildMapViews(snapshot, config)`. |
| `inventory-model.ts`, `tonnage-model.ts`, `volume-model.ts` | The module-level `const config = systemConfig` becomes a parameter of each function (`config` first), and the panel components pass `useConfig()`. |
| `src/copy/terms.ts` | `statusLabels(ui)`, `statusLabel(key, ui)` and `statusLabelDisplay(key, ui)` make `ui` required. The default parameter is removed. Callers pass `config.ui`. |
| `src/app/layout.tsx` | `export const dynamic = "force-dynamic"`. `buildThemeScript` runs per request with `getServices().config.get().ui`. When MySQL and the services are unavailable during `next build`, the layout falls back to the seed values through `config-seed.ts`. |
| `theme-store.ts` and the Driver `ThemeController` | Subscribe to the store and re-evaluate on change (Req 13.8). |
| `ui/styleguide/ComponentSections.tsx` | Uses `tests/fixtures`-style local sample data under `src/ui/styleguide/sample-config.ts`, not the Seed File. |

- Driver App: `src/driver/ui/public-config.ts` imports `PublicConfig` from `config/public-config.ts`, adds `refreshPublicConfig(deps)` that compares versions, and the controller calls it on start, on reconnect and on a `config` event of the ticket stream. The `localStorage` cache stays and now holds the version. A Retired call sign is dropped from `CallSignSelect` but a signed-in session on it continues.
- ESLint: `eslint-rules/rules/no-static-config.mjs` reports imports whose specifier ends in `config/system-config` from any file under `src/` except `src/server/config/config-seed.ts`. `tests/design/no-live-config.test.ts` covers `tests/` and `src/**/*.test.ts` by scanning import lines, as `tests/design/deps.test.ts` does for dependencies.

### Client: Settings Area

Files live in `src/dashboard/settings/`. `src/app/dashboard/settings/page.tsx` stays thin and renders `SettingsRoot`.

| Component | Role |
|---|---|
| `SettingsRoot` | Reads `GET /api/admin/status`. Renders `SignInForm`, `ChangePasswordForm` (when the account must change its password) or `SettingsArea`. Shows the database-unavailable message when MySQL is down. Handles 401 by returning to the sign-in form. |
| `SignInForm` | Admin Username and password. Shows one generic error for every 401, and the Lockout end time in 24-hour time. Shows the instruction to run `npm run admin:create` when no account exists. Screen `SettingsSignIn`. |
| `ChangePasswordForm` | Current password and new password twice, with the policy hints. It is the only screen besides Sign out while the account must change its password. Screen `SettingsPassword`. |
| `AccountsView`, `TempPasswordDialog` | The Accounts table with dialogs to create, enable or disable, reset the password and delete. The Temporary Password appears once in `TempPasswordDialog` with a copy action and is discarded when the dialog closes. |
| `SettingsArea` | Left navigation of the 15 parts (Radix `Tabs`, vertical) plus Accounts and Audit, header with version, source, last change, the signed-in Admin Username, Change password and Sign out. Screen `Settings`. |
| `parts.ts` | Descriptor registry. Each Configuration Part has `id`, `kind: "table" or "form"`, `fields[]` (key, label, unit, input type, min, max, step, hint), and `identity` (permanent key field). The forms render from the descriptors, so one `EntityTable`, one `EntityDialog` and one `SingletonForm` serve all parts. |
| `units.ts` | Pure `displayToStored` and `storedToDisplay` per unit, for example `t` to tenths and `TTD` to cents. Property 4 covers it. |
| `ConfirmDialog` | Remove and retire confirmation with reference counts and, for call sign retirement, the list of open tickets and timers. Screen `SettingsConfirm`. |
| `AuditView` | Paged `DataTable` with the four filters. Shows old and new values using the descriptors. |
| `admin-api.ts` | Typed client for `/api/admin/*`. Sends the `X-GhostLink-CSRF` header with the token from the status or sign-in response, kept in memory only, and `baseVersion`. Maps status codes to the messages in `src/copy/terms.ts`. |

Validation messages from a 422 name `part`, `entity` and `field`, and `SingletonForm` and `EntityDialog` map them to fields with the same `firstInvalid` and focus pattern as `TicketForm`. The console header gets a `Settings` link (icon `settings`, added to the registry) and the shortcut `G` then `S` is avoided in favour of one key, `,` (comma), registered in `shortcuts.ts` and listed in `ShortcutHelp`.

Layout at 1366 by 768: header 40, footer 24, navigation column 240, form panel scrolls inside its frame. Tables use the 32 px rows of `DataTable`.

### Client: map types

- `src/ui/map/map-types.ts` (pure): `MAP_TYPES = ["STREET", "SATELLITE", "HYBRID"]`, `MAP_TYPE_STORAGE_KEY = "ghostlink_dash_map_type"`, `parseStoredMapType(raw, availability)`, `styleFileFor(type, theme)` (`style-dark.json`, `style-light.json`, `style-satellite.json`, `style-hybrid.json`), `attributionFor(type, info)`.
- `src/ui/map/map-type-store.ts`: `useSyncExternalStore` store over `localStorage`, the `storage` event and an in-tab emitter, so the Console map and the Pin Picker follow each other (Req 18.13). It also loads `GET /api/map/types` once per page and exposes `availability`.
- `src/ui/map/MapTypeControl.tsx`: `ToggleGroup` primitive with `size="compact"` and per-option `unavailable`. Placed in the existing `role="group"` control cluster in `MapView`. A polite `VisuallyHidden` live region announces `Map type: Satellite`.
- `src/ui/primitives/ToggleGroup.tsx`: option gains `unavailable?: { description: string }` and the group gains `size?: "default" or "compact"` (32 px items). An unavailable item has no `disabled` attribute. It sets `aria-disabled="true"` and `aria-describedby`, and the value change handler ignores it, so it stays in the roving focus order and screen readers can read why it is off. Radix renders a single-choice `ToggleGroup` as `role="radiogroup"` with `role="radio"` items, which meets Requirement 18.2. A test asserts the roles so a Radix change is caught.
- `MapController` gains `setMapType(type, theme)`. It replaces `setStyle(styleUrl(theme))` with a load of the style JSON for `styleUrl(type, theme)`, sets `sources.imagery.attribution` from `GET /api/map/types`, calls `setStyle` with the object, sets `container.dataset.mapType`, and re-runs `layoutLabels` when the style finishes loading. Marker DOM markers are independent of the style, so they stay in place (Req 17.7). On a style error after a switch, `onBasemap("error")` is raised, and `MapView` reverts to the previous type (Req 18.10) and reports the missing tileset (Req 18.9).
- `MAP_STYLE_FILES` in `src/design/map-style.ts` becomes `styleFile(kind, theme)`. `buildMapStyle(kind, theme)` accepts `"street"`, `"satellite"` and `"hybrid"`.

#### Styles

- **Satellite.** One raster source `imagery` with `url: "pmtiles:///tiles/trinidad-imagery.pmtiles"`, `type: "raster"`, `tileSize: 256` and `maxzoom: 14`. The committed style file holds no `attribution`, because the year differs between builds. `MapController` loads the style JSON, sets `sources.imagery.attribution` from `GET /api/map/types` and passes the object to `setStyle` (Req 16.3). One `raster` layer. The `background` layer uses the theme `bg` token. `MAP_MAX_ZOOM` stays 15, so zoom 15 scales the zoom 14 tiles (Req 15.11).
- **Hybrid.** The imagery layer, then from the vector source `basemap`: `roads` as thin lines (`line-color` the light outline token, 1 px casing in the dark outline token), `boundaries`, `places` and `water` labels. Text uses `map-label-on-imagery` with `text-halo-color` the dark outline token and `text-halo-width` 2. No fill layers, so imagery is not hidden.
- Both are theme independent files. Both are generated by `scripts/build-map-style.ts` into `public/map/` and committed, and CI regenerates them and fails on a diff, as for the street styles (Req 17.10).

#### Legibility tokens

Added to `src/design/tokens.ts` for both Dashboard themes:

| Token | Use |
|---|---|
| `marker-outline-imagery-light` | Inner marker ring and pin ring. |
| `marker-outline-imagery-dark` | Outer marker ring, hybrid casing and halo. |
| `map-label-plate` | Opaque plate behind marker labels, controls and attribution on imagery. |
| `map-label-on-imagery` | Text colour on the plate and on hybrid labels. |

`IMAGERY_LUMINANCE = { min: 0.01, max: 0.65 }` is a constant next to the tokens. It is the design assumption for the worst case imagery (dense forest and bare quarry or cloud). The Imagery Pipeline measures the 2nd and 98th percentile relative luminance of the zoom 10 tiles, stores both in the PMTiles metadata and prints a warning when a measured value falls outside the constant. The contrast test uses the constant and, when the file exists, the metadata. With a range from 0.01 to 0.65, one mid-grey ring cannot reach 3:1 against both ends with margin, which is why markers get two rings: the light ring is at least 3:1 against `min` and the dark ring at least 3:1 against `max`. Marker CSS is selected by `[data-map-type="satellite"]` and `[data-map-type="hybrid"]` on the map frame, and reads only `var(--...)` values.

`label-layout.ts` takes the plate padding as part of `labelSize`, so the greedy layout of radio-kiro avoids overlap with the plates (Req 19.5).

#### Imagery Pipeline

The pipeline runs on a maintainer's PC with internet, about once a year, and produces one file that is copied to the server. The app never fetches imagery (Req 15.4). The source is Copernicus Sentinel-2 L2A, which is free, full and open including commercial use, with the notice `Contains modified Copernicus Sentinel data <year>`.

```mermaid
flowchart LR
  A[STAC search: sentinel-2-l2a, bbox, period, cloud limit] --> B[scenes.json]
  B --> C[Windowed COG reads of B04, B03, B02, SCL into .cache/imagery]
  C --> D[Per strip: reflectance, class, tiered median]
  D --> E[Composite GeoTIFF, EPSG:32620, 10 m]
  E --> F[Fill gaps within 5 px, fixed stretch to 8-bit]
  F --> G[gdalwarp to EPSG:3857, bilinear]
  G --> H[gdal_translate to MBTiles, JPEG q85, z14]
  H --> I[gdaladdo average to z0]
  I --> J[Metadata rows, node:sqlite]
  J --> K[pmtiles convert]
  K --> L[public/tiles/trinidad-imagery.pmtiles]
```

##### Tool choice

| Option | Verdict |
|---|---|
| **Python script with `pystac-client`, `rasterio`, `numpy`, plus the GDAL command line tools and go-pmtiles, wrapped by a Node script** | **Chosen.** `rasterio` reads a window of a cloud-optimised GeoTIFF over HTTP range requests. `numpy` makes the per-pixel masked median short and explicit. GDAL does the Web Mercator warp and the MBTiles cut, which it does reliably. go-pmtiles is already the converter in `docs/basemap.md`. |
| Node only (`geotiff.js`, `sharp`) | Rejected. It needs new heavy dependencies, has no GDAL-grade reprojection, and the Web Mercator warp and tile cut would be hand-written. Reading windows from COGs and a median in JavaScript typed arrays is possible but slow and untested ground. |
| `odc-stac` or `stackstac` with `dask` | Rejected. They build a lazy time stack and a median in few lines, but the tiered Clear, Marginal and Cloudy selection needs custom code anyway, and the dask memory behaviour is harder to bound than explicit strips. |
| GDAL only (VRT and `gdal_calc`) | Rejected. A per-pixel masked median over a list of scenes is not expressible in `gdal_calc` without a long script. |

Parts and where they live:

| File | Role |
|---|---|
| `scripts/build-imagery.ts` | Node entry for `npm run map:imagery`. Checks that Python, GDAL and `pmtiles` are present, runs the Python step, `gdalwarp`, `gdal_translate` and `gdaladdo`, writes the MBTiles `metadata` rows with `node:sqlite`, runs `pmtiles convert`, checks the size, and prints size and run time. Pure helpers are in `src/server/map/imagery-metadata.ts` and are unit-tested in Vitest. |
| `scripts/imagery/build_composite.py` | STAC search, scene selection, windowed reads with cache, per-strip classification and tiered median, gap fill, fixed stretch. Writes `composite.tif` and `composite-report.json`. |
| `scripts/imagery/composite.py` | Pure numpy functions `classify(scl)`, `select_composite(values, classes)` and `stretch(reflectance)`. Tested with pytest and Hypothesis in `scripts/imagery/tests/`. |
| `scripts/imagery/requirements.txt`, `scripts/imagery/Dockerfile` | Pinned tool versions. The Dockerfile starts from an official GDAL image and installs the pinned Python packages, so the build does not depend on the PC's GDAL. The exact version numbers are taken from the package index when task 31.6 pins them, and are recorded in those files and in `docs/basemap.md`. They are not guessed in this document. |
| `src/server/map/imagery-metadata.ts` | Pure `imageryAttribution(years)`, `sensingYears(scenes)`, `buildTilesetMetadata(report, build)`, `checkTilesetSize(bytes)`. |

##### Algorithm

1. **Search.** `pystac-client` queries `https://earth-search.aws.element84.com/v1` (collection `sentinel-2-l2a`, `intersects` the bbox, `datetime` the Imagery Period, `query` `eo:cloud_cover` at most `--max-cloud`, default 40). The Copernicus Data Space Ecosystem STAC is selectable with `--stac-url`, but it needs an account for the data, so Earth Search is the default (no account). Collection `sentinel-2-c1-l2a` (the reprocessed Collection 1) is on the allowlist for a consistent processing baseline. Fewer than `--min-scenes` (5) stops the build. The IDs go to `scenes.json`, and `--scenes` rebuilds from that file with no search, which makes a rebuild repeatable.
2. **Read.** For each scene the script reads the bbox window of `red`, `green`, `blue` (B04, B03, B02, 10 m) and `scl` (20 m, nearest-resampled to the 10 m grid). The bbox lies in UTM zone 20N, so every scene shares EPSG:32620 and one 10 m grid, and no observation is resampled before the median. Reflectance is `DN * scale + offset` with the values from the STAC `raster:bands` of each item, because scenes from before and after the processing baseline change in 2022 differ by an offset of 1000 DN. A failed read is retried 3 times, then the scene is skipped and reported (Req 26.20). Windows are cached as DEFLATE GeoTIFFs in `.cache/imagery/`.
3. **Classify.** SCL values map to classes: Clear (4 vegetation, 5 not vegetated, 6 water), Marginal (2 dark area, 7 unclassified, 10 thin cirrus), Cloudy (3 cloud shadow, 8 and 9 cloud probability), Invalid (0 no data, 1 saturated or defective). The Cloudy and thin cirrus areas are dilated by 2 pixels (20 m) first, so cloud edges are not Clear.
4. **Select, per strip of 256 rows.** For each pixel and band: median of the Clear observations. With none, median of the Marginal observations. With none, the median of the Cloudy observations of the lowest rank in the order 3, 8, 9. With no valid observation, the pixel is a Residual Gap. A median of linear reflectance is robust to residual haze and to the sun-glint variation between dates, and it needs no cloud-probability band beyond SCL.
5. **Residual gaps.** `gdal_fillnodata -md 5` fills gaps from neighbours up to 5 pixels. What remains takes the fixed neutral grey (128, 128, 128 after the stretch). The report counts the share of pixels by source class (Clear, Marginal, Cloudy, Residual Gap), and the build stops above `--max-gap-percent` (default 1). Remaining cloud patches are therefore handled by falling back to the next-best pixel, and the unavoidable remainder is accepted and measured, not hidden.
6. **Stretch.** `out = round(255 * clamp(reflectance / 0.30, 0, 1) ** (1 / 2.2))`, the same constants every build, written into the metadata. Monotone and bounded (Property 26).
7. **Tile.** `gdalwarp -t_srs EPSG:3857 -r bilinear` with the target resolution of zoom 14 (about 9.55 m at the equator, 9.4 m at latitude 10.5) and the extent snapped to the tile grid. `gdal_translate -of MBTILES -co TILE_FORMAT=JPEG -co QUALITY=85` writes the zoom 14 tiles, and `gdaladdo -r average` adds zoom 13 down to 0. The script asserts `maxzoom = 14` in the result and stops otherwise.
8. **Metadata and convert.** The Node wrapper inserts the metadata rows (see below) into the MBTiles `metadata` table, then `pmtiles convert` writes the archive to a temporary path, and the wrapper renames it onto the target only after the size check and the metadata check pass.

Strips keep the peak memory under 4 GB: 20 scenes at 256 rows by about 10,600 columns as float32 need about 0.2 GB per band.

##### Metadata

`name`, `format` (`jpg`), `bounds`, `minzoom`, `maxzoom`, `attribution` (`Contains modified Copernicus Sentinel data <years>`), `licence` (`Copernicus Sentinel data, free, full and open`), `source` (STAC URL), `collection`, `period` (start and end dates), `sensing_years`, `scene_count`, `build_date`, `bytes`, `stretch` (the constants), `tool_versions`, `luminance_p02` and `luminance_p98` (relative luminance of the zoom 10 tiles). `<years>` is the sensing year, or `2024-2025` when the period spans two years, which is the year the Copernicus notice asks for.

##### Expected run time, disk and output

These are estimates from the data sizes. The maintainer measures the first build and writes the real numbers into `docs/basemap.md`.

| Item | Estimate |
|---|---|
| Window size | About 10,600 by 9,100 pixels at 10 m (96 million pixels). |
| Scenes | 10 to 25 for a period of 12 months with the 40 percent cloud limit. |
| Download | About 3 to 6 GB over HTTP range requests. At 50 Mbit/s that is 10 to 20 minutes. |
| Compute | 15 to 40 minutes for the tiered median, 5 to 10 minutes for warp and tiling. |
| Total run time | About 30 to 90 minutes. |
| Disk | `.cache/imagery/` 3 to 8 GB, composite and warped GeoTIFFs about 0.6 GB, MBTiles about the final size. Keep 15 GB free. |
| Output | About 1,900 tiles at zoom 14 and about 2,500 over all zooms. At 4 KB for sea and 25 to 45 KB for land, the file is about 45 to 70 MB, inside the 40 to 100 MB range of Requirement 15.3. |
| Rebuild | Once a year. `--scenes scenes.json` repeats a build exactly. Delete the cache to free the disk. |

`docs/basemap.md` gains a "Satellite imagery" section with the licence notice and terms (checked date), the prerequisites, the command lines, these numbers once measured, the pinned versions and the yearly rebuild steps. The notice text is `Contains modified Copernicus Sentinel data <year>`.

### Client: Pin Picker

Files in `src/ui/map/` and `src/dashboard/panels/`.

| Module | Role |
|---|---|
| `src/ui/map/pin-model.ts` (pure) | `formatCoord(n)` (fixed 6 decimals), `parseCoord(text)`, `roundCoord(n)`, `clampToBounds`, `pixelStep(key, shift)` (8 or 64 px), `movePin(lngLat, zoom, dx, dy)` using Web Mercator world size `512 * 2^zoom` (the MapLibre convention) with `unproject`/`project` pure functions, `coordLabel(lat, lon)` for the accessible name, `siteSelection(sites, code)`. |
| `src/ui/map/SitePin.tsx` | Pin marker: a crosshair-and-pin shape from the icon registry plus the visible text `Site`, two-ring outline on imagery. `role="button"`, `tabIndex=0`, `aria-label` with the coordinates, handles arrow keys, `Escape`. |
| `src/ui/map/PinPicker.tsx` | Owns a `MapController` in `mode: "picker"`, `MapTypeControl`, the live region and the `Clear pin` button. Props: `lat`, `lon` (strings from the form), `bounds`, `sites`, `onChange(lat, lon)`, `onClear`. |
| `map-controller.ts` | Gains `setPin(lngLat or null)`, `onMapClick`, `onPinDrag`, `focusPin()`, `panTo(lngLat)`, and a `mode` option. In picker mode `fitFleet` and trucks are not used, and the camera starts on the Map Bounds or the ticket coordinates. The Map click handler ignores clicks on markers and controls. `panTo` and `fitBounds` use `cameraOptions(reducedMotion)`. Drag uses MapLibre's `Marker` `draggable` option with `dragend` and a `drag` handler throttled to one call per animation frame. |
| `ticket-form-model.ts` | Gains `siteChoice` (`"CUSTOM"` or a site code) and `applySite(values, site)`, and `validateTicketForm` receives `config.map.bounds`. `TicketValidationConfig` gains `map: { bounds }`. |
| `TicketForm.tsx` | Two-column layout. Left: the existing fields in a two-column grid. Right: Site select, `PinPicker` and the pin readout. The dialog uses a new `Dialog` size `map` (token width). The latitude and longitude fields stay `NumberInput`. |
| `src/server/tickets/ticket-validation.ts` | `validateTicketInput(input, config, previous?)` checks `inBounds` after the range check, and skips the check for fields equal to `previous` (Req 20.2). The message follows object, condition, action. |

Interaction rules:

- Field to pin: a 300 ms debounce after the last edit, and on blur. When both parse and lie within bounds, `setPin` and `panTo` if the pin is outside the view.
- Pin to field: `onChange` writes `formatCoord`, which round trips with `parseCoord` (Property 12).
- Selecting a site sets the fields and `siteChoice`. Any later edit of a coordinate or the pin resets `siteChoice` to `CUSTOM`.
- The live region text is `Pin at 10.651200 deg N, 61.412300 deg W` through `coordLabel`, debounced 500 ms for keys.
- Keyboard: the map container is the focus stop `Map. Press Enter to place the pin.` When no pin exists, `Enter` or `Space` places it at the map centre (clamped to bounds). With the pin focused, arrows call `movePin`. `+` and `-` zoom through MapLibre. `Escape` focuses the latitude field.
- Out of bounds clicks are ignored and announced (Req 21.9).
- If `onBasemap("error")`, `PinPicker` shows the error strip and disables only map interaction.

Dialog height at 1366 by 768: the dialog max height is the viewport minus 2 × the `space` token for the overlay margin (720 px at 768). The budget is header 56, actions 56, form body 608. The left grid has 6 rows of 64 px plus the notes row, 448 px. The right column has Site select 64, Map Type Control 32, map 300, readout 40, gaps, about 480 px. `src/design/layout-budget.ts` gains `ticketFormBudget(viewport)` computed from tokens, and a layout test asserts that it fits at 1366 by 768. Below the needed height the dialog body scrolls inside the dialog (Req 22.4).

## Data Models

### Config tables (Drizzle, `src/server/db/schema.ts`)

All tables: InnoDB, `utf8mb4`, UTC `datetime(3)`. Singleton tables have `id tinyint unsigned primary key` and a `CHECK (id = 1)`.

| Table | Columns |
|---|---|
| `cfg_meta` | `key varchar(32) pk`, `int_value bigint`, `updated_at`. Rows `version` and `seeded`. |
| `cfg_vehicle_classes` | `name varchar(32) pk`, `kind enum('DUMP','READY_MIX')`, `nominal_tenths int`, `min_tenths int null`, `max_tenths int null` |
| `cfg_call_signs` | `call_sign varchar(8) pk`, `vehicle_class varchar(32)` (index), `nominal_tenths int null`, `retired boolean`, `retired_at datetime(3) null` |
| `cfg_sites` | `code varchar(32) pk`, `kind enum('QUARRY','PLANT','POUR_SITE')`, `name varchar(64)` unique (the default `utf8mb4_0900_ai_ci` collation makes it case-insensitive), `lat double`, `lon double` |
| `cfg_loading_sites` | `site_code varchar(32) pk`, `free_minutes int`, `rate_cents int` |
| `cfg_low_stock` | `plant_code varchar(32)`, `aggregate enum('QUARTZITE','LIMESTONE')`, `tenths int`, pk on both columns |
| `cfg_hydration` | `id`, `max_age_min int`, `warning_threshold_min int` |
| `cfg_transport` | `id`, `reachability_timeout_ms int`, `internet_send_timeout_ms int`, `backend_base_url varchar(255)`, `auto_resend_outbox boolean` |
| `cfg_beacon` | `id`, the ten beacon values of `SystemConfig.beacon` as `int` columns, in the same order |
| `cfg_tickets` | `id`, `retry_interval_sec`, `max_attempts`, `notes_max_bytes`, `fragment_size_bytes`, `max_downlink_backoff_ms`, `reassembly_timeout_sec`, `poll_interval_sec`, `max_volume_tenths` |
| `cfg_pour` | `id`, `volume_tolerance_tenths int`, `site_free_minutes int`, `site_rate_cents int` |
| `cfg_return_reasons` | `code tinyint unsigned pk`, `name varchar(32)` unique, `label varchar(32)`, `retired boolean`, `retired_at datetime(3) null` |
| `cfg_status_labels` | `status_key enum` of the eight keys `pk`, `label varchar(32)` |
| `cfg_theme` | `id`, `sunrise_local char(5)`, `sunset_local char(5)`, `to_night_below_lux int`, `to_day_above_lux int`, `theme_hold_sec int`, `driver_vibration_default boolean` |
| `cfg_server` | `id`, `radio_buffer_max_frames int`, `operational_day_offset_minutes int` |
| `cfg_map` | `id`, `west double`, `south double`, `east double`, `north double` |
| `cfg_audit` | `id bigint pk auto`, `version bigint` (the Configuration Version at the time of the entry), `part varchar(32)` (a Configuration Part, `ACCOUNT` or `AUTH`), `entity_key varchar(64)`, `action enum('CREATE','UPDATE','DELETE','RETIRE','RESTORE','SEED','AUTH')`, `actor_kind enum('ACCOUNT','SYSTEM','HOST_CLI')`, `actor_account_id bigint null` (no foreign key, so entries outlive the account), `actor_name varchar(64)` (the Admin Username, `system`, or `host-cli` with the operating system user name), `at datetime(3)`, `old_value json null`, `new_value json null`, `remote_addr varchar(45) null`. Indexes: `(version)`, `(part, entity_key)`, `(at)`, `(actor_name)`. |
| `admin_accounts` | `id bigint pk auto`, `username varchar(32)` unique (stored lowercase), `password_hash varchar(255)`, `enabled boolean`, `must_change_password boolean`, `failed_count int`, `locked_until datetime(3) null`, `last_sign_in_at datetime(3) null`, `password_changed_at datetime(3)`, `created_at datetime(3)`, `created_by varchar(64)` |
| `admin_sessions` | `id bigint pk auto`, `account_id bigint` (foreign key to `admin_accounts`, `ON DELETE CASCADE`), `token_hash char(64)` unique (SHA-256 hex), `created_at datetime(3)`, `last_seen_at datetime(3)`, `absolute_expires_at datetime(3)`. Indexes: `(account_id)`, `(last_seen_at)`, `(absolute_expires_at)`. |

Inventory and tonnage keep their own tables. `cfg_low_stock` and `cfg_loading_sites` use site codes without a foreign key to `cfg_sites`, because the `fromRows` function checks the reference and `validateConfig` reports it, which gives one message with the field name.

The `db` block is not stored. The `loadingSites` Settings Form covers the free minutes and the rate of the two quarries only.

### Type changes in `config/config-schema.ts`

```typescript
export interface MapBounds { west: number; south: number; east: number; north: number }

export interface SavedSite { name: string; lat: number; lon: number }   // key is the code

export interface SystemConfig {
  // existing blocks unchanged, plus:
  callSigns: Record<string, { vehicleClass: string; nominalTons?: number; retired?: boolean }>;
  savedSites: Record<string, SavedSite>;          // Saved Pour Sites (kind POUR_SITE)
  pour: { /* existing */ returnReasons: Array<ReturnReason & { retired?: boolean }> };
  map: { bounds: MapBounds };
}
```

`sites` stays `Record<SiteCode, ...>` for the eight Protocol Sites, so `map-model.ts`, `directions.ts` and the agent need no change. `savedSites` is separate, so the closed `SiteCode` type is not weakened. `toRows` writes both into `cfg_sites` with the `kind` column and `fromRows` splits them.

### Public config (`GET /api/config`)

```typescript
interface PublicConfig {
  version: number;
  source: "DATABASE" | "SNAPSHOT" | "SEED_FILE";
  callSigns: Record<string, { vehicleClass: string; kind: VehicleKind | null; nominalTons: number | null;
                              minTons: number | null; maxTons: number | null; retired: boolean }>;
  vehicleClasses: SystemConfig["vehicleClasses"];
  sites: SystemConfig["sites"];
  savedSites: SystemConfig["savedSites"];
  loadingSites: SystemConfig["loadingSites"];
  lowStockTons: SystemConfig["lowStockTons"];
  hydration: SystemConfig["hydration"];
  transport: SystemConfig["transport"];
  beacon: SystemConfig["beacon"];
  tickets: SystemConfig["tickets"];
  pour: { volumeToleranceM3: number; returnReasons: Array<ReturnReason & { retired: boolean }> };
  map: { bounds: MapBounds };
  operationalDayOffsetMinutes: number;
  ui: UiConfig;
}
```

`ETag` is `"v<version>"`. The Driver App's `isPublicConfig` guard accepts a body without the new blocks (an older cache) by treating them as missing and refreshing.

### Admin API shapes

```typescript
type AdminStatus = { accountsExist: boolean; authenticated: boolean; username?: string;
                     mustChangePassword?: boolean; csrfToken?: string; databaseAvailable: boolean };
type SignInBody = { username: string; password: string };
type PasswordChangeBody = { currentPassword: string; newPassword: string };
type AccountView = { username: string; enabled: boolean; mustChangePassword: boolean;
                     lockedUntil?: string; lastSignInAt?: string; createdBy: string };
type AccountCreated = { account: AccountView; temporaryPassword: string };  // returned once, never stored
type ChangeBody<T> = { baseVersion: number; value?: T };
type ChangeResult = { version: number; changed: boolean };
type Conflict = { currentVersion: number; lastActor: string; lastAt: string };
type ValidationErrors = { errors: Array<{ part: string; entity?: string; field: string; message: string }> };
type AuditQuery = { part?: string; entity?: string; actor?: string; from?: string; to?: string; cursor?: number; limit?: number };
```

No request body, query or header carries an actor name. The Actor always comes from the Admin Session (Req 11.9).

Routes: `GET /api/admin/status`, `POST` and `DELETE /api/admin/session`, `POST /api/admin/password`, `GET` and `POST /api/admin/accounts`, `PUT` and `DELETE /api/admin/accounts/{username}`, `POST /api/admin/accounts/{username}/reset-password`, `GET /api/admin/config` (parts, retired flags, reference counts, Bootstrap Settings), `POST /api/admin/config/{part}`, `PUT` and `DELETE /api/admin/config/{part}/{key}`, `POST /api/admin/config/{part}/{key}/retire` and `/restore`, `GET /api/admin/audit`.

### Browser storage

| Key | Value | Scope |
|---|---|---|
| `ghostlink_dash_map_type` | `STREET`, `SATELLITE` or `HYBRID` | Dashboard browser, shared by the map panel and the Pin Picker |
| `ghostlink_public_config` | `PublicConfig` JSON including `version` | Driver App cache (existing key) |
| cookie `ghostlink_admin` | session token, `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` on HTTPS, no expiry attribute | Settings |

### Files and environment

| Name | Purpose |
|---|---|
| `public/tiles/trinidad-imagery.pmtiles` | Satellite Tileset, git-ignored |
| `IMAGERY_TILES_PATH` | Override of the tileset path, as `TILES_PATH` is for the Vector Basemap |
| `GHOSTLINK_CONFIG_SNAPSHOT` | Override of `.cache/config-snapshot.json` |
| `.cache/imagery/` | Pipeline cache of scene windows, git-ignored through `.cache/` |
| `scripts/imagery/` | Python composite code, pinned requirements, Dockerfile and tests of the Imagery Pipeline |
| `tests/fixtures/test-config.ts` | Fixture Configuration, plus `arbConfig` |
| `src/server/config/config-seed.ts` | The only importer of the Seed File |
| `docs/config-in-database.md` | Operations guide and the radio-kiro change list (Req 24.8) |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Four redundant candidates were removed by reflection before the list below was finalized: a "keep last valid config" candidate, since it is subsumed by the invalid-candidate property once stated for an arbitrary invalid candidate following any valid one; a standalone "nominalTons and class unchanged by retire" check, since it is folded into the retire-then-restore round trip, which already implies every other field's invariance by equality; the ETag-equals-version mapping and the ESLint/static scan checks, downgraded to example or static tests as noted in the prework; and a second, overlapping bounds candidate, merged into one ticket-service property that covers both the plain range rule and the Map Bounds rule together.

### Property 1: Configuration storage round trip

For any valid `SystemConfig`, converting it with `toRows` and then back with `fromRows` produces a configuration equivalent to the original (after tenths/cents rounding already implied by the schema).

**Validates: Requirements 1.9**

### Property 2: Invalid candidate never replaces a valid active configuration

For any valid configuration `A` and any configuration `B` that fails `validateConfig`, if the provider is active on `A` and `activate(B)` is attempted, the provider remains active on `A` and reports the failure.

**Validates: Requirements 3.3**

### Property 3: Concurrent changes at the same base version: exactly one succeeds

For any configuration at version `V` and any two distinct changes both submitted with `baseVersion = V`, applying them in either order through `ConfigService.change` results in exactly one success (version becomes `V+1`) and one conflict (HTTP 409) naming the version that did succeed.

**Validates: Requirements 4.6, 4.7**

### Property 4: A no-op change writes no audit entry and does not advance the version

For any active configuration and any change whose value is equal (after unit conversion) to the current value of the targeted field, `applyChange` reports `changed: false`, produces zero audit entries, and the version is unchanged after the change commits.

**Validates: Requirements 4.8**

### Property 5: Call sign validation agrees with the frame encoder

For any string, `isValidCallSign(s)` is `true` if and only if `encodeFrame` accepts `s` as a `callSign` without throwing a call-sign range error.

**Validates: Requirements 5.1, 5.2**

### Property 6: Retiring then restoring a call sign or return reason is a round trip

For any call sign or Return Reason entry, retiring it and then restoring it produces an entry equal to the original, and at every point in between every field other than the Retired flag and the retirement time is unchanged.

**Validates: Requirements 5.7, 5.9, 7.3**

### Property 7: Protocol Site identity is immutable

For any of the eight Protocol Sites and any attempted change to its `code` or `kind`, or any attempted removal, the Admin API rejects the change and the stored Protocol Site is unchanged.

**Validates: Requirements 6.2, 6.3**

### Property 8: Saved Pour Site codes and names are unique

For any Sites Config Table state and any new Saved Pour Site whose code matches an existing code, or whose name matches an existing site's name without regard to case, the add is rejected and the table is unchanged.

**Validates: Requirements 6.4, 6.5**

### Property 9: Password policy predicate

For any string `p` and any Admin Username `u`, `validatePasswordPolicy(p, u)` accepts `p` if and only if the NFKC-normalised length of `p` is 10 through 128, the lowercase form of `p` is not on the Common Password List, and `p` differs from `u` when compared without case.

**Validates: Requirements 8.6, 8.8, 8.20**

### Property 10: Password hash round trip

For any password accepted by the Password Policy, `verifyPassword(p, hashPassword(p))` is `true`, and for any second accepted password that differs from the first, `verifyPassword(second, hashPassword(first))` is `false`. For any stored hash whose cost parameters are weaker than the current parameters, `needsRehash` is `true`, and for a hash made with the current parameters it is `false`.

**Validates: Requirements 8.9, 8.10, 8.11**

### Property 11: Lockout is per account, starts on the fifth consecutive failure and clears on success

For any interleaved sequence of sign-in outcomes for two Admin Accounts A and B, the Lockout of A begins exactly when A has had five consecutive failures with no intervening success, any success of A resets the failure count of A to zero, and the state of B is unchanged by any outcome of A.

**Validates: Requirements 9.16, 9.17, 9.19, 9.20**

### Property 12: Session validity is a pure function of time and account state

For any session creation time, last activity time, current time and account enabled flag, `evaluateSession` returns `valid` if and only if the current time is less than 15 minutes after the last activity time, less than 8 hours after the creation time, and the account is enabled, and otherwise returns the first violated condition.

**Validates: Requirements 9.6, 9.7, 9.23**

### Property 13: Audit entries reconstruct prior field values

For any sequence of committed changes to one entity, replaying the Configuration Audit Entries of those changes in order, starting from the first entry's old value, reconstructs the value of the field before each change and ends at the final current value.

**Validates: Requirements 11.1, 11.8**

### Property 14: No secret appears in an audit entry

For any change, including an account creation, reset, password change and sign-in, the JSON of the old and new values recorded in its Configuration Audit Entry contains no key matching the credential key pattern of `config/config-schema.ts`, and contains no value equal to a submitted password, a Temporary Password, a password hash or a session token.

**Validates: Requirements 11.4, 8.12, 25.16**

### Property 15: Coordinate acceptance equals the combined bounds rule

For any latitude and longitude pair, the Ticket Service accepts the pair for a new ticket if and only if the latitude is within −90 through 90, the longitude is within −180 through 180, and the pair lies within the active Map Bounds.

**Validates: Requirements 20.1, 20.7, 24.4**

### Property 16: Unchanged coordinates on an update skip the bounds check

For any stored Delivery Ticket and any update whose `siteLat` and `siteLon` equal the stored revision's values exactly, validation reports no bounds error for those fields, regardless of the current Map Bounds.

**Validates: Requirements 20.2**

### Property 17: Config client version never regresses

For any sequence of fetch outcomes (success with a version, or failure) applied to the config store reducer, the version held by the store is non-decreasing, and after any failure the store still holds the last successfully loaded configuration.

**Validates: Requirements 13.5, 13.6**

### Property 18: Stored map type resolves to a valid, available type

For any raw stored value and any availability flags for `SATELLITE` and `HYBRID`, `parseStoredMapType` returns `STREET` if the raw value is not one of the three Map Types or names a Map Type that is unavailable, and otherwise returns the raw value.

**Validates: Requirements 18.6, 18.7, 18.8**

### Property 19: Pin movement is clamped to the Map Bounds

For any pin position within the Map Bounds, any zoom level, and any sequence of arrow-key moves (with or without Shift), the resulting position stays within the Map Bounds, and each unclamped step changes the screen position by exactly 8 or 64 pixels in the pressed direction.

**Validates: Requirements 21.5**

### Property 20: A click or tap outside the Map Bounds leaves the pin unchanged

For any current pin state (placed or absent) and any point outside the Map Bounds, attempting to place the pin at that point returns "rejected" and leaves the pin state and the coordinate fields unchanged.

**Validates: Requirements 21.9**

### Property 21: Pin coordinate round trip

For any latitude within −90 through 90 and longitude within −180 through 180, parsing the text produced by `formatCoord` for that pair returns the pair rounded to 6 decimal places.

**Validates: Requirements 21.17**

### Property 22: Username validation predicate

For any string `s`, `validateUsername(s)` accepts `s` if and only if the lowercase form of `s` matches `^[a-z0-9][a-z0-9._-]{2,31}$` and is not `system` or `host-cli`. For any accepted `s`, `normaliseUsername` is idempotent, and any string that differs from `s` only in letter case normalises to the same value.

**Validates: Requirements 8.2, 8.3, 8.4, 8.21**

### Property 23: At least one enabled administrator always remains

For any account list with at least one enabled account and any sequence of create, enable, disable and delete requests applied through `planAccountChange`, the resulting list has at least one enabled account after every request, and a refused request leaves the list unchanged.

**Validates: Requirements 25.8, 25.9, 25.18**

### Property 24: Account changes revoke sessions

For any sequence of sign-ins, disables, enables, deletes, password resets and own password changes applied to the account service over the in-memory repository, after each request no valid Admin Session exists for an account that is disabled, deleted or has just had its password reset, and after an own password change the only valid session of that account is the session that made the change.

**Validates: Requirements 9.10, 9.11, 25.5, 25.6, 25.19**

### Property 25: Composite selection ignores observation order and prefers clear observations

For any list of observations of one pixel, each with band values and a class (Clear, Marginal, Cloudy with rank 3, 8 or 9, or Invalid), `select_composite` returns the same result for every permutation of the list. The result is the median of the Clear observations when at least one exists, otherwise the median of the Marginal observations, otherwise the median of the Cloudy observations of the lowest rank, and a Residual Gap when every observation is Invalid.

**Validates: Requirements 26.8, 26.10, 26.11, 26.22**

### Property 26: Colour stretch is monotonic and bounded

For any two reflectance values `a` and `b` with `a` at most `b`, `stretch(a)` is an integer from 0 through 255 and `stretch(a)` is at most `stretch(b)`.

**Validates: Requirements 26.13, 26.23**

## Error Handling

- **Validation errors (422).** Every path that can produce an invalid candidate configuration or ticket funnels through `validateConfig` or `validateTicketInput`. The Admin API and the Ticket Service return the same `{part/field, message}` shape; the message always names the field, the allowed range or set, and the action (`config/config-schema.ts` pattern, extended, not duplicated).
- **Version conflicts (409).** `ConfigService.change` locks `cfg_meta` with `SELECT ... FOR UPDATE` inside the transaction, so a conflict is detected before any row is written. The response carries the current version and the last actor so the Settings Area can offer "reload and reapply" rather than a bare error.
- **Reference conflicts (409).** `checkReferences` runs inside the same transaction as the write, after validation and before the delete, so a reference created between the read and the write still blocks the delete (no race window for correctness, only for a slightly stale reference count shown to the user before confirming).
- **MySQL unavailable.** `ConfigService` methods that need MySQL return a typed `DatabaseUnavailable` result; HTTP handlers map it to 503. `ConfigProvider.get()` never throws for this reason: it keeps serving the last activated configuration, per Requirement 3.6. The Settings Area polls `/api/admin/status` and shows the read-only banner.
- **Imagery pipeline failure.** The pipeline writes its output to a temporary path and renames it onto the target only after the size check and the metadata check pass, so a failed build never replaces a working tileset. Too few scenes, a residual gap above the limit, a missing tool or an oversize file stops with a non-zero status and a message that states the cause and the action.
- **Lockout persistence.** The failure count and the Lockout end time are columns of `admin_accounts`, read and written inside the sign-in transaction with a row lock on the account, so two concurrent attempts during the fifth failure cannot both slip through. Anyone who knows a username can lock that account for 15 minutes. Other accounts, the Host Command and a reset by another administrator (which clears the Lockout) stay available.
- **Snapshot write failure.** `writeSnapshot` writes to a temp file in the same directory and renames over the target; a failure (full disk, permissions) is caught, logged to `event_log` as `CONFIG_SNAPSHOT_FAILED`, and does not affect the active in-memory configuration.
- **Seeding failure or crash mid-seed.** Seeding runs in one transaction with the `cfg_meta.seeded` row written last; a crash before commit leaves no seeded marker, so the next connection retries seeding from a clean slate (Requirement 1.7). `validateConfig` runs on the Seed File before the transaction opens, so a bad Seed File never partially seeds.
- **Satellite tileset missing or corrupt.** `readSatelliteInfo` catches a missing file, a short read, and a bad magic number or version byte, and reports `available: false` with a reason instead of throwing. `MapTypeControl` reads this once per status poll (5 s cache) rather than per render.
- **Style load failure after a Map Type switch.** `MapController` treats a style `error` event the same way it already treats a missing basemap: it reports `onBasemap("error")`. `MapView`/`PinPicker` catch this specifically after a type switch and revert `MapTypeControl`'s selection to the previous type, so the control and the rendered map cannot disagree.
- **Pin Picker basemap failure.** The form's coordinate fields and Site select are never disabled by a map failure; only the picker's own interactive surface shows the error strip, so a dispatcher can still complete a ticket by typing coordinates (Requirement 22.5).
- **Admin session and CSRF.** A request without a valid session is 401 before any other check runs. A valid session with a missing or wrong CSRF Token, or a different `Origin`, is 403. A session whose account must change its password gets 403 `PASSWORD_CHANGE_REQUIRED` on every route except status, sign-out and password change. This order stops a 403 from revealing whether a cookie is otherwise valid. Sign-in returns the same 401 for an unknown username, a disabled account and a wrong password, and runs a hash of equal cost in each case.
- **Driver App offline config refresh.** A failed `GET /api/config` (used by `refreshPublicConfig`) leaves the cached configuration and version in place; the Driver App retries on the next reconnect or ticket-stream `config` event rather than blocking the UI.

## Testing Strategy

**Unit and integration tests** (Vitest, `tests/<area>/*.test.ts`):

- `tests/config/config-rows.test.ts` — example tests for `toRows`/`fromRows` edge cases (empty `savedSites`, a retired call sign, boundary tenths values).
- `tests/config/config-seed.test.ts` — seeding an empty in-memory repo from the Fixture-equivalent Seed File writes every part exactly once; reads the Seed File (the only test allowed to).
- `tests/config/config-service.test.ts` — integration-style tests against `memory-config-repo.ts` for the full change pipeline: conflict, reference block, retire-then-list, seeding idempotency.
- `tests/config/mysql-config.test.ts` — gated by `MYSQL_TEST_URL`, skipped otherwise; exercises the Drizzle repo against a throwaway database for the migration and the transaction behavior.
- `tests/server/admin-handlers.test.ts` — status codes (400/401/403/409/422/429/503), `Cache-Control: no-store`, the 64 KB body cap, CSRF header/origin check.
- `tests/server/admin-accounts.test.ts` â€” account creation with a Temporary Password returned once, disable, enable, reset, delete, the last-administrator 409, the forced-change gate, sessions kept by a new service instance on the same repository, and the audit Actor taken from the session.
- `tests/server/host-commands.test.ts` â€” `admin:create` and `admin:reset-password` with injected prompts, and the refusal of a `--password` argument.
- `tests/server/imagery-metadata.test.ts` and `tests/scripts/build-imagery.test.ts` â€” attribution years, size gate, metadata keys, and the command plan of the wrapper.
- `scripts/imagery/tests/` â€” pytest and Hypothesis for the compositing functions (Properties 25 and 26) and for the build script with a stubbed STAC client and tiny synthetic rasters, run with `npm run map:imagery:test`. Hypothesis is used here only because `fast-check` cannot run Python code. The Python tests are not part of `npm test` or CI.
- `tests/dashboard/config-store.test.ts` — example tests for store loading/error/retry sequencing (the property test in Property 17 covers the general reducer behavior; these cover the fetch/timer wiring).
- `tests/ui/map-types.test.ts` — one example per (type, theme) combination asserting the generated style JSON has the expected source/layers (snapshot-style, as decided in the prework: small fixed input space).
- `tests/design/contrast.test.ts` — extended with the imagery token pairs against `IMAGERY_LUMINANCE.min`/`.max` in both Dashboard themes.
- `tests/design/no-live-config.test.ts` — static scan asserting no disallowed file imports `config/system-config`.
- `tests/e2e/dashboard/settings.spec.ts`, `tests/e2e/dashboard/map-types.spec.ts`, `tests/e2e/dashboard/ticket-pin.spec.ts` — Playwright with axe-core in both Dashboard themes, visual regression baselines, and a request-blocking assertion that no request leaves the GhostLink origin.
- `tests/e2e/dashboard/ticket-pin-layout.spec.ts` — layout check at 1366×768 and 1920×1080 for the ticket dialog with the Pin Picker.

**Property-based tests** (fast-check, Vitest, minimum 100 runs, tag `Feature: ghostlink-admin-maps, Property N: <title>`): one test per property above, placed next to the pure module it exercises (`tests/server/config-rows.property.test.ts`, `tests/server/config-changes.property.test.ts`, `tests/protocol/call-sign.property.test.ts`, `tests/server/call-sign-retire.property.test.ts`, `tests/server/sites-uniqueness.property.test.ts`, `tests/server/password-policy.property.test.ts`, `tests/server/lockout.property.test.ts`, `tests/server/session-store.property.test.ts`, `tests/server/audit-reconstruction.property.test.ts`, `tests/server/audit-no-credentials.property.test.ts`, `tests/server/ticket-bounds.property.test.ts`, `tests/dashboard/config-store.property.test.ts`, `tests/ui/map-type-store.property.test.ts`, `tests/ui/pin-model.property.test.ts` for Properties 19, 20 and 21, `tests/server/username.property.test.ts`, `tests/server/last-admin.property.test.ts` and `tests/server/session-revocation.property.test.ts` for Properties 22, 23 and 24). Properties 25 and 26 run in `scripts/imagery/tests/`. `hashPassword` takes the scrypt cost as a parameter, and the tests of Properties 10 and 24 pass N=16 to keep 100 iterations fast. Production code uses N=131072, and the cost is read back from the stored string.

A `tests/fixtures/test-config.ts` fixture (Requirement 14) backs every test above that needs a full `SystemConfig`, together with `arbConfig` (a fast-check arbitrary) for Property 1, 2 and 3, which need many distinct valid configurations rather than one fixed one.
