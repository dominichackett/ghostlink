# Requirements Document

## Introduction

This spec extends RadioKiro (GhostLink), specified in `.kiro/specs/radio-kiro/`, with three features.

1. **Database configuration with an admin Settings area.** The System Configuration moves from `config/system-config.ts` into MySQL, one table (or small group of tables) per configuration part. A Settings area in the Dispatch Dashboard lets an administrator add, edit and remove entries. Every change is validated with the rules of `config/config-schema.ts`, applied without a restart through the existing atomic swap with keep-last-valid behaviour, and audited with the operator, the time, and the old and new values. Settings is protected by an admin PIN or password stored only as a salted hash. `config/system-config.ts` stays as the initial seed. Every Dashboard and Driver App module that imports the file at build time (`fleet-state.ts`, `MapPanel.tsx`, `inventory-model.ts`, `tonnage-model.ts`, `volume-model.ts`, `src/copy/terms.ts`, `src/app/layout.tsx`) reads the configuration at runtime instead, and updates live when an administrator changes it.
2. **Map types.** The Dashboard map gets a control to switch between street, satellite and hybrid views. Satellite imagery is a self-hosted open tileset of Trinidad and Tobago built from Sentinel-2 cloudless data and served like `public/tiles/trinidad.pmtiles`.
3. **Pin drop on the ticket form.** The create and edit Delivery Ticket form gets a map picker that sets the site latitude and longitude by click, tap, drag or keyboard, and stays in step with the coordinate fields.

Behaviour that changes in radio-kiro is listed in Requirement 24. Requirement numbers prefixed "radio-kiro" refer to `.kiro/specs/radio-kiro/requirements.md`. The terms of the radio-kiro Glossary keep their meaning here.

## Glossary

- **Configuration Part**: One named section of the System Configuration with its own editing rules. The parts are Vehicle Classes, Call Signs, Sites, Loading Sites, Low Stock Thresholds, Hydration, Transport, Beacon, Tickets, Pour, Return Reasons, Status Labels, Theme, Server and Map.
- **Configuration Store**: The MySQL tables that hold the Configuration Parts, one table or one small group of tables per Configuration Part, plus the `cfg_meta` table.
- **Config Table**: One table of the Configuration Store, named `cfg_` followed by the Configuration Part.
- **Seed File**: `config/system-config.ts`, the typed initial configuration.
- **Bootstrap Settings**: The `db` block of the System Configuration (pool size and connection retry settings). The server needs these values before MySQL is reachable, so they stay in the Seed File.
- **Configuration Version**: An integer in `cfg_meta` that starts at 1 when the Configuration Store is seeded and increases by 1 with every committed change.
- **Config Provider**: The server module `src/server/config-provider.ts` that holds the active validated configuration and swaps it atomically.
- **Last Known Configuration Snapshot**: A JSON file, written by the Config Provider after every successful load or commit, that holds the Configuration Version and the validated configuration without credentials.
- **Config Source**: One of `DATABASE`, `SNAPSHOT` or `SEED_FILE`, the origin of the active configuration.
- **Config Client**: The browser module that loads the public configuration from `GET /api/config`, holds it for the Dispatch Dashboard or the Driver App, and replaces it when the Configuration Version changes.
- **Protocol Site**: One of the eight sites that Frame Protocol v0x02 identifies by a fixed numeric code: `TAPANA_QTZ`, `MARACAS_LMS`, `BLOCK_PLANT` and `CONCRETE_PLANT_1` through `CONCRETE_PLANT_5`.
- **Saved Pour Site**: A named, reusable customer pour location with coordinates, stored in the Sites Config Table without a protocol code.
- **Retired**: The state of a call sign or return reason that stays in the configuration so that history resolves, and is not offered for new use.
- **Map Bounds**: The rectangle (west, south, east, north in decimal degrees) in the Map Configuration Part inside which site coordinates are accepted.
- **Admin API**: The REST endpoints under `/api/admin/` that read and change the configuration and manage the Admin Credential.
- **Admin Credential**: The PIN or password that unlocks the Settings Area, stored as a salted hash in the `admin_credential` table.
- **Setup Code**: A one-time code, shown only on the server console, that authorises setting the first Admin Credential from the browser.
- **Operator Name**: The name, 1 to 64 characters, that an administrator enters when unlocking Settings and that identifies the author of each change in the audit trail.
- **Admin Session**: The server-side session created by a successful unlock and referenced by an HTTP-only cookie.
- **Lockout**: The state in which the Admin API rejects unlock attempts for a fixed period after repeated failures.
- **Settings Area**: The Dispatch Dashboard screens at `/dashboard/settings` for viewing and editing the Configuration Parts.
- **Settings Form**: The form or table with row dialogs of the Settings Area that edits one Configuration Part.
- **Configuration Audit Entry**: An append-only row in `cfg_audit` that records the Configuration Version, Configuration Part, entity key, action, Operator Name, UTC time, and old and new values of one change.
- **Fixture Configuration**: The typed configuration in `tests/fixtures/test-config.ts` that tests use instead of the Seed File.
- **Map Type**: One of `STREET`, `SATELLITE` or `HYBRID`.
- **Street Style**: The vector style generated from tokens for the active Dashboard theme (`style-dark.json` or `style-light.json`).
- **Satellite Tileset**: The raster PMTiles file `public/tiles/trinidad-satellite.pmtiles` of Sentinel-2 cloudless imagery of Trinidad and Tobago.
- **Satellite Style**: The map style that draws only the Satellite Tileset.
- **Hybrid Style**: The map style that draws the Satellite Tileset with road, boundary and place label layers from the Vector Basemap on top.
- **Imagery Attribution**: The credit text that the licence of the Satellite Tileset requires on the map.
- **Map Type Control**: The control group on the map that selects the Map Type.
- **Pin Picker**: The map in the Delivery Ticket form that sets the site latitude and longitude.
- **Site Pin**: The marker on the Pin Picker that shows the chosen site position.

## Requirements

### Requirement 1: Configuration Tables and Seeding

**User Story:** As a fleet administrator, I want each part of the configuration stored in its own database table, seeded once from the current file, so that the database becomes the single source of truth without losing today's settings.

#### Acceptance Criteria

1. THE Database Layer SHALL store the Configuration Parts in the Config Tables `cfg_vehicle_classes`, `cfg_call_signs`, `cfg_sites`, `cfg_loading_sites`, `cfg_low_stock`, `cfg_hydration`, `cfg_transport`, `cfg_beacon`, `cfg_tickets`, `cfg_pour`, `cfg_return_reasons`, `cfg_status_labels`, `cfg_theme`, `cfg_server` and `cfg_map`, and SHALL store the Configuration Version and the seeded marker in `cfg_meta`.
2. THE Database Layer SHALL store tonnage and volume values as integer tenths and demurrage rates as integer cents of TTD, consistent with the radio-kiro storage rules.
3. THE Database Layer SHALL create the Config Tables, `cfg_audit`, `admin_credential` and `admin_auth_state` through a new `drizzle-kit` Migration, and SHALL leave every applied Migration unchanged.
4. THE Database Layer SHALL create the new tables with the InnoDB storage engine, the `utf8mb4` character set, and UTC `DATETIME(3)` timestamps.
5. WHEN the Database Layer connects to MySQL and `cfg_meta` has no seeded marker, THE Configuration Store SHALL insert every Configuration Part from the Seed File, one Configuration Audit Entry with the operator `system`, the seeded marker and Configuration Version 1 within a single transaction.
6. IF the Seed File fails validation, THEN THE Configuration Store SHALL insert no row and SHALL record a `CONFIG_SEED_FAILED` entry in `event_log` with the validation errors.
7. IF the seeding transaction fails, THEN THE Configuration Store SHALL roll back every row of the transaction and SHALL retry the seeding at the next successful connection.
8. WHILE the seeded marker is set, THE Configuration Store SHALL be the source of truth for every Configuration Part, and THE Config Provider SHALL ignore later edits to the Seed File for every Configuration Part except the Bootstrap Settings.
9. FOR ALL valid System Configurations, writing the configuration to the Config Tables and then assembling the configuration from the Config Tables SHALL produce an equivalent configuration (round-trip property).

### Requirement 2: Bootstrap Settings and Restart-Only Values

**User Story:** As a fleet administrator, I want the settings the server needs before MySQL is reachable to stay in a file, so that the server can always start.

#### Acceptance Criteria

1. THE Config Provider SHALL read the Bootstrap Settings from the Seed File at every server start, and SHALL size the Connection Pool and schedule connection retries from those values.
2. THE Database Layer SHALL read the MySQL host, port, user and password from environment variables only, as in radio-kiro Requirement 14 criterion 10.
3. THE Settings Area SHALL display the Bootstrap Settings as read-only values with the text that a change requires an edit of `config/system-config.ts` and a server restart.
4. THE Config Provider SHALL read `server.radioBufferMaxFrames` once when the Radio Frame Buffer is built, and THE Settings Area SHALL state next to that field that a saved change applies after the next server restart.
5. THE Config Provider SHALL stop watching the Seed File for changes once the Configuration Store is seeded.
6. THE validation of the System Configuration SHALL reject the key names `pin`, `adminPin`, `setupCode` and `salt` in addition to the credential key names that `config/config-schema.ts` rejects today.

### Requirement 3: Runtime Config Provider and Database Outage

**User Story:** As a fleet administrator, I want configuration changes to apply immediately and the server to keep working when MySQL is down, so that dispatch never stops because of a settings change or a database outage.

#### Acceptance Criteria

1. WHEN the Database Layer connects to MySQL, THE Config Provider SHALL assemble the configuration from the Config Tables, validate the configuration, and replace the active configuration in one atomic swap.
2. WHEN a change to the Configuration Store commits, THE Config Provider SHALL validate the assembled configuration, replace the active configuration in one atomic swap, and record the new Configuration Version.
3. IF the configuration assembled from the Config Tables fails validation, THEN THE Config Provider SHALL keep the previous valid configuration active, SHALL record a `CONFIG_RELOAD_FAILED` entry in `event_log` with the errors, and SHALL report the failure to the Settings Area.
4. WHEN the server starts and MySQL is unavailable, THE Config Provider SHALL activate the Last Known Configuration Snapshot, and SHALL activate the Seed File configuration IF the snapshot is missing or fails validation.
5. WHEN the Config Provider activates a configuration, THE Config Provider SHALL record the Config Source in `event_log`.
6. WHILE MySQL is unavailable, THE Dispatch Dashboard server SHALL accept connections, serve `GET /api/config` and the Sync Server, and process frames with the active configuration, as in radio-kiro Requirement 14 criterion 15.
7. WHEN the active configuration changes, THE Config Provider SHALL write the Last Known Configuration Snapshot by writing a temporary file and renaming the file over the previous snapshot.
8. WHEN the Kiro Crew Agent processes one frame, THE Kiro Crew Agent SHALL apply a single Configuration Version to every rule of that frame.
9. WHEN the Configuration Version changes, THE Kiro Crew Agent SHALL apply the new values to every dispatch event processed after the change without a server restart.
10. THE Health Endpoint SHALL report the Config Source and the Configuration Version in addition to the fields of radio-kiro Requirement 20.
11. IF MySQL becomes unavailable after the server started, THEN THE Config Provider SHALL keep the active configuration.
12. WHEN a change to Hydration, Loading Sites, Low Stock Thresholds or Pour values commits, THE Kiro Crew Agent SHALL apply the new values to events processed afterwards and SHALL leave stored hydration timers, demurrage events and alerts unchanged.

### Requirement 4: Validation of Configuration Changes

**User Story:** As a fleet administrator, I want every change checked with the same rules as the configuration file, so that a typo in Settings can never break the running system.

#### Acceptance Criteria

1. WHEN the Admin API receives a change, THE Admin API SHALL build the candidate configuration from the active configuration plus the change and SHALL validate the candidate with `validateConfig` of `config/config-schema.ts`.
2. THE Settings Area and THE Admin API SHALL use the single implementation of `validateConfig`, with no second copy of the rules.
3. IF the candidate configuration is invalid, THEN THE Admin API SHALL return HTTP status 422 with one message per error that names the Configuration Part, the entity and the field, and SHALL write no row.
4. THE Admin API SHALL write the changed rows, the Configuration Audit Entries and the new Configuration Version within a single MySQL transaction.
5. IF any write within that transaction fails, THEN THE Admin API SHALL roll back the transaction and SHALL leave the active configuration unchanged.
6. THE Admin API SHALL require every change to carry the Configuration Version on which the change is based.
7. IF the base Configuration Version differs from the current Configuration Version, THEN THE Admin API SHALL return HTTP status 409 with the current version, the Operator Name of the latest change and the time of the latest change, and SHALL write no row.
8. WHEN a change sets values equal to the current values, THE Admin API SHALL return HTTP status 200, SHALL not increase the Configuration Version and SHALL write no Configuration Audit Entry.
9. THE `validateConfig` function SHALL validate each site name (1 to 64 characters), each site latitude (−90 through 90) and longitude (−180 through 180), the Map Bounds (west below east, south below north), each Saved Pour Site code (1 to 32 characters of `A-Z`, `0-9` and `_`) and each Return Reason label (1 to 32 characters), in addition to the rules it enforces today.
10. THE `validateConfig` function SHALL reject a tonnage or volume value that is not a multiple of 0.1 and a demurrage rate that is not a multiple of 0.01 TTD, because the Configuration Store holds integer tenths and integer cents.
11. WHEN a change fails validation, THE Config Provider SHALL record a `CONFIG_CHANGE_REJECTED` entry in `event_log` with the Operator Name and the errors.

### Requirement 5: Call Signs

**User Story:** As a fleet administrator, I want to add, edit and retire call signs safely, so that trucks can be provisioned without a deployment and history stays intact.

#### Acceptance Criteria

1. THE validation of a call sign SHALL accept a string of 1 to 8 characters, where 8 is `CALL_SIGN_LEN` of `src/protocol/constants.ts`, containing only the uppercase letters `A-Z`, the digits `0-9` and the hyphen.
2. THE System Configuration validation and the Frame Protocol encoder SHALL use one exported call sign pattern from `src/protocol/`, so that a call sign accepted by Settings is a call sign the encoder accepts.
3. WHEN an administrator types lowercase letters in the call sign field, THE Settings Form SHALL convert the letters to uppercase before validation.
4. IF a call sign sent to the Admin API contains a character outside the allowed set or exceeds 8 characters, THEN THE Admin API SHALL return HTTP status 422 naming the call sign field and the allowed set.
5. IF a call sign names a vehicle class that does not exist, THEN THE Admin API SHALL return HTTP status 422 naming the vehicle class field.
6. THE Settings Form SHALL treat the call sign as the permanent key of the entry and SHALL offer no rename.
7. WHEN an administrator retires a call sign, THE Admin API SHALL set the Retired flag and the retirement time, and SHALL keep the call sign in the configuration returned by `GET /api/config` with the Retired flag set.
8. WHILE a call sign is Retired, THE Driver App SHALL omit the call sign from the call sign list, THE Dispatch Dashboard SHALL omit the call sign from the ticket target list, and THE Kiro Crew Agent SHALL continue to process frames from the call sign with the vehicle class stored for the call sign.
9. WHEN an administrator restores a Retired call sign, THE Admin API SHALL clear the Retired flag.
10. WHEN an administrator retires a call sign that has a Delivery Ticket in the Ticket Status `CREATED`, `SENT`, `ACKNOWLEDGED` or `ARRIVED/POURING`, or an active hydration timer, THE Settings Form SHALL list those tickets and timers and SHALL require an explicit confirmation before the change is sent.
11. WHEN an administrator deletes a call sign, THE Admin API SHALL delete the entry only IF no row of `frames`, `trucks`, `positions`, `tonnage_log`, `tickets`, `pour_records`, `hydration_timers` or `alerts` references the call sign.
12. IF a call sign to delete is referenced, THEN THE Admin API SHALL return HTTP status 409 with the number of references per table and SHALL state that Retire is available.
13. IF a call sign has an open load or a Delivery Ticket that is not `COMPLETED` or `CANCELLED`, THEN THE Admin API SHALL reject a change of the vehicle class of the call sign with HTTP status 409 naming the open load or ticket.

### Requirement 6: Sites and Saved Pour Sites

**User Story:** As a fleet administrator, I want to correct site coordinates and keep a list of regular customer pour sites, so that maps and tickets use accurate locations.

#### Acceptance Criteria

1. THE Settings Form for Sites SHALL list the eight Protocol Sites and the Saved Pour Sites, each with a code, a type (`QUARRY`, `PLANT` or `POUR_SITE`), a name, a latitude and a longitude.
2. THE Admin API SHALL allow an edit of the name, latitude and longitude of a Protocol Site and SHALL reject an edit of the code or type of a Protocol Site, because Frame Protocol v0x02 assigns the numeric code of each Protocol Site.
3. THE Admin API SHALL reject the removal of a Protocol Site with HTTP status 409 stating that Frame Protocol v0x02 fixes the eight Protocol Sites.
4. WHEN an administrator adds a Saved Pour Site, THE Admin API SHALL store the code, name, latitude and longitude of the site, and SHALL reject a code that already exists in the Sites Config Table.
5. THE Admin API SHALL reject a site name that equals the name of another site when compared without case.
6. WHEN an administrator removes a Saved Pour Site, THE Admin API SHALL delete the row, because each Delivery Ticket stores its own copy of the job site name and coordinates.
7. WHEN an administrator edits or removes a Saved Pour Site, THE Dispatch Dashboard SHALL leave every stored Delivery Ticket unchanged.
8. WHEN an administrator edits the name or the coordinates of a Protocol Site, THE Kiro Crew Agent and THE Dispatch Dashboard SHALL use the new values for events and displays after the change, and THE Database Layer SHALL leave stored demurrage events and tonnage log entries unchanged.
9. THE Admin API SHALL reject site coordinates outside the Map Bounds with HTTP status 422 naming the latitude or longitude field.
10. THE Settings Area SHALL show in the Sites Settings Form that a new quarry or plant needs a change to Frame Protocol v0x02 and cannot be added in Settings.

### Requirement 7: Other Configuration Parts

**User Story:** As a fleet administrator, I want a form for every other part of the configuration with clear editing rules, so that operational parameters change without code changes.

#### Acceptance Criteria

1. THE Settings Form for Vehicle Classes SHALL allow adding a class and editing the nominal tonnage, minimum tonnage and maximum tonnage of a class, and SHALL treat the class name as the permanent key.
2. IF a Vehicle Class is referenced by a call sign, THEN THE Admin API SHALL reject the removal of the class and a change of the kind (`DUMP` or `READY_MIX`) of the class with HTTP status 409 naming the referencing call signs.
3. THE Settings Form for Return Reasons SHALL allow adding a reason with a code from `0x01` through `0xFF`, editing the name and label, and retiring and restoring a reason, and SHALL treat the code as the permanent key.
4. WHILE a Return Reason is Retired, THE Driver App and THE Dispatch Dashboard SHALL omit the reason from selection lists and SHALL continue to show the label of the reason for stored Pour Records, Returned Concrete Records and Volume Audit Entries.
5. WHEN an administrator deletes a Return Reason, THE Admin API SHALL delete the reason only IF no row of `pour_records`, `returned_concrete` or `volume_audit` references the code, and SHALL otherwise return HTTP status 409 stating that Retire is available.
6. THE Settings Area SHALL provide an edit form for each of Loading Sites (free minutes and demurrage rate per quarry), Low Stock Thresholds (per plant and aggregate), Hydration, Transport, Beacon, Tickets, Pour, Status Labels, Theme, Server and Map, with one field per value of the configuration block.
7. THE Settings Form SHALL show the unit of each value (`min`, `t`, `m³`, `TTD`, `s`, `ms`, `km/h`, `days`, `deg`) next to the field, and THE Admin API SHALL convert between the displayed unit and the stored integer unit.
8. THE Status Labels Settings Form SHALL allow editing the display text of the eight fixed status keys and SHALL offer no addition or removal of keys.
9. THE Map Configuration Part SHALL hold the Map Bounds with the default west −61.95, south 10.03, east −60.89 and north 10.85, equal to the bounding box of the Vector Basemap.
10. THE Settings Form SHALL show the allowed range of each value as a hint and SHALL show the validation message of the Admin API on the field that the message names.

### Requirement 8: Admin Credential Setup, Storage and Reset

**User Story:** As a fleet administrator, I want a PIN or password that protects Settings, set up safely on first use and recoverable from the server machine, so that only authorised staff change the configuration.

#### Acceptance Criteria

1. WHILE no Admin Credential exists and MySQL is available, THE Settings Area SHALL show a setup form instead of the unlock form.
2. WHEN the server starts with no Admin Credential and MySQL available, THE Admin API SHALL generate a Setup Code of 12 random characters from an alphabet without ambiguous characters, SHALL print the Setup Code once on the server console, and SHALL hold only the SHA-256 digest of the Setup Code in memory.
3. WHERE the environment variable `GHOSTLINK_ADMIN_SETUP_CODE` is set, THE Admin API SHALL use its value as the Setup Code instead of a generated code.
4. THE Admin API SHALL write the Setup Code to no database table, no log, no `event_log` entry and no response.
5. WHEN the setup form is submitted with the correct Setup Code, an Operator Name and a new PIN, THE Admin API SHALL store the Admin Credential, invalidate the Setup Code and create an Admin Session.
6. IF five consecutive setup attempts use a wrong Setup Code, THEN THE Admin API SHALL invalidate the Setup Code and SHALL generate and print a new Setup Code on the server console.
7. THE Admin API SHALL accept a PIN or password of 6 to 64 characters that is not a single character repeated, and SHALL reject any other value with HTTP status 422 stating the length rule.
8. THE Admin API SHALL store the Admin Credential only as a scrypt hash with a random 16-byte salt and the cost parameters recorded in the stored value, in the `admin_credential` table.
9. THE Admin API SHALL write the PIN or password to no source file, no environment variable, no log and no response.
10. THE Admin API SHALL compare the submitted PIN with the stored hash in constant time.
11. WHEN an Admin Session submits the current PIN and a new PIN, THE Admin API SHALL replace the stored hash, end every other Admin Session and write a Configuration Audit Entry that holds no PIN value.
12. WHEN an administrator runs `npm run admin:reset-pin` on the server host, THE reset script SHALL read the MySQL variables from the environment, prompt for a new PIN twice without echo, replace the stored hash, end every Admin Session, clear the Lockout and write a Configuration Audit Entry with the operator `host-cli` and the operating system user name.
13. IF MySQL is unavailable, THEN THE Admin API SHALL reject setup, unlock and PIN change requests with HTTP status 503 stating that the database is unavailable.

### Requirement 9: Admin Session and Lockout

**User Story:** As a fleet administrator, I want an unlocked session that expires and a lockout after repeated wrong PINs, so that an unattended workstation or a guessing attempt cannot change the configuration.

#### Acceptance Criteria

1. WHEN an administrator submits an Operator Name and the correct PIN, THE Admin API SHALL create an Admin Session that records the Operator Name.
2. THE Admin API SHALL identify an Admin Session by a random 32-byte token in the cookie `ghostlink_admin` with the attributes `HttpOnly`, `SameSite=Strict` and `Path=/`, and with no expiry attribute.
3. WHERE the request arrives over HTTPS, THE Admin API SHALL add the `Secure` attribute to the cookie.
4. THE Admin API SHALL hold only the SHA-256 digest of each session token, together with the Operator Name, the creation time and the last activity time.
5. WHEN 15 minutes pass without a request on an Admin Session, THE Admin API SHALL end the Admin Session.
6. WHEN 8 hours pass after the creation of an Admin Session, THE Admin API SHALL end the Admin Session.
7. WHEN an administrator selects Lock, THE Admin API SHALL end the Admin Session.
8. WHEN the server restarts, THE Admin API SHALL treat every earlier Admin Session as ended.
9. IF an administrative request has no valid Admin Session, THEN THE Admin API SHALL return HTTP status 401.
10. IF a state-changing administrative request lacks the header `X-GhostLink-Admin: 1` or carries an `Origin` header that differs from the request origin, THEN THE Admin API SHALL return HTTP status 403.
11. IF five consecutive unlock attempts fail, THEN THE Admin API SHALL start a Lockout of 15 minutes.
12. WHILE a Lockout is active, THE Admin API SHALL reject every unlock attempt with HTTP status 429 and a `Retry-After` header, without comparing the submitted PIN.
13. THE Admin API SHALL store the failure count and the Lockout end time in `admin_auth_state`, so that a server restart does not clear a Lockout.
14. WHEN an unlock attempt succeeds, THE Admin API SHALL reset the failure count to zero.
15. THE Admin API SHALL write a Configuration Audit Entry for each unlock, failed unlock, Lockout start and lock, with the Operator Name submitted and the remote address, and with no PIN value.
16. WHILE a Lockout is active, THE Settings Area SHALL show the time at which unlocking is possible again in 24-hour time in America/Port_of_Spain.

### Requirement 10: Settings Area

**User Story:** As a fleet administrator, I want a Settings screen with a form for each part of the configuration, so that I can review and change the configuration without technical help.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL provide the Settings Area at `/dashboard/settings`, reachable from a control in the console header and by a keyboard shortcut that the shortcut help overlay lists.
2. THE Settings Area SHALL list one navigation entry per Configuration Part and SHALL show the Settings Form of the selected part.
3. THE Settings Form for Vehicle Classes, Call Signs, Sites and Return Reasons SHALL show a table of the entries with the actions Add, Edit, and Remove or Retire, and SHALL use a dialog for each action.
4. THE Settings Form for every other Configuration Part SHALL show one form with the actions Save and Revert.
5. WHEN a save succeeds, THE Settings Area SHALL announce through a polite live region that the configuration changed and which Configuration Version is active.
6. WHEN a save fails validation, THE Settings Area SHALL show each message on the field it names and SHALL move focus to the first field in error.
7. WHEN the Admin API returns HTTP status 409 for a version conflict, THE Settings Area SHALL show the Operator Name and time of the latest change and SHALL offer to reload the current values.
8. WHEN an administrator selects Remove or Retire, THE Settings Area SHALL show a dialog with the number of references that the Admin API counted and SHALL require a confirmation.
9. THE Settings Area SHALL show the active Configuration Version, the Config Source, and the Operator Name and time of the latest change.
10. WHILE no Admin Session exists, THE Settings Area SHALL show only the unlock form, and SHALL show the Setup form IF no Admin Credential exists.
11. WHILE MySQL is unavailable, THE Settings Area SHALL show the active configuration as read-only and SHALL state that changes need the database.
12. WHILE the Config Source is `SNAPSHOT` or `SEED_FILE`, THE Settings Area SHALL show a banner that names the Config Source.
13. THE Settings Area SHALL provide for each Settings Form a designed empty state, loading state, error state and offline state, each with a text message that names the form and the condition.
14. WHEN a Settings Form holds unsaved changes and an administrator selects another Configuration Part, THE Settings Area SHALL ask whether to discard the changes.
15. THE Settings Area SHALL be operable through keyboard input alone, with a logical tab order.
16. THE Settings Area SHALL show no page scroll at a viewport of 1920 by 1080 CSS pixels and at 1366 by 768 CSS pixels, with scrolling confined to the Settings Form panel.
17. THE Settings Area SHALL provide a Lock control that ends the Admin Session and returns to the unlock form.

### Requirement 11: Configuration Audit Trail

**User Story:** As a fleet manager, I want to see who changed which setting, when, and from what value to what value, so that I can trace operational changes.

#### Acceptance Criteria

1. WHEN a configuration change commits, THE Admin API SHALL write one Configuration Audit Entry per changed entity within the same transaction, holding the Configuration Version, the Configuration Part, the entity key, the action (`CREATE`, `UPDATE`, `DELETE`, `RETIRE` or `RESTORE`), the Operator Name, the UTC time and the old and new values as JSON.
2. IF a Configuration Audit Entry cannot be written, THEN THE Admin API SHALL roll back the change.
3. THE Admin API SHALL expose no operation that updates or deletes a Configuration Audit Entry.
4. THE Admin API SHALL exclude every credential value, hash and token from the old and new values of a Configuration Audit Entry.
5. THE Settings Area SHALL provide an audit view that lists Configuration Audit Entries newest first, with the filters Configuration Part, entity key, Operator Name and date range, in pages of at most 200 entries.
6. THE Settings Area SHALL display each audit time in 24-hour local time (America/Port_of_Spain), and SHALL state the time zone in the header of the audit view.
7. THE Settings Area SHALL display the old and new values of an audit entry with the units of the Settings Form.
8. FOR ALL committed changes, the Configuration Audit Entries of the change SHALL allow reconstructing the previous value of every changed field (audit completeness property).

### Requirement 12: Admin API

**User Story:** As a developer, I want a defined set of admin endpoints with consistent status codes and messages, so that the Settings Area and any later tooling behave predictably.

#### Acceptance Criteria

1. THE Admin API SHALL provide `GET /api/admin/status`, which returns whether setup is required, whether the caller has an Admin Session, the Operator Name of the Admin Session, the Lockout end time, and whether MySQL is available, and SHALL require no Admin Session for this endpoint.
2. THE Admin API SHALL provide `POST /api/admin/setup`, `POST /api/admin/session`, `DELETE /api/admin/session` and `POST /api/admin/pin` as defined in Requirements 8 and 9.
3. THE Admin API SHALL provide `GET /api/admin/config`, which returns every Configuration Part with the Bootstrap Settings, the Retired flags and, for each removable entity, the count of references.
4. THE Admin API SHALL provide `POST`, `PUT` and `DELETE` on `/api/admin/config/{part}` and `/api/admin/config/{part}/{key}` for each Configuration Part that allows the action, and SHALL accept the base Configuration Version in the request body.
5. THE Admin API SHALL provide `GET /api/admin/audit` with the filters of Requirement 11 criterion 5.
6. THE Admin API SHALL return HTTP status 400 for a body that is not valid JSON or exceeds 64 KB, 401 for a missing Admin Session, 403 for a failed origin check, 409 for a conflict or an entity in use, 422 for a validation error, 429 during a Lockout, and 503 while MySQL is unavailable.
7. THE Admin API SHALL write each error message in the form object, condition, action.
8. THE Admin API SHALL send `Cache-Control: no-store` on every response.
9. THE Admin API SHALL complete a configuration change within 1 second of receiving the request, measured on the LAN with the Fixture Configuration size.

### Requirement 13: Live Configuration for All Clients

**User Story:** As a dispatcher or driver, I want my screen to show the current configuration and to update when an administrator changes it, so that I never work from a stale call sign list, label or site.

#### Acceptance Criteria

1. THE `GET /api/config` endpoint SHALL return the public configuration blocks that the Driver App and the Dispatch Dashboard read (call signs, vehicle classes, sites, loading sites, low stock thresholds, hydration, transport, beacon, tickets, pour, ui and the operational day offset), with the Configuration Version, the Config Source, the Map Bounds, the Retired flag of each call sign and Return Reason, and the Saved Pour Sites, and SHALL not touch MySQL.
2. THE `GET /api/config` endpoint SHALL set the `ETag` header to the Configuration Version and `Cache-Control` to `no-cache`.
3. WHEN the Configuration Version changes, THE Sync Server SHALL broadcast a `config` message with the new Configuration Version to every connected Dispatch Dashboard client within 150 milliseconds.
4. THE Sync Server SHALL include the Configuration Version in the snapshot that radio-kiro Requirement 7 criterion 3 defines.
5. WHEN the Config Client receives a Configuration Version greater than the version that the Config Client holds, THE Config Client SHALL fetch `GET /api/config` and SHALL replace its configuration in one atomic swap.
6. IF a fetch of the configuration fails, THEN THE Config Client SHALL keep the configuration it holds and SHALL retry at 5-second intervals.
7. WHEN the Config Client replaces its configuration, THE Dispatch Dashboard SHALL re-render the fleet table, map markers, inventory panel, tonnage log, volume summary, ticket form and status labels with the new configuration without a page reload.
8. WHEN the sunrise time, sunset time or light thresholds change, THE Dispatch Dashboard and THE Driver App SHALL re-evaluate the theme without a page reload.
9. THE root layout `src/app/layout.tsx` SHALL render the theme script with the sunrise and sunset times of the active configuration at the time of each request.
10. THE Driver App SHALL load the configuration at start and after each reconnect, SHALL refresh the configuration on a `config` event of `/api/tickets/stream`, and SHALL cache the configuration in `localStorage` for offline start.
11. WHEN the Driver App applies a changed configuration, THE Driver App SHALL keep the current screen, the signed-in call sign and the Active Ticket unchanged.
12. WHILE a Driver App has no internet connection, THE Driver App SHALL use its cached configuration until the next successful load.
13. WHILE the Config Client has not loaded any configuration, THE Dispatch Dashboard SHALL show each panel in its loading state and SHALL use no default values.
14. IF the Config Client has no configuration and the first load fails, THEN THE Dispatch Dashboard SHALL show each panel that needs the configuration in its error state with a retry action.
15. THE Dispatch Dashboard modules `fleet-state.ts`, `MapPanel.tsx`, `inventory-model.ts`, `tonnage-model.ts` and `volume-model.ts` SHALL receive the configuration from the Config Client or as a function argument, and THE module `src/copy/terms.ts` SHALL read status labels from the configuration passed by the caller.
16. THE GhostLink project SHALL include an ESLint rule that reports an import of `config/system-config` from any file under `src/` other than `src/server/config-seed.ts` and the bootstrap reader, and THE build SHALL fail IF the rule reports a violation.

### Requirement 14: Test Isolation from the Live Configuration

**User Story:** As a developer, I want tests that use fixed fixtures, so that renaming a call sign or changing a rate in the live configuration never breaks a test.

#### Acceptance Criteria

1. THE GhostLink project SHALL provide the Fixture Configuration in `tests/fixtures/test-config.ts` as a typed, deeply frozen literal that does not import the Seed File.
2. THE Fixture Configuration SHALL contain at least one entry in every Configuration Part and SHALL use call sign names that differ from the Seed File.
3. THE test `tests/config/fixtures.test.ts` SHALL assert that the Fixture Configuration passes `validateConfig`.
4. THE test `tests/design/no-live-config.test.ts` SHALL fail IF any file under `tests/` or any `src/**/*.test.ts` file imports `config/system-config`, except `tests/config/seed.test.ts`.
5. THE test `tests/config/seed.test.ts` SHALL assert that the Seed File passes `validateConfig` and that seeding an empty database writes every Configuration Part, and SHALL be the only test that reads the Seed File.
6. THE property tests that need a configuration SHALL build the configuration from the Fixture Configuration or from fast-check arbitraries defined next to the Fixture Configuration.
7. THE GhostLink project SHALL migrate every existing test that imports the Seed File to the Fixture Configuration.
8. WHERE the environment variable `MYSQL_TEST_URL` is not set, THE MySQL integration tests of the Configuration Store SHALL be skipped.

### Requirement 15: Satellite Tileset

**User Story:** As a dispatcher, I want satellite imagery of Trinidad and Tobago that works with no internet, so that I can recognise yards, quarries and job sites on a radio-only day.

#### Acceptance Criteria

1. THE Satellite Tileset SHALL be a raster PMTiles file of 256-pixel JPEG tiles covering the bounding box west −61.95, south 10.03, east −60.89 and north 10.85, for zoom 0 through 14.
2. THE Satellite Tileset SHALL be built from the Sentinel-2 cloudless 2016 edition of EOX IT Services GmbH, whose native resolution of about 10 metres per pixel matches the 9.4 metres per pixel of zoom 14 at latitude 10.5.
3. THE Satellite Tileset SHALL have a size of 40 to 80 MB for the stated coverage, and THE build script SHALL print the resulting size and SHALL fail IF the size exceeds 150 MB.
4. THE GhostLink project SHALL provide `scripts/build-satellite.ts`, run as `npm run map:satellite`, that downloads the tiles from a source URL template given on the command line, writes the tiles to an MBTiles file with `node:sqlite`, converts the file with `pmtiles convert`, and writes the source, edition, licence, attribution, build date, bounding box, zoom range, size and imagery luminance percentiles into the PMTiles metadata.
5. THE GhostLink project SHALL document the build steps, the command lines, the expected size and the rebuild procedure in `docs/basemap.md`, in the style of the existing Vector Basemap section.
6. THE `public/tiles/` folder and `*.pmtiles` SHALL remain excluded from git.
7. THE server SHALL serve the Satellite Tileset at `/tiles/trinidad-satellite.pmtiles` with `Accept-Ranges: bytes`, status 206 for range requests, status 416 for an unsatisfiable range and status 404 when the file is missing, using the serving code of `src/server/static-tiles.ts`.
8. WHERE the environment variable `SATELLITE_TILES_PATH` is set, THE server SHALL serve the Satellite Tileset from that path instead of the default path.
9. WHEN the server starts and on each request to `GET /api/map/types`, THE server SHALL read the header of the Satellite Tileset and SHALL report the satellite type as available only IF the file is a PMTiles version 3 archive with a raster tile type.
10. THE Dispatch Dashboard SHALL make no request to a host other than the GhostLink server for satellite imagery, and the map controller SHALL keep replacing any other host with an inert `data:` URL.
11. THE map SHALL display imagery beyond zoom 14 by scaling the zoom 14 tiles, up to the maximum map zoom of 15.

### Requirement 16: Imagery Licence and Attribution

**User Story:** As a product owner, I want the imagery licence terms met and shown on the map, so that GhostLink can use the imagery commercially without breaching the licence.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL show the Imagery Attribution `Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017)` while the Map Type is `SATELLITE` or `HYBRID`.
2. WHILE the Map Type is `HYBRID`, THE Dispatch Dashboard SHALL show the Imagery Attribution and the Vector Basemap attribution together.
3. THE Imagery Attribution text SHALL be defined once in `src/copy/terms.ts` and SHALL also be written into the `attribution` field of the raster source of the Satellite Style and the Hybrid Style.
4. THE Dispatch Dashboard SHALL show the attribution text in both Dashboard themes with a contrast ratio of at least 4.5:1 against its background.
5. THE GhostLink project SHALL record in `docs/basemap.md` the licence of the 2016 edition (Creative Commons Attribution 4.0 International), the link to the licence terms, the date on which the terms were checked, and the statement that the later editions carry a non-commercial licence and need a commercial licence from EOX before use.
6. THE build script SHALL refuse to build from an edition that is not on its allowlist unless the command line carries the flag `--licence-confirmed` followed by the licence name.
7. THE build script SHALL write the licence name and the attribution text into the PMTiles metadata.

### Requirement 17: Map Styles

**User Story:** As a dispatcher, I want street, satellite and hybrid views, so that I can choose the view that shows the location best.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL offer exactly three Map Types: `STREET`, `SATELLITE` and `HYBRID`.
2. WHILE the Map Type is `STREET`, THE Dispatch Dashboard SHALL draw the Street Style of the active Dashboard theme, `style-dark.json` for `dash-dark` and `style-light.json` for `dash-light`.
3. WHILE the Map Type is `SATELLITE`, THE Dispatch Dashboard SHALL draw the Satellite Style, which holds a raster source of the Satellite Tileset with a tile size of 256 and a maximum zoom of 14, and no label layer.
4. WHILE the Map Type is `HYBRID`, THE Dispatch Dashboard SHALL draw the Hybrid Style, which holds the Satellite Tileset and, above the imagery, the road lines, boundary lines, place labels and water labels of the Vector Basemap.
5. THE script `scripts/build-map-style.ts` SHALL generate the Satellite Style and the Hybrid Style from the Design Tokens into `public/map/style-satellite.json` and `public/map/style-hybrid.json`, with no raw colour value outside `src/design/`.
6. THE Hybrid Style road lines and label text SHALL have a casing or halo of at least 2 CSS pixels in a token colour, so that each reads on imagery of any luminance.
7. WHEN an administrator or dispatcher changes the Map Type, THE map SHALL keep the camera position, zoom, truck markers, site markers and the selection without a page reload.
8. WHEN the Dashboard theme changes while the Map Type is `STREET`, THE map SHALL switch to the Street Style of the new theme as it does today.
9. THE Dispatch Dashboard SHALL offer no terrain or hillshade Map Type, because the repository holds no offline elevation data.
10. THE `npm run map:style` script SHALL generate all four style files, and THE build SHALL fail IF regenerating the styles changes a committed file.

### Requirement 18: Map Type Control

**User Story:** As a dispatcher, I want a map type control that I can use with a keyboard or a screen reader and that remembers my choice, so that the map looks the way I set it every shift.

#### Acceptance Criteria

1. THE Dispatch Dashboard SHALL show the Map Type Control in the control group of the map, as a single-choice group with the visible text labels `Street`, `Satellite` and `Hybrid`.
2. THE Map Type Control SHALL have the role `radiogroup`, the accessible name `Map type`, and one radio per Map Type with the selected state exposed to assistive technology.
3. WHEN the Map Type Control has keyboard focus, THE Map Type Control SHALL select the next or previous Map Type with the arrow keys, the first or last Map Type with `Home` and `End`, and SHALL keep one radio in the tab order.
4. WHEN the Map Type changes, THE Dispatch Dashboard SHALL announce `Map type: ` followed by the name of the new Map Type through a polite live region.
5. THE Map Type Control SHALL have targets of at least 32 CSS pixels and a visible focus indicator of at least 2 CSS pixels and 3:1 contrast, in both Dashboard themes.
6. THE Dispatch Dashboard SHALL persist the selected Map Type per browser in `localStorage` under the key `ghostlink_dash_map_type` and SHALL start the map with the stored Map Type.
7. IF the stored value is not one of the three Map Types or names an unavailable Map Type, THEN THE Dispatch Dashboard SHALL start the map with `STREET` and SHALL keep the stored value unchanged.
8. IF the Satellite Tileset is unavailable, THEN THE Map Type Control SHALL show the `Satellite` and `Hybrid` radios with the visible text `not installed`, with `aria-disabled` set, focusable, and with a description that states that the satellite tileset is missing on the server and names `npm run map:satellite`.
9. IF the Satellite Tileset becomes unreadable while the Map Type is `SATELLITE` or `HYBRID`, THEN THE Dispatch Dashboard SHALL switch to `STREET` and SHALL show a message in the map panel that names the missing tileset.
10. WHILE the new style loads after a change of Map Type, THE map SHALL show its loading state, and IF the new style fails to load, THEN THE map SHALL return to the previous Map Type and SHALL show an error message.
11. WHERE `prefers-reduced-motion` is set to reduce, THE map SHALL change the Map Type with no transition.
12. THE Map Type Control SHALL use only icons from `src/ui/icons/registry.ts` and SHALL build on the `ToggleGroup` primitive of `src/ui/primitives/`.
13. THE Pin Picker and THE map panel SHALL read and write the same stored Map Type.

### Requirement 19: Marker and Label Legibility on Imagery

**User Story:** As a dispatcher, I want truck markers, site markers and labels that stay readable on satellite imagery, so that I can find a vehicle on forest, water or bare rock.

#### Acceptance Criteria

1. WHILE the Map Type is `SATELLITE` or `HYBRID`, THE Dispatch Dashboard SHALL draw each marker with a two-ring outline, an inner ring of the token `marker-outline-imagery-light` and an outer ring of the token `marker-outline-imagery-dark`, each ring at least 2 CSS pixels wide.
2. THE outline tokens SHALL give a contrast ratio of at least 3:1 against the darkest imagery luminance for the light ring and against the lightest imagery luminance for the dark ring, using the imagery luminance range recorded in the metadata of the Satellite Tileset, in both Dashboard themes.
3. WHILE the Map Type is `SATELLITE` or `HYBRID`, THE Dispatch Dashboard SHALL draw each marker label on an opaque plate of the token `map-label-plate`, with text of at least 4.5:1 contrast against the plate.
4. THE Dispatch Dashboard SHALL keep the marker shapes and the status text of radio-kiro Requirement 47 on imagery, so that the status is not conveyed by colour alone.
5. THE label layout SHALL include the size of the plate when it avoids overlap between labels, markers and map controls.
6. THE map controls, the Map Type Control and the attribution SHALL sit on opaque plates with at least 4.5:1 text contrast on imagery.
7. THE Site Pin of the Pin Picker SHALL use the two-ring outline of criteria 1 and 2.
8. THE test `tests/design/contrast.test.ts` SHALL include one assertion for each imagery token pair of criteria 2, 3 and 6 in both Dashboard themes.
9. THE Playwright suite SHALL run axe-core with zero serious or critical violations on the Console with each Map Type selected, in both Dashboard themes.

### Requirement 20: Site Coordinate Bounds

**User Story:** As a dispatcher, I want site coordinates checked against the area GhostLink serves, so that a swapped or mistyped coordinate cannot send a truck to the wrong country.

#### Acceptance Criteria

1. THE Ticket Service and THE Dispatch Dashboard SHALL reject a Delivery Ticket whose site latitude or longitude lies outside the Map Bounds, with a message that names the field, states the allowed range and states the action to take.
2. WHEN a Delivery Ticket is updated and the site latitude and longitude equal the values of the stored revision, THE Ticket Service SHALL skip the Map Bounds check for those fields.
3. THE Dispatch Dashboard SHALL validate the coordinate fields with the Map Bounds from the active configuration and SHALL use the same rule as the Ticket Service.
4. THE Dispatch Dashboard SHALL accept up to 6 decimal places in the coordinate fields.
5. WHEN a Map Bounds change commits, THE Dispatch Dashboard SHALL leave every stored Delivery Ticket unchanged.
6. THE Ticket Service SHALL continue to apply the range checks of radio-kiro Requirement 31 criterion 2 for latitude and longitude before the Map Bounds check.
7. FOR ALL latitude and longitude pairs, a pair SHALL be accepted by the Ticket Service if and only if the pair lies within −90 through 90, −180 through 180 and the Map Bounds (bounds property).

### Requirement 21: Pin Picker Behaviour

**User Story:** As a dispatcher, I want to drop a pin on the map to set the job site position, so that I do not have to type or look up coordinates.

#### Acceptance Criteria

1. THE Delivery Ticket form SHALL contain the Pin Picker, a map of the offline basemap with the Map Type Control, next to the latitude and longitude fields.
2. WHEN a dispatcher clicks or taps a point of the Pin Picker inside the Map Bounds, THE Pin Picker SHALL place the Site Pin at the point and SHALL set the latitude and longitude fields to the point rounded to 6 decimal places.
3. WHEN a dispatcher drags the Site Pin with a pointer or a finger, THE Pin Picker SHALL update the latitude and longitude fields while the drag moves and SHALL set the final values when the drag ends.
4. WHEN the Pin Picker has keyboard focus and no Site Pin exists, THE Pin Picker SHALL place the Site Pin at the centre of the map on `Enter` or `Space`.
5. WHEN the Site Pin has keyboard focus, THE Pin Picker SHALL move the Site Pin by 8 screen pixels at the current zoom for each arrow key press and by 64 screen pixels for each arrow key press with `Shift`.
6. WHEN the Site Pin has keyboard focus and a dispatcher presses `Escape`, THE Pin Picker SHALL return focus to the latitude field.
7. THE Site Pin SHALL be a focusable element with an accessible name that holds the current coordinates, and SHALL differ from the truck and site markers by shape and text label.
8. WHEN the Site Pin is placed or moved, THE Pin Picker SHALL announce the coordinates through a polite live region, with key-driven moves announced after 500 milliseconds without a further key press.
9. WHEN a dispatcher selects a point outside the Map Bounds, THE Pin Picker SHALL leave the Site Pin and the fields unchanged and SHALL announce that the point is outside the map bounds.
10. WHEN a dispatcher edits the latitude or longitude field and both fields hold valid values within the Map Bounds, THE Pin Picker SHALL move the Site Pin to the values and SHALL bring the Site Pin into view within 300 milliseconds after the last edit.
11. IF the latitude or longitude field holds an invalid value, THEN THE Pin Picker SHALL keep the Site Pin at its last valid position and THE form SHALL show the validation message on the field.
12. THE Delivery Ticket form SHALL provide a Site select that lists `Custom location`, the Protocol Sites and the Saved Pour Sites, grouped by type.
13. WHEN a dispatcher selects a configured site, THE Delivery Ticket form SHALL set the latitude and longitude fields to the coordinates of the site, move the Site Pin, and set the job site name to the name of the site IF the job site field is empty.
14. WHEN a dispatcher changes the Site Pin or a coordinate field after selecting a configured site, THE Site select SHALL return to `Custom location`.
15. THE Pin Picker SHALL show the Protocol Sites and the Saved Pour Sites as labelled markers for reference and SHALL show no truck markers.
16. THE Delivery Ticket form SHALL provide a `Clear pin` action that removes the Site Pin and empties both coordinate fields.
17. FOR ALL valid pairs of latitude and longitude, formatting the pair to the coordinate fields and then parsing the fields SHALL produce the pair rounded to 6 decimal places (pin round-trip property).

### Requirement 22: Pin Picker in the Ticket Dialog

**User Story:** As a dispatcher, I want the picker to fit in the ticket dialog on my workstation screen and to keep working when the map cannot load, so that I can always create a ticket.

#### Acceptance Criteria

1. THE create form and the edit form of the Delivery Ticket SHALL contain the same Pin Picker, and the edit form SHALL place the Site Pin at the coordinates of the ticket and centre the map on the Site Pin at zoom 14.
2. WHILE the viewport is 1366 by 768 CSS pixels, THE Delivery Ticket dialog SHALL fit the title, all fields, the Pin Picker and the actions with no page scroll and no scroll inside the dialog.
3. WHILE the viewport is at least 1366 by 768 CSS pixels, THE Pin Picker SHALL measure at least 400 by 300 CSS pixels.
4. WHILE the viewport height is below the height that the dialog needs, THE Delivery Ticket dialog SHALL scroll its body inside the dialog and SHALL not scroll the page.
5. IF the basemap of the Pin Picker fails to load, THEN THE Pin Picker SHALL show an error message that names the missing tileset and states that the latitude and longitude fields remain usable, and THE form SHALL keep every field enabled.
6. THE Delivery Ticket form SHALL set the focus order to the fields, the Site select, the Map Type Control, the Pin Picker and the actions.
7. WHEN the Delivery Ticket dialog closes, THE Pin Picker SHALL release its map and its WebGL context.
8. THE Pin Picker SHALL make no request to a host other than the GhostLink server.
9. THE Pin Picker SHALL only fill the form fields, and THE form SHALL validate and submit the fields with the same rules as before the Pin Picker existed, plus the Map Bounds rule of Requirement 20.

### Requirement 23: UI Quality Gates and Copy for the New Screens

**User Story:** As a product owner, I want the new screens to pass the same gates as the existing screens, so that the new features look and behave like the rest of GhostLink.

#### Acceptance Criteria

1. THE GhostLink project SHALL register the screens `SettingsUnlock`, `Settings` and `SettingsConfirm` in `src/design/screens.ts`, and SHALL keep `Console` and `TicketForm` registered.
2. THE GhostLink project SHALL provide a completed `docs/ui-review/<screen-id>.md` for each registered new screen and SHALL update the records of `Console` and `TicketForm` for the Map Type Control and the Pin Picker.
3. THE Playwright suite SHALL run axe-core with zero serious or critical violations on each new screen and state in the dark and light Dashboard themes.
4. THE Playwright suite SHALL hold visual regression baselines for the Settings Area, for the Ticket form with the Pin Picker, and for the Console map with each Map Type, in both Dashboard themes.
5. THE new components SHALL read visual values only from `var(--...)` tokens defined in `src/design/tokens.ts`, SHALL take icons only from `src/ui/icons/registry.ts`, SHALL contain no emoji, and SHALL build on the Radix primitives wrapped in `src/ui/primitives/`.
6. THE new text SHALL be defined in `src/copy/terms.ts`, with quantities shown with a unit, times in 24-hour local time (America/Port_of_Spain), money as `TTD 12.50`, and each message in the form object, condition, action.
7. THE GhostLink project SHALL add no third-party runtime dependency for these features beyond the packages already in `package.json`.
8. THE Playwright suite SHALL block every request to a host other than the GhostLink server while testing the Settings Area, the Map Type Control and the Pin Picker.

### Requirement 24: Changes to radio-kiro Behaviour

**User Story:** As a maintainer, I want the criteria of radio-kiro that this spec changes listed in one place, so that the two specs do not contradict each other.

#### Acceptance Criteria

1. THE System Configuration SHALL be stored in the Configuration Store, which supersedes radio-kiro Requirement 13 criterion 5 as to the storage of values, and the types and validation SHALL remain TypeScript in `config/config-schema.ts`.
2. THE trigger of radio-kiro Requirement 13 criterion 6 SHALL be a committed change to the Configuration Store, and a change to the Seed File SHALL not trigger an update after seeding.
3. THE Bootstrap Settings SHALL replace the rule of radio-kiro Requirement 13 criterion 8 and Requirement 14 criterion 11 as to the source of the pool size and retry settings, which remain in the Seed File.
4. THE radio-kiro Requirement 31 criterion 2 range for site latitude and longitude SHALL be narrowed by the Map Bounds of Requirement 20.
5. THE radio-kiro Requirement 47 criterion 1 SHALL continue to apply with the Satellite Tileset as a second self-hosted source.
6. THE radio-kiro Requirement 47 criteria 3 and 4 SHALL continue to apply on every Map Type.
7. THE radio-kiro Requirement 7 criterion 3 snapshot SHALL include the Configuration Version.
8. THE GhostLink project SHALL add this list to `docs/config-in-database.md` together with the operating instructions for the Admin Credential, the Setup Code, the PIN reset and the Last Known Configuration Snapshot.

## Assumptions and Open Questions

The following decisions were taken from the code and the user's earlier decisions. Each is a default that the user can overturn.

1. **Shared PIN, self-declared operator.** One shared Admin Credential protects Settings. The Operator Name is typed at unlock and is not verified, so the audit trail identifies the person only as well as the shared PIN allows. Individual accounts are out of scope.
2. **No new quarries or plants.** Frame Protocol v0x02 gives each of the eight Protocol Sites a fixed numeric code (`SourceCode`, `DestinationCode` in `src/protocol/types.ts`), and the Kiro Crew Agent maps `TAPANA_QTZ` to quartzite and `MARACAS_LMS` to limestone in code. Settings can edit these sites but cannot add or remove one. Saved Pour Sites are the added list of sites. A new quarry or plant needs a protocol version change and is a separate piece of work.
3. **Imagery edition.** GhostLink is commercial, and only the 2016 Sentinel-2 cloudless edition carries an attribution-only licence (CC BY 4.0). The later editions carry a non-commercial licence. The 2016 data is older than the newest imagery, which can matter for new quarry faces. A purchased EOX commercial licence would allow a newer edition.
4. **Street follows the theme.** The `Street` Map Type uses the dark or light style that matches the Dashboard theme. No separate "street dark on light theme" choice is offered.
5. **Terrain excluded.** No elevation data is in the repository. A terrain option needs a DEM tileset (for example Copernicus GLO-30) built offline and is left for later.
6. **Bounds reject, not warn.** A site coordinate outside the Map Bounds is rejected. An administrator widens the Map Bounds to serve a new area.
7. **Sessions live in memory.** A server restart ends every Admin Session. The Lockout state is stored in MySQL and survives a restart.
8. **Radio-only drivers.** A Driver App with no internet keeps its cached configuration until the next internet contact. A call sign change reaches such a driver only then.
9. **Admin needs MySQL.** The Admin Credential is stored in MySQL, so Settings cannot be unlocked or changed while MySQL is unavailable. The Dashboard and the Driver App continue with the Last Known Configuration Snapshot.
10. **Hard delete of unreferenced call signs.** Delete is available only for a call sign or return reason with no references. Retire is the normal route.
