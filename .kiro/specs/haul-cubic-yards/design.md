# Design Document

## Overview

This design changes the unit of a dump truck haul and of a plant stockpile from metric tonnes to cubic yards (`yd³`), and fixes the `DUMPED_AT_HOPPER` frame that names no quarry or no plant. It builds on `.kiro/specs/radio-kiro/design.md` (Frame Protocol, Kiro Crew Agent, Driver App, Dispatch Dashboard) and `.kiro/specs/ghostlink-admin-maps/design.md` (database-backed System Configuration, Settings Area). Ready-mix concrete, demurrage and every other feature of those two designs is unchanged.

The internal identifiers that reach storage or the wire keep their names: the tables `tonnage_log` and `tonnage_corrections`, the columns `tonnage_tenths`, `net_tonnage_tenths`, `scale_ticket` and `nominal_tenths`, the alert type `TONNAGE_REVIEW`, the `/api/tonnage` routes, the `tonnage` event type, and the Seed File keys `nominalTons`, `minTons`, `maxTons` and `lowStockTons` (Decision 8). Only the stored *meaning* of a tenths value changes, from a tenth of a tonne to a tenth of a cubic yard, and only for dump truck and stockpile fields. The user-facing names change to "haul volume", "stockpile", "load ticket number" and the HAULS tab and HAUL REVIEW alert.

### What the code showed

| Finding | Consequence for the design |
|---|---|
| `src/protocol/loaded-payload.ts` and `types.ts` encode `tonnageTenths` as the first two payload bytes with no bounds check, and `LOADED_FIXED_LEN`/`MAX_SCALE_TICKET_LEN` in `constants.ts` are unit-agnostic byte lengths. | Only the field names and the doc comments change (Req 2.1, 2.3). The byte layout, `0x02` version, and `0xFFFF` ceiling are untouched (Req 2.2, 16.2). |
| `onDumpedAtHopper` in `src/server/agent/inventory.ts` returns with no write and no alert when `aggregateForSource` or `plantForDestination` is undefined. | This is exactly the gap Requirement 12 closes. The function gains an explicit branch that raises `DUMP_UNROUTED` instead of silently returning (Req 12.1, 12.8). |
| `decideTonnage` already has the shape the cutover rule needs: it falls back to `ESTIMATED`/nominal whenever the linked frame cannot supply an entered value. A pre-cutover frame is simply one more reason to fall back, except Decision 3 says the cutover case must *not* fall back to `ESTIMATED` at all — it must count nothing. | `decideTonnage` (renamed `decideHaulVolume`) does not compare timestamps. Like its existing `hasTonnageReview` check, it reads a fact that ingest already persisted: a Haul Review Alert on the linked `LOADED` frame whose detail is `{ preCutover: true }` (new `hasPreCutoverReview` in `alerts.ts`). When that alert exists, `onDumpedAtHopper` skips the stockpile and haul log write entirely for that haul, rather than writing an `ESTIMATED` entry (Req 2.5, 4.5, 5.2). |
| `IngestService.checkTonnage` and `tonnageBoundsTenths` in `corrections.ts` read `cfg.vehicleClasses[...].minTons/maxTons` and multiply by 10; they have no notion of a frame timestamp. | The bounds check runs in `IngestService` before the transaction, and the Tonnage Review Alert is raised inside it (`raiseTonnageReview`). The cutover comparison is a sibling of that check and has the same single owner: `IngestService` compares the `LOADED` frame timestamp with the cutover instant, stores the frame regardless, and raises the pre-cutover Haul Review Alert. The agent layer never reads the cutover instant or compares timestamps (Req 4.1 still applies to a post-cutover out-of-bounds frame). |
| `cfg_meta` already holds arbitrary `(key, intValue, updatedAt)` rows (`version`, `seeded`) with a documented pattern for reading and writing one row under the `SELECT ... FOR UPDATE` lock in `ConfigRepoTransaction.lockMeta()`. | The Haul Unit Cutover Time reuses this table as a third row, `haul_unit_cutover_at`, written by a separate custom migration (`0005`), not by `ConfigService`. No schema change is needed beyond that migration's `INSERT IGNORE`. |
| `ALERT_TYPES` in `src/server/db/schema.ts` is a MySQL `enum` column altered twice already (`drizzle/0001`, two more values added). `0000`-`0003` are applied to the user's real database; the project rule forbids editing an applied migration, and forbids hand-editing generated SQL. | A new `0004` migration runs one more `ALTER TABLE alerts MODIFY COLUMN type enum(...)` adding `'DUMP_UNROUTED'`, generated with `npm run db:generate -- --name haul_dump_unrouted` and left exactly as generated. The cutover row goes in a separate custom migration `0005` (Req 12.7, 9.1). |
| `config/system-config.ts`, `config-schema.ts`, `config-rows.ts`, `public-config.ts` and `src/dashboard/settings/{parts,units}.ts` all use the names `nominalTons`/`minTons`/`maxTons`/`lowStockTons` and the unit `t`/`"t"` pervasively, with `boundsFromTons` in `src/driver/haul-validation.ts` doing tonnes→tenths. | Decision 8 keeps every key name. Only the unit attached to each number changes: `tons` of 20 now means 20 `yd³`, and `UNIT_SPECS.t` in `units.ts` gets its symbol changed from `"t"` to `"yd³"` (one line), which immediately relabels every Settings field that uses `unit: "t"` for a dump quantity. The ready-mix field (`tickets.maxVolumeM3`, `pour.volumeToleranceM3`) already uses `"m³"`, a separate unit, so it is untouched (Decision 11). |
| `src/driver/haul-validation.ts`, `frame-assembler.ts` and `session-store.ts` (`LAST_TONNAGE_KEY = "ghostlink_last_tonnage"`) are tonnage-shaped but unit-agnostic in their math (tenths in, tenths out); only their names, messages and the storage key are tied to tonnes. | These become `haul-validation.ts` (renamed exports), and `session-store.ts` gets a new key `ghostlink_last_haul_volume` (Req 2.7) with the old key read once at startup only to be discarded (Req 2.6), never migrated in value. |
| `src/copy/terms.ts` defines `netTonnage`, `scaleTicketNumber`, `tonnageLabels`, `tonnageDialogLabels`, `tonnageMessages`, `haulLabels` (already named "haul" despite showing tonnage text) and the alert text in `src/copy/alert-text.ts` hard-codes `"t"`. | `terms.ts` and `alert-text.ts` get the renames of Requirement 10.1, with `formatQuantity` in `src/copy/format.ts` accepting `"yd³"` as a second literal alongside `"m³"` (Req 1.3). `haulLabels.netTonnage` becomes `haulLabels.haulVolume`. |
| `src/ui/alerts/severity.ts` keeps `TONNAGE_REVIEW` as the wire/internal name but computes `alertTypeLabel` by replacing underscores with spaces (`"TONNAGE REVIEW"`). `DUMP_UNROUTED` would default to `"DUMP UNROUTED"`, and Requirement 12.5 wants the same severity as the Haul Review Alert, Requirement 10.3 wants `TONNAGE_REVIEW` to display as "HAUL REVIEW". | `alertTypeLabel` gains a small override map for the two display names that must diverge from their internal name (`TONNAGE_REVIEW` → "HAUL REVIEW", `DUMP_UNROUTED` → "UNROUTED DUMP"), and `DUMP_UNROUTED` is added to `ALERT_TYPE_NAMES`/`SEVERITY_BY_TYPE` at `"warning"`, matching `TONNAGE_REVIEW` (Req 12.5, 10.3). |
| `src/driver/ui/driver-controller.ts` already routes `LOADED` for a dump truck to `{ kind: "open", screen: "haulEntry" }` and stores the route's `source`/`destination` as a flat pair via `session.setRoute`. `tapStatus` sends `DUMPED_AT_HOPPER` immediately via `buildStatus`, reading `route?.destination ?? 0`. | `tapStatus`'s `DUMPED_AT_HOPPER` branch gains the same "open a screen first" pattern already used for `LOADED`: when `route?.destination` is unset (or its source is not a quarry), return `{ kind: "open", screen: "plantPicker" }` instead of sending (Req 11.1). The new `PlantPicker` screen writes the route via the controller's existing `setRoute`, then sends (Req 11.2). |
| `src/design/screens.ts` is a flat list of `{ id, app, module }` entries read by `check-ui-review.ts` and the Playwright helpers; `screen-router.ts`/`DriverScreenId` is the closed union the shell dispatches on. | A `plantPicker` entry is added to both: `DriverScreenId` grows one member, `SCREEN_RENDERERS` gets one more registration, and `SCREENS` gets one more row pointing at `src/driver/ui/PlantPicker.tsx` (Req 11.8, 13.2). |
| The `Dialog` primitive already supports a `trigger`-less controlled mode with `returnFocusTo`, used by `RouteDialog`/`MenuSheet` for exactly the "open from a button, return focus to it" pattern Requirement 11.7 needs; `MenuSheet` rows are 48 px, but Requirement 11.7 asks for 64 px here specifically (matching `scale.size.statusButton`, already used for the status grid). | The Plant Picker is rendered as a full `<main data-screen="PlantPicker">` screen (through the registry), not a `Dialog`, since it must behave like `HaulEntry` (its own screen, `ScreenFocus` announces it, ‘Cancel’ returns to Main) rather than a layered sheet over Main; this also sidesteps the Dialog's default 48 px row height. |

### Key design decisions

| Decision | Rationale |
|---|---|
| The cutover instant is one more `cfg_meta` row (`haul_unit_cutover_at`, stored as `int_value` = Unix seconds), written by a drizzle-kit custom migration (`0005`) using `INSERT IGNORE`, read by `ConfigProvider`'s existing MySQL path with one new query. | Reuses an existing table and existing lock pattern instead of a new table or a new config part; a timestamp needs no validation, versioning or audit trail the way a `SystemConfig` field would. A custom migration is the supported place for hand-written SQL (installed drizzle-kit 0.31.11 supports `generate --custom`, confirmed with `--help`), so generated SQL is never edited. The alternative of recording the row from server code on first start was rejected: it would record the first-start time rather than the migration time, would need new first-connect code and a race guard between instances, and would leave the cutover missing if the server never starts after `npm run db:migrate`. |
| `decideTonnage` splits into a three-way decision — `ENTERED` (post-cutover, in bounds, no open review), `ESTIMATED` (post-cutover fallback), or `PRE_CUTOVER` (write nothing) — and `onDumpedAtHopper` branches on the third case before ever calling `insertTonnageLog`/`addInventory`. | Decision 3 is explicit that a pre-cutover haul must add nothing to any stockpile and create no Haul Log entry, which is a different shape than "use the nominal load" (`ESTIMATED`); collapsing the two into one fallback would silently book volume from a tonnes-era frame. |
| Ownership is split by step. `IngestService` alone compares the timestamp, flags the frame and raises the Haul Review Alert, at `LOADED` time, mirroring the existing out-of-bounds check. The Crew Agent alone decides at `DUMPED_AT_HOPPER` time to book nothing, by reading the persisted alert, mirroring how `decideTonnage` reads `hasTonnageReview`. The Haul Review Alert is raised once, not at `DUMPED_AT_HOPPER` time. | A pre-cutover frame might never be followed by a `DUMPED_AT_HOPPER` (the phone could be decommissioned); raising the alert as soon as the `LOADED` frame is ingested means a dispatcher is told immediately, and it reuses the existing `raiseTonnageReview`/`hasTonnageReview`/`linkTonnageReview` plumbing (the link step attaches it to the Haul Log entry only when one is later created by a non-dump-truck-fallback path, which cannot happen here — so it simply stays unlinked, same as today's "entry not created yet" case in `tonnageEntryMissingMessage`). |
| `DUMP_UNROUTED` is raised in `onDumpedAtHopper` right after the aggregate/plant resolution fails, keyed uniquely per Frame ID via the existing `uq_alerts_type_frame` index (already unique on `(type, frame_id)`). | The schema already has exactly the uniqueness Requirement 12.3 needs (at most one alert per frame ID); no new index. |
| The Plant Picker is a Driver App screen (own `data-screen`, registered in `screen-router.ts` and `screens.ts`), opened from `tapStatus`'s `DUMPED_AT_HOPPER` branch, not a dialog opened from `Main`. | Matches the existing `HaulEntry` pattern exactly (open-screen intent from `tapStatus`, confirm sends the withheld frame, cancel returns to `Main` with nothing sent), so `resolveScreen`, `ScreenFocus` and the UI review checklist process all apply unchanged. |
| The quarry selector of Requirement 11.5 is folded into the same Plant Picker screen as a second control, shown only when the stored route's source is not a quarry (which includes "no route yet"), rather than a separate screen. | Requirement 11.4 already has the Haul Entry Screen store the chosen source as the route's source; by the time `DUMPED_AT_HOPPER` is tapped the source is usually already a quarry, so the quarry control is the exception path, and one screen with a conditional field is simpler than two screens for what is structurally one "complete the route" step. |
| `UNIT_SPECS.t.symbol` becomes `"yd³"` and `haulLabels`/`tonnageLabels`/`tonnageDialogLabels`/`alert-text.ts` are edited in place (renamed where Requirement 10 requires a new name) rather than introducing a parallel `yd` unit key. | `SettingsUnit` already has a `t`-specific entry only used by dump truck fields (`vehicleClasses.*Tons`, `callSigns.nominalTons`, `lowStock.tons`); no ready-mix field uses it, so repointing its symbol is exactly Decision 2's scope and needs no new discriminated union member. |
| `src/driver/haul-validation.ts` keeps its file name and its tenths-based pure functions, renaming only the tonnage-specific identifiers (`TonnageBoundsTenths` → `HaulVolumeBoundsTenths`, `tonnageMessages` → removed in favour of new `haulVolumeMessages`, etc.) via the existing `boundsFromTons` helper (kept, since the Seed File key is still `minTons`/`maxTons`). | Requirement 3.10 only requires the functions to operate on tenths and take bounds in tenths, which they already do; the file is already unit-oblivous arithmetic, so the smallest correct change is a rename pass, not a rewrite. |

## Architecture

The frame and config flow is unchanged from radio-kiro and admin-maps. Three additions:

```mermaid
flowchart LR
  subgraph Driver App
    HE[HaulEntry]
    PP[PlantPicker]
    MAIN[Main]
  end
  subgraph Server
    ING[IngestService]
    AGENT[Crew Agent: inventory.ts]
    ALERTS[alerts.ts]
  end
  subgraph MySQL
    CFGMETA[(cfg_meta: haul_unit_cutover_at)]
    FRAMES[(frames)]
    TLOG[(tonnage_log)]
    INV[(inventory)]
    ALT[(alerts)]
  end
  MAIN -->|LOADED tap| HE
  MAIN -->|DUMPED_AT_HOPPER tap, no route| PP
  PP -->|setRoute, then send| MAIN
  HE -->|LOADED frame, volumeTenths| ING
  MAIN -->|DUMPED_AT_HOPPER frame| ING
  ING --> FRAMES
  ING -->|LOADED only: reads cached cutover| CFGMETA
  ING -->|LOADED: out-of-bounds or pre-cutover| ALERTS
  ING --> AGENT
  AGENT -->|DUMPED_AT_HOPPER: reads pre-cutover alert on linked frame| ALERTS
  AGENT -->|post-cutover, in bounds or ESTIMATED| TLOG
  AGENT --> INV
  AGENT -->|no quarry or no plant| ALERTS
  ALERTS --> ALT
```

### Cutover time: storage, deployment, and the ingest comparison

**Storage.** `cfg_meta` gains a third row, key `haul_unit_cutover_at`, `int_value` = the Unix second the migration ran, `updated_at` = the same instant. This is a plain data row, not a Configuration Part: it has no `validateConfig` rule, no audit entry, and is never edited through the Settings Area or the Admin API, because Requirement 2.5's rule depends on it being fixed at deploy time, not editable by a dispatcher afterward.

**Recording at deploy.** Two migration files are added, in this order. The user's real database already has `0000`-`0003` applied, so the new files are `0004` and `0005` (use whatever numbers drizzle-kit produces if the journal has moved on).

1. `0004_haul_dump_unrouted.sql`: schema migration, produced by `npm run db:generate -- --name haul_dump_unrouted` after the `ALERT_TYPES` edit. It contains only the `alerts.type` enum `ALTER TABLE` and is committed exactly as generated, together with `drizzle/meta/0004_snapshot.json` and the journal entry.
2. `0005_haul_unit_cutover.sql`: data migration, created empty with `npx drizzle-kit generate --custom --name haul_unit_cutover`. Writing SQL into a custom migration is allowed, because it is not generated SQL. It contains one statement:

```sql
INSERT IGNORE INTO cfg_meta (`key`, int_value, updated_at)
VALUES ('haul_unit_cutover_at', UNIX_TIMESTAMP(), NOW(3));
```

`cfg_meta.key` is the primary key, so `INSERT IGNORE` skips the insert when the row exists. The cutover instant therefore cannot change when the statement is re-applied, when the server restarts, or when the file is replayed against a database that already has the row. Drizzle's migrator records applied files in `__drizzle_migrations`, so the statement normally runs once anyway; `INSERT IGNORE` is the second guard. A custom migration emits no snapshot, only the journal entry.

`UNIX_TIMESTAMP()` is evaluated by MySQL when `0005` runs (Req 9.2), that is, when `npm run db:migrate` or the server's first-connect auto-migration (`src/server/db/migrate.ts`) applies it. That is the deploy instant the requirement means by "deployed."

**Why a custom migration rather than a server-side first-start write.** Both satisfy the no-hand-edit rule. The custom migration is chosen because it ties the cutover to the schema deploy itself, needs no new runtime code or multi-instance race handling, and is covered by the existing migration test. The server-side option stays the fallback if a future drizzle-kit drops `--custom`: on first connect, if `readHaulUnitCutoverAt()` finds no row, run the same `INSERT IGNORE`.

**Reading it.** `ConfigProvider` already reads `cfg_meta` rows (`version`, `seeded`) through `ConfigRepo`/`ConfigService`. A new method is added alongside `readMeta()`:

```typescript
// src/server/config/config-repo.ts
export interface ConfigRepo {
  readMeta(): Promise<ConfigMeta>;
  /** Unix-seconds instant from cfg_meta.haul_unit_cutover_at, or undefined before the cutover migration (0005) runs. */
  readHaulUnitCutoverAt(): Promise<number | undefined>;
  // ...unchanged members
}
```

`ConfigProvider` reads it once at startup (same point it loads the database configuration — `registerConfig`'s `load()` in `src/server/container.ts`) and exposes it as `config.get().derived.haulUnitCutoverAt: number | undefined` on `ResolvedConfig["derived"]`, alongside the existing `volumeToleranceTenths`. This keeps the read off the hot ingest path: it is cached in memory like every other config value, and a config reload (Req 13.6 of radio-kiro) re-reads it, though in practice the row never changes after the migration.

**Ingest comparison.** `IngestService.checkTonnage` (renamed `checkHaulVolume`) already runs once per `LOADED` frame with a payload, after `parseFrame` and before the transaction. It gains a sibling check:

```typescript
// src/server/ingest/ingest-service.ts
private isPreCutover(f: ParsedFrame, cfg: ResolvedConfig): boolean {
  const cutoverAt = cfg.derived.haulUnitCutoverAt;
  return cutoverAt !== undefined && f.header.timestamp < cutoverAt;
}
```

This runs for every `LOADED` frame (not only dump trucks — a cutover with no configured value is never true for `cutoverAt === undefined`, so a database that has not yet run `0005` behaves as if there were no cutover, which only matters for tests and the in-memory repo; see "Error handling"). When `isPreCutover` is true for a dump truck's `LOADED` frame, `IngestService` raises the Haul Review Alert in the same transaction as today's out-of-bounds path, with a `preCutover: true` detail flag instead of `reportedTenths`/`minTenths`/`maxTenths`, and stores `frames.tonnage_in_bounds = null` (neither true nor false: the bounds check did not apply). The frame row itself is stored exactly like any other `LOADED` frame — no column changes.

**Ownership.** `IngestService` is the only place that reads the cutover instant or compares a frame timestamp with it, for the `LOADED` flag and alert. The Crew Agent never repeats the comparison. At `DUMPED_AT_HOPPER` time `decideHaulVolume` reads the Haul Review Alert that ingest wrote in the `LOADED` frame's own transaction (`hasPreCutoverReview(repo, linked.frameId)`, beside `hasTonnageReview`), which is already committed however much later the dump frame arrives.

### Haul volume decision (replaces `decideTonnage`)

```typescript
// src/server/agent/inventory.ts
export type HaulVolumeSource = "ENTERED" | "ESTIMATED" | "PRE_CUTOVER";

export interface HaulVolumeDecision {
  volumeTenths: number;      // 0 when source is PRE_CUTOVER: the caller must not use this value
  source: HaulVolumeSource;
  loadTicket: string | null;
}

export async function decideHaulVolume(
  repo: AgentRepo, cfg: ResolvedConfig, callSign: string, linked: FrameRow | undefined,
): Promise<HaulVolumeDecision> {
  if (linked && (await hasPreCutoverReview(repo, linked.frameId))) {
    return { volumeTenths: 0, source: "PRE_CUTOVER", loadTicket: null };
  }
  if (
    linked && linked.netVolumeTenths != null && linked.volumeInBounds !== false &&
    !(await hasHaulReview(repo, linked.frameId))
  ) {
    return { volumeTenths: linked.netVolumeTenths, source: "ENTERED", loadTicket: linked.loadTicket };
  }
  return { volumeTenths: nominalTenths(cfg, callSign), source: "ESTIMATED", loadTicket: null };
}
```

`onDumpedAtHopper` checks `decision.source === "PRE_CUTOVER"` after resolving the aggregate and plant (the decision comes from `hasPreCutoverReview` on the linked frame, with no timestamp comparison in the agent; so an unrouted *and* pre-cutover frame still raises `DUMP_UNROUTED`, not silently nothing — Requirement 2.5 and Requirement 12 are independent and both apply), and when true: writes no `tonnage_log` row, does not call `addInventory`, pushes no `tonnage`/`inventory` event, and returns. The Haul Review Alert was already raised at `LOADED` time by `IngestService`, its only owner, so no alert work happens here for this case — it stays `ACTIVE`/unlinked until a dispatcher acknowledges it (Req 4.5), which is exactly `acknowledgeAlert`'s existing behavior for an alert with no `tonnageLogId`.

### Unrouted dump handling

```typescript
// src/server/agent/inventory.ts, inside onDumpedAtHopper
const aggregate = aggregateForSource(linked ? linked.sourceCode : h.source) ?? aggregateForSource(h.source);
const plant = plantForDestination(h.destination);
if (!aggregate || !plant) {
  await raiseDumpUnrouted(repo, {
    callSign: h.callSign, frameId, sourceCode: linked ? linked.sourceCode : h.source,
    destCode: h.destination, createdAt: frameTs,
  }, events);
  return; // no tonnage_log row, no inventory change (Req 12.1)
}
```

`raiseDumpUnrouted` (new, in `src/server/agent/alerts.ts`, beside `raiseTonnageReview`) inserts one `alerts` row with `type: "DUMP_UNROUTED"`, keyed by `frameId` through the existing `uq_alerts_type_frame` unique index, so a duplicate `DUMPED_AT_HOPPER` delivered over both HTTP and VHF (deduplicated by Frame ID at the `insertFrame`/`insertPosition` layer already, per radio-kiro Req 19) can only ever produce one alert row even if `onDumpedAtHopper` somehow ran twice for the same frame — it cannot, because a duplicate Frame ID returns `duplicate: true` from `commonStep` before `onDumpedAtHopper` is reached, but the unique index is the belt-and-suspenders guarantee Requirement 12.3 asks for.

The requirement to "still consume the open `LOADED` frame" (Req 12.8) is already true of the existing code: the `truck.openLoadedFrameId` is cleared (`await repo.upsertTruck({ callSign: h.callSign, openLoadedFrameId: null })`) *before* the aggregate/plant check runs, and that line is unchanged.

### Plant Picker screen

Opened from `DriverController.tapStatus` when the stored route has no usable destination:

```typescript
// src/driver/ui/driver-controller.ts, tapStatus's DUMPED_AT_HOPPER branch
case StatusCode.DUMPED_AT_HOPPER: {
  const route = m.session.getRoute();
  const sourceIsQuarry = route?.source === SourceCode.TAPANA_QTZ || route?.source === SourceCode.MARACAS_LMS;
  if (!route?.destination || !sourceIsQuarry) return { kind: "open", screen: "plantPicker" };
  return this.transmit(code, () => this.buildAndSend(m.assembler.buildStatus(code)));
}
```

`PlantPicker.tsx` (new, `src/driver/ui/PlantPicker.tsx`) is a registered screen like `HaulEntry`:

- **Controller surface.** `plantPickerDefaults(): { source: number | null; destinationChoices, ...}` and `confirmPlantPicker(input: { source: number; destination: number }): Promise<StatusTapResult>`, mirroring `haulEntryDefaults`/`confirmHaulEntry`. `confirmPlantPicker` calls `m.session.setRoute({ source, destination })`, then sends `DUMPED_AT_HOPPER` through the existing `buildStatus`/`transmit` path, and only persists the route after the frame reaches the Transport Selector (same ordering rule as `confirmHaulEntry`'s tonnage persistence) — a failed send leaves the route unchanged so the picker reopens next tap (Req 11.3 "leaves the route unchanged" extends naturally to a failed send, not only an explicit Cancel).
- **Layout.** A `<main data-screen="PlantPicker">` with a title, an optional quarry `Select` (shown only when `sourceIsQuarry` is false — including "no route yet", so a first-ever `DUMPED_AT_HOPPER` tap asks for both in one screen), a plant `Select` listing the six `DestinationCode` entries excluding `DOWNLINK` (reusing `RouteSelector.tsx`'s `optionsOf`/`formatCode` helpers), a Confirm button and a Cancel button that calls `onClose()` with no side effect (Req 11.3). Confirm is disabled until a plant is chosen (and a quarry, when shown).
- **Touch targets and layout budget.** Confirm/Cancel and the two `Select` triggers are drawn at `--size-status-button` (64 px), matching Requirement 11.7's 64 px floor and `scale.size.statusButton` already used elsewhere; a new `PlantPicker.module.css` follows `HaulEntry.module.css`'s grid-with-`100dvh`/`overflow-y:auto` pattern so it fits 360×640 and 640×360 without scrolling in the normal case (two selects plus two buttons is a strictly smaller budget than `HaulEntry`'s keypad+value+source+ticket+buttons, which already fits per `layout-budget.ts`'s documented math).
- **Focus.** Opens with focus on its `<h1>` via the existing `ScreenFocus` mechanism (no change needed there — it is generic over `data-screen`). On close (Confirm or Cancel), focus returns to the `DUMPED_AT_HOPPER` status button: `DriverShell`'s `closeScreen` already just clears `screen` and lets `Main` re-render, and the status button that was tapped keeps DOM identity across that render (same pattern Requirement 11.7 asks for, already true of `HaulEntry`'s "Cancel returns to Main" — no code change needed beyond *not* calling `.focus()` anywhere else).
- **Registration.** `DriverScreenId` gains `"plantPicker"`; `SCREEN_RENDERERS.plantPicker = (props) => createElement(PlantPicker, props)`; `src/design/screens.ts` gains `{ id: "PlantPicker", app: "driver", module: "src/driver/ui/PlantPicker.tsx" }` (Req 11.8, 13.2).

## Components and Interfaces

### Protocol (`src/protocol/`)

| File | Change |
|---|---|
| `types.ts` | `LoadedPayload.tonnageTenths` → `volumeTenths`; `LoadedPayload.scaleTicket` → `loadTicket`. Doc comment updated to cite this spec (Req 2.3). |
| `loaded-payload.ts` | `encodeLoadedPayload`/`decodeLoadedPayload` renamed fields only; byte offsets, `LOADED_FIXED_LEN`, `MAX_SCALE_TICKET_LEN`, and the character-set check are untouched (Req 2.1, 2.2, 2.4). |
| `constants.ts` | No change to values; `MAX_SCALE_TICKET_LEN` keeps its name since Requirement 16.2 only supersedes the *unit* of the first field, and the ticket field's byte format is unchanged (Decision 7). |

### Driver App (`src/driver/`)

| File | Change |
|---|---|
| `haul-validation.ts` | Renamed exports: `TonnageBoundsTenths` → `HaulVolumeBoundsTenths`, `TonnageError` → `HaulVolumeError`, `validateEntry`/`tonnageEntryMessage` keep their names (generic enough) but call new `haulVolumeMessages` instead of `tonnageMessages`; `boundsFromTons` keeps its name (Decision 8: the Seed File key is still `minTons`/`maxTons`). `validateScaleTicket` → `validateLoadTicket` reusing the same regex and length constant, message text updated to "load ticket number." |
| `frame-assembler.ts` | `buildLoaded(payload?: LoadedPayload, source?)` unchanged signature; the payload it is passed now carries `volumeTenths`/`loadTicket` (type-level change only, propagated from `driver-controller.ts`). |
| `session-store.ts` | `LAST_TONNAGE_KEY` → `LAST_HAUL_VOLUME_KEY = "ghostlink_last_haul_volume"`; `getLastTonnageTenths`/`setLastTonnageTenths` → `getLastHaulVolumeTenths`/`setLastHaulVolumeTenths`, same shape. `DriverController.doInit()` (or a one-line addition to `SessionStore`'s constructor path) removes the old `ghostlink_last_tonnage` key once, unconditionally, on first read after this change ships, satisfying Req 2.6 ("replace the stored last entered haul quantity... because the stored value is in tonnes") without ever parsing the old value as a haul volume. |
| `ui/driver-controller.ts` | `HaulEntryDefaults.tenths`/`HaulEntryInput.tenths` keep their field name `tenths` (already unit-agnostic — it is Haul Volume Tenths now); `confirmHaulEntry` calls `session.setLastHaulVolumeTenths`; the `DUMPED_AT_HOPPER` branch of `tapStatus` gains the plant-picker gate described above; `plantPickerDefaults`/`confirmPlantPicker` are added. |
| `ui/HaulEntry.tsx` | Label text from `haulLabels` (renamed fields, see Copy below); the `withNumerals`/`tenthsToEntry` helpers are unit-agnostic already (they just format tenths) and need only their regex literal `t\b` → `yd³` updated to match the new unit suffix in messages. |
| `ui/PlantPicker.tsx` (new) | Described above. |
| `ui/screen-router.ts`, `src/design/screens.ts` | `plantPicker`/`PlantPicker` entries added. |

### Server: ingest and agent (`src/server/ingest/`, `src/server/agent/`)

| File | Change |
|---|---|
| `ingest-service.ts` | `checkTonnage` → `checkHaulVolume` (same logic, reads `f.body.payload.volumeTenths`); new `isPreCutover` private method; `runTransaction` raises the Haul Review Alert for either an out-of-bounds *or* a pre-cutover `LOADED` frame (two causes, one alert type, distinguished by the `detail` shape — `{ reportedTenths, minTenths, maxTenths }` vs `{ preCutover: true }`). |
| `agent/inventory.ts` | `decideTonnage` → `decideHaulVolume` (shown above); `nominalTenths` unchanged (still reads `minTons`/`maxTons`/`nominalTons` config keys, Decision 8); `onDumpedAtHopper` gains the `DUMP_UNROUTED` branch and the `PRE_CUTOVER` short-circuit, which `decideHaulVolume` selects via `hasPreCutoverReview` (no cutover read, no timestamp comparison here); `TonnageDecision` → `HaulVolumeDecision`. |
| `agent/alerts.ts` | `raiseTonnageReview`/`hasTonnageReview`/`linkTonnageReview` keep their names (Decision 8: `TONNAGE_REVIEW` is the wire name) but their `TonnageReviewInput` grows an optional `preCutover?: true` alternative to `reportedTenths/minTenths/maxTenths`; new `hasPreCutoverReview(repo, loadedFrameId)` beside `hasTonnageReview`, true when a `TONNAGE_REVIEW` alert on that frame has `detail.preCutover === true`; new `hasPreCutoverReview(repo, loadedFrameId)` beside `hasTonnageReview`, true when a `TONNAGE_REVIEW` alert on that frame has `detail.preCutover === true`; new `raiseDumpUnrouted(repo, input, events)` sibling function. |
| `agent/corrections.ts` | `tonnageBoundsTenths` unchanged (reads `minTons`/`maxTons`); `MAX_TENTHS` unchanged; `applyCorrection`'s error messages route through the renamed `src/copy/alert-text.ts`/`terms.ts` functions so they say "haul volume" instead of "tonnage" (Req 10.6) without any logic change. |
| `db/schema.ts` | `ALERT_TYPES` gains `"DUMP_UNROUTED"`. `frames.netTonnageTenths`/`scaleTicket` column *names* are unchanged (Decision 8 extends to column names, since they are storage identifiers); only their TypeScript-facing aliases in `FrameRow`/`NewFrame` (in `agent-repo.ts`) are renamed to `netVolumeTenths`/`loadTicket` for readability in new code — the Drizzle column key strings (`"net_tonnage_tenths"`, `"scale_ticket"`) are untouched. |

### Server: configuration (`src/server/config/`)

| File | Change |
|---|---|
| `config-repo.ts` | `ConfigRepo` gains `readHaulUnitCutoverAt(): Promise<number | undefined>`. |
| `drizzle-config-repo.ts` | Implements it with one `SELECT int_value FROM cfg_meta WHERE key = 'haul_unit_cutover_at'`. |
| `memory-config-repo.ts` | Implements it by reading an in-memory field, defaulting to `undefined` (no cutover configured), so existing tests that never call a setter keep today's behavior: every frame is treated as post-cutover. A new `setHaulUnitCutoverAt(at: number)` test helper lets `tests/server/*.test.ts` exercise the pre-cutover path without a real migration. |
| `config-schema.ts` | `ResolvedConfig["derived"]` gains `haulUnitCutoverAt: number | undefined`, populated by `ConfigProvider` (not by `validateConfig`, since it is not part of `SystemConfig` — it is deployment metadata, not configuration). |
| `config-provider.ts` | Reads `readHaulUnitCutoverAt()` once alongside the existing config load in the `DATABASE` source path, attaches it to `derived`; the `SEED_FILE`/`SNAPSHOT` sources leave it `undefined` (no cutover applies before the database is ever reached — consistent with "before migration 0005 runs, no cutover is configured"). |

### Dashboard (`src/dashboard/`)

| File | Change |
|---|---|
| `settings/units.ts` | `UNIT_SPECS.t.symbol` changes from `"t"` to `"yd³"`; `decimals`/`minDecimals`/`integer` unchanged (still tenths). The `SettingsUnit` key stays `"t"` internally (Decision 8 extends to this internal key, which never reaches the UI — only `symbol` does). |
| `settings/parts.ts` | `tons()` helper keeps its name and its `unit: "t"` (which now displays as `yd³`); no structural change. `lowStock`'s `tons` field likewise. |
| `panels/tonnage-model.ts`, `TonnageLog.tsx`, `TonnageCorrectionDialog.tsx`, `InventoryPanel.tsx`, `inventory-model.ts`, `quantity.ts`, `fleet-model.ts` | Every literal `"t"` passed to `formatQuantity`/`quantityParts`/`formatQuantity` becomes `"yd³"`. `tonnage-model.ts` keeps its filename and most identifiers (`TonnageRow`, `buildTonnageRows`, `cumulativeByRoute`) per Decision 8, but comments and the one Settings-facing type (`TonnageConfig`) are updated to say "haul volume" where Requirement 10 requires user-visible text to change; the file's logic is untouched. |
| `console/layout.ts` | `LOG_TABS` keeps the internal tab id `"TONNAGE"` (Decision 8: internal identifiers unchanged; `logs:TONNAGE` slot key, `/api/tonnage` routes and the event type all key off this string already) but the **label** shown on the tab control comes from `dashboardLabels`/`tonnageLabels` in `terms.ts`, which changes from `"TONNAGE"` to `"HAULS"` (Req 10.2). `Console.tsx`'s tab-building code already maps `LOG_TABS` ids through a label lookup for the `Tabs` primitive, so only the label string changes, not the id. |
| `ui/alerts/severity.ts` | `ALERT_TYPE_NAMES` gains `"DUMP_UNROUTED"`; `SEVERITY_BY_TYPE.DUMP_UNROUTED = "warning"`; `alertTypeLabel` gains the override map described in "What the code showed" so `TONNAGE_REVIEW` displays "HAUL REVIEW" and `DUMP_UNROUTED` displays "UNROUTED DUMP" while both keep their wire names. `hasOpenAction` is unchanged (`DUMP_UNROUTED` has no correction dialog, per Decision 13 — it returns `false` for the new type, same default as every type besides the two review alerts). |
| `fleet-state.ts` | `alertDetail`'s `"TONNAGE_REVIEW"` case branches on `d.preCutover === true` to produce the cutover sentence instead of the bounds sentence (both calling into renamed `src/copy/alert-text.ts` functions); gains a `"DUMP_UNROUTED"` case calling a new `dumpUnroutedDetail` function. |
| `panels/open-actions.ts` | `resolveOpen` gains no new branch for `DUMP_UNROUTED` (Decision 13: it is informational only, no correction dialog); its existing `default: return null` already makes `OPEN` a no-op button for any type `hasOpenAction` excludes, and `hasOpenAction` already excludes it. |

### Copy (`src/copy/`)

| File | Change |
|---|---|
| `terms.ts` | `netTonnage` → removed, replaced by `haulVolume`/`haulVolumePlural` (Req 10.1); `scaleTicketNumber` → removed, replaced by `loadTicketNumber`; `tonnageLabels` → `haulLabels` is extended in place with the Log panel's labels (table/routes/route/total/estimated/tonnage→haulVolume/source/scaleTicket→loadTicket/action/noSource/audit/auditTime/dispatcher/oldTonnage→oldHaulVolume/newTonnage→newHaulVolume) merged into the existing `haulLabels` object used by `HaulEntry.tsx`, since both named the same Haul concept under two different objects before this change; `tonnageDialogLabels` → `haulVolumeDialogLabels` (title "CORRECT HAUL VOLUME", per Req 10.2); `tonnageMessages` → `haulVolumeMessages` (same four messages, "Net tonnage" → "Haul volume", unit literal `t` → `yd³`); `tonnageOutOfRange` → `haulVolumeOutOfRange` (same shape, used by a Settings-adjacent path). `SPOKEN_UNITS` gains `"yd³": "cubic yards"` (Req 13.8, Decision 9) alongside the existing `t`/`m³`/`deg` entries — `t` stays mapped to `"tonnes"` for backward compatibility of any code path that still passes it (none should, post-change, but the mapping is harmless to keep and avoids a dead branch check). |
| `format.ts` | `formatQuantity(tenths: number, unit: "t" | "m³")` → `formatQuantity(tenths: number, unit: "yd³" | "m³")`. Every call site updated per the tables above. (`"t"` is dropped entirely from the type, which is how `tests/design` or a type-check step would catch a missed call site — see Testing Strategy.) |
| `alert-text.ts` | `tonnageReviewDetail` → `haulReviewDetail`, gains the `preCutover` branch; `tonnageEntryMissingMessage` → `haulEntryMissingMessage`; new `dumpUnroutedDetail(callSign, frameId, sourceCode, destCode, frameTs)` producing the object/condition/action text of Requirement 12.6, reusing `formatCode`/`formatLocalTime` from the same module family. |
| `settings-parts.ts` | `vehicleClasses.nominalTons.label` "Nominal tonnage" → "Nominal haul volume"; `minTons`/`maxTons` labels → "Minimum haul volume"/"Maximum haul volume"; `callSigns.nominalTons.label` likewise; `lowStock.tons.label` "Threshold" is already unit-free and unchanged; `vehicleClasses.summary` "tonnage limits" → "haul volume limits." |
| `settings-forms.ts` | `tonnage_log: "tonnage log entries"` stays as the human name of the *table* shown in a confirmation dialog (Decision 8 — this is describing the stored table `tonnage_log` by its internal name in an admin-facing but technical context; left unchanged since Requirement 10.5 explicitly keeps the table name, and this string is literally that name with "entries" appended, not a general user-facing label for the Haul Log concept — it only appears in the Settings "entity count" confirmation copy, not in the Dashboard's dispatcher-facing Hauls tab). |

### Database (`src/server/db/schema.ts`, migration)

`alerts.type` enum gains `'DUMP_UNROUTED'`. No table is renamed (Decision 8, Req 10.5). `cfg_meta` gets one new row via the custom data migration `0005`, no schema change to that table. The user's real database already has `0000`-`0003` applied.

```typescript
// src/server/db/schema.ts
export const ALERT_TYPES = [
  "LOW_STOCK", "HYDRATION_WARNING", "HYDRATION_EXPIRY", "TONNAGE_REVIEW", "VOLUME_REVIEW", "DUMP_UNROUTED",
] as const;
```

Migration steps, run in order:

```powershell
npm run db:generate -- --name haul_dump_unrouted   # 0004: enum ALTER TABLE only, never edited
npx drizzle-kit generate --custom --name haul_unit_cutover   # 0005: empty file, then write the INSERT IGNORE
```

`0004` is the same pattern `0001_pour_returned_concrete.sql` used to add `VOLUME_REVIEW`, plus `drizzle/meta/0004_snapshot.json`. `0005` holds only the `INSERT IGNORE` shown above. Migrations `0000`-`0003` and the generated `0004` are not touched.

## Data Models

### Frame Protocol `LOADED` payload (unchanged bytes, renamed fields)

```typescript
// src/protocol/types.ts
export interface LoadedPayload {
  /** Haul Volume Tenths (0.1 yd³ units), big-endian uint16. Was tonnageTenths. */
  volumeTenths: number;
  /** Load Ticket Number, 0-16 ASCII letters/digits/hyphen. Was scaleTicket. */
  loadTicket: string;
}
```

### `cfg_meta` rows

| key | int_value | meaning |
|---|---|---|
| `version` | Configuration Version | unchanged (admin-maps) |
| `seeded` | 0 or 1 | unchanged (admin-maps) |
| `haul_unit_cutover_at` | Unix seconds | new: the instant custom migration `0005` ran on this database; written once with `INSERT IGNORE` and never updated |

### `alerts.type` (MySQL enum, generated migration 0004)

`'LOW_STOCK' | 'HYDRATION_WARNING' | 'HYDRATION_EXPIRY' | 'TONNAGE_REVIEW' | 'VOLUME_REVIEW' | 'DUMP_UNROUTED'`

A `TONNAGE_REVIEW` row's `detail` JSON column now holds one of two shapes:

```typescript
type HaulReviewDetail =
  | { reportedTenths: number; minTenths: number; maxTenths: number }
  | { preCutover: true };
```

A `DUMP_UNROUTED` row stores `callSign`, `frameId` (unique with the type via `uq_alerts_type_frame`), and in `detail`: `{ sourceCode: number; destCode: number }` (the frame's timestamp is already a top-level `createdAt`, so Requirement 12.2's "frame timestamp" is `alerts.createdAt`, consistent with every other alert).

### `TonnageLogRow` / `FrameRow` (TypeScript aliases over unchanged columns)

```typescript
// src/server/db/agent-repo.ts — column names unchanged, field names clarified
export interface FrameRow {
  // ...
  netVolumeTenths: number | null;   // column net_tonnage_tenths
  loadTicket: string | null;        // column scale_ticket
  volumeInBounds: boolean | null;   // column tonnage_in_bounds
}
export interface TonnageLogRow {
  // ...
  volumeTenths: number;             // column tonnage_tenths
  volumeSource: "ENTERED" | "ESTIMATED"; // column tonnage_source — no PRE_CUTOVER value stored, since that case writes no row
  loadTicket: string | null;        // column scale_ticket
}
```

`volumeSource` never stores `"PRE_CUTOVER"`: that decision short-circuits before any `tonnage_log` row is written, so the column's two existing values are sufficient and the column needs no enum change.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Prework reflection

The prework (run with the `prework` tool against this feature's 16 requirements) classified most acceptance criteria as PROPERTY: the Haul Volume unit change is pure data-transformation logic (format/parse round trips, bounds checks, migration row counts, alert raising as a function of frame fields) with a large input space (every tenths value 0-65535, every combination of source/destination codes, every pre/post-cutover timestamp). A minority were EXAMPLE (specific screen layout facts, specific copy strings, the deployment doc's existence) or not testable (aesthetic/organizational criteria). After the initial pass, these redundancies were removed by reflection:

- A candidate "`decodeLoadedPayload` rejects a payload of the wrong length" property was folded into the round-trip property (Property 3 below): the round trip already implies that every byte sequence produced by `encodeLoadedPayload` decodes back, and the "wrong length is rejected" half is a boundary case of the existing protocol-level length check that radio-kiro's Property 7-equivalent already covers at the frame level — not a new behavior this spec introduces.
- Two near-duplicate "stockpile equals sum of log entries" candidates (one phrased per-plant, one phrased per-plant-per-aggregate) were merged into Property 9, since the per-plant phrasing is the general case and the per-aggregate phrasing is the same statement with the aggregate dimension named explicitly — stating it once with both dimensions as free variables subsumes both.
- A candidate "the Haul Entry Screen's prefill equals the nominal load when no last haul volume exists" was folded into Property 6 (`prefillTenths`) rather than kept separate, since that is one of the two branches the single property already quantifies over.
- A candidate "applying a `DUMPED_AT_HOPPER` frame twice changes the stockpile once" was merged into Property 10 (idempotent re-ingest), since Frame ID deduplication is one mechanism and "changes the stockpile once" is its direct, equivalent observable consequence — testing both the mechanism and the consequence as separate properties would exercise the same code path twice.
- A candidate "the plant picker's Select lists exactly six plants" was downgraded from PROPERTY to EXAMPLE: the six `DestinationCode` entries excluding `DOWNLINK` is a fixed, small, enumerable set with no meaningful input variation — an example-based unit test subsumes a property test here (per the PBT decision guide: "would 100 iterations find more bugs than 2-3? No").

### Property 1: Haul volume quantity round trip

For any integer Haul Volume Tenths from 0 to 65535 and either unit `"yd³"` or `"m³"`, parsing the text produced by `formatQuantity(tenths, unit)` back through a parser that accepts that unit's format returns the original tenths value.

**Validates: Requirements 1.3, 14.1**

### Property 2: Settings unit round trip

For any value a `yd³` field of the Settings Form can hold (a non-negative integer tenths value within the type's range), `displayToStored(storedToDisplay(value / 10), "t")` (the `SettingsUnit` key `"t"` now displaying as `yd³`) returns a value equal to `value / 10`.

**Validates: Requirements 8.7, 14.1**

### Property 3: `LOADED` payload round trip

For every valid `LoadedPayload` (`volumeTenths` an integer from 0 to 65535, `loadTicket` 0-16 characters of `[A-Za-z0-9-]`), `decodeLoadedPayload(encodeLoadedPayload(p))` returns a payload equal to `p`.

**Validates: Requirements 2.1, 2.3, 2.8**

### Property 4: `encodeLoadedPayload` enforces no Haul Volume Bounds

For any `volumeTenths` from 0 to 65535 and any Haul Volume Bounds (including bounds that exclude `volumeTenths`), `encodeLoadedPayload` succeeds and produces the same bytes it would with no bounds at all; only a `volumeTenths` outside `[0, 65535]` or a malformed `loadTicket` raises.

**Validates: Requirements 2.4**

### Property 5: Haul Entry acceptance rule

For any entered text and any Haul Volume Bounds, `validateEntry` (operating on tenths) accepts if and only if the text parses to a positive integer multiple of 0.1 yd³ within the inclusive bounds; every rejection names the entered value and the violated bound in `yd³`.

**Validates: Requirements 3.4, 3.5, 3.10**

### Property 6: Haul Entry prefill rule

For any stored last Haul Volume (present or absent) and any Nominal Load (present or absent) for a call sign, `prefillTenths` returns the stored last Haul Volume when one exists, otherwise the Nominal Load converted to tenths, otherwise `null`.

**Validates: Requirements 3.3**

### Property 7: Config bounds and multiple-of-0.1 validation

For any candidate `SystemConfig` dump Vehicle Class block, `validateConfig` rejects it if and only if the Nominal Load, a Haul Volume Bound, or a low-stock threshold is negative, is not a multiple of 0.1, or violates `min ≤ nominal ≤ max`; every rejection names the field and the unit `yd³`.

**Validates: Requirements 8.4, 14.1**

### Property 8: Pre-cutover `LOADED` frame adds nothing and is flagged

For any dump truck call sign, any `LOADED` frame whose Unix timestamp is strictly before the configured Haul Unit Cutover Time, and any subsequent `DUMPED_AT_HOPPER` frame for the same call sign that would otherwise link it, the resulting Stockpile levels and Haul Log are identical to running the same frame sequence with the `LOADED` frame omitted entirely, and exactly one Haul Review Alert naming that frame and the cutover is raised.

**Validates: Requirements 2.5, 4.4, 4.5, 5.2, 6.1**

### Property 9: Stockpile equals the sum of its Haul Log entries

For any sequence of valid `LOADED`/`DUMPED_AT_HOPPER` frame pairs applied to the Kiro Crew Agent (excluding any pre-cutover `LOADED` frame, per Property 8), the Stockpile level of a plant and aggregate equals the sum of the Haul Volume Tenths of every Haul Log entry for that plant and aggregate.

**Validates: Requirements 5.1, 5.2, 5.3, 6.1**

### Property 10: Re-ingesting a frame changes the Stockpile once

For any valid `DUMPED_AT_HOPPER` frame and any number of times the same frame bytes are submitted to the Ingest Endpoint (over either channel), the Stockpile level changes by the frame's Haul Volume exactly once, and every resubmission after the first returns the `duplicate` outcome with no further change.

**Validates: Requirements 5.1, 5.2**

### Property 11: Out-of-bounds Haul Volume is accepted and flagged, never rejected

For every `volumeTenths` from 0 to 65535 and any Haul Volume Bounds that exclude it, a `LOADED` frame carrying `volumeTenths` is accepted by the Ingest Endpoint with HTTP status 200, the frame row is stored, and exactly one Haul Review Alert is raised in the same transaction.

**Validates: Requirements 4.1, 4.2, 4.3, 14.3**

### Property 12: Haul Volume Correction changes the Stockpile by exactly the difference

For any Haul Log entry with a current Haul Volume and any new in-bounds Haul Volume, applying a Haul Volume Correction changes the Stockpile of the entry's plant and aggregate by exactly `new - old`, sets the Haul Volume Source to `ENTERED`, marks the entry corrected, and writes one Haul Volume Audit Entry recording the old and new values; submitting the same Correction ID again makes no further change and returns the same result.

**Validates: Requirements 7.2, 7.4, 14.2**

### Property 13: Invalid or out-of-bounds Haul Volume Correction changes nothing

For any Haul Volume Correction whose new Haul Volume lies outside the entry's Vehicle Class bounds, or whose dispatcher name is empty or longer than 64 characters, the REST API returns HTTP 400, and the Haul Log entry, the Stockpile and the audit table are left exactly as they were.

**Validates: Requirements 7.5**

### Property 14: Unrouted `DUMPED_AT_HOPPER` writes no Haul Log entry or Stockpile change

For any `DUMPED_AT_HOPPER` frame whose resolved source (after considering a linked `LOADED` frame's source) is not one of the two quarry codes, or whose destination is not one of the six plant codes, no Haul Log entry is created, no Stockpile changes, and exactly one Unrouted Dump Alert is raised naming the call sign, Frame ID, source code, destination code and frame timestamp.

**Validates: Requirements 12.1, 12.2**

### Property 15: At most one Unrouted Dump Alert per Frame ID

For any `DUMPED_AT_HOPPER` frame submitted any number of times (including once over each channel), at most one Unrouted Dump Alert exists for that Frame ID afterward.

**Validates: Requirements 12.3**

### Property 16: A routed `DUMPED_AT_HOPPER` never raises an Unrouted Dump Alert

For any `DUMPED_AT_HOPPER` frame whose resolved source is a quarry code and whose destination is a plant code, no Unrouted Dump Alert is raised, regardless of the carried Haul Volume or Haul Volume Source.

**Validates: Requirements 12.9**

### Property 17: Plant Picker gate agrees with the stored route

For any stored route (absent, with a non-quarry source, or with a quarry source and a plant destination), tapping `DUMPED_AT_HOPPER` opens the Plant Picker screen if and only if the route is absent or its source is not a quarry code; otherwise the frame is sent at once with no screen opened.

**Validates: Requirements 11.1, 11.6**

### Property 18: Plant Picker confirm stores the route and sends; cancel leaves it unchanged

For any Plant Picker input (a chosen plant, and a chosen quarry when one was required) and any prior stored route, confirming stores the chosen plant (and quarry, if chosen) as the route and sends a `DUMPED_AT_HOPPER` frame carrying that destination; cancelling, or a confirm whose send fails, leaves the stored route exactly as it was before the screen opened and sends nothing.

**Validates: Requirements 11.2, 11.3, 11.4, 11.5**

### Property 19: Settings round trip continues to hold with `yd³` values

For any valid `SystemConfig` whose dump Vehicle Class, call sign and low-stock fields are populated with `yd³`-scale values, converting it with `toRows` and back with `fromRows` (admin-maps Property 1) produces an equivalent configuration, with no change to the round-trip guarantee from relabelling the unit.

**Validates: Requirements 8.11**

## Error Handling

- **Pre-cutover ingest failure modes.** `isPreCutover` reads `cfg.derived.haulUnitCutoverAt`, which is `undefined` until migration `0005` has run and `ConfigProvider` has reloaded. Before that moment every frame is treated as post-cutover (the existing, pre-this-spec behavior), so a server that has not yet migrated never spuriously flags a frame — it simply has not adopted the new rule yet, which is safe because the old rule (tonnes, no cutover concept) was itself correct for frames sent before this deploy.
- **Pre-cutover and out-of-bounds together.** A `LOADED` frame can be both before the cutover and (if read as tenths-of-a-yard) outside the Vehicle Class's tenths-of-a-yard bounds. `IngestService.isPreCutover` is checked first; when true, the alert's `detail` is `{ preCutover: true }` and the bounds check's `reportedTenths`/`minTenths`/`maxTenths` are not computed or stored for that frame, since Decision 3 treats the pre-cutover case as the only fact that matters (a dispatcher does not need both reasons — the frame is being rebooked by hand either way).
- **Unrouted and pre-cutover together.** `onDumpedAtHopper` runs the unrouted check first and the `PRE_CUTOVER` check second, and both can independently fire: a pre-cutover `DUMPED_AT_HOPPER` with no plant destination has the Haul Review Alert (raised by `IngestService` at `LOADED` time, already done) and the Unrouted Dump Alert (raised by `onDumpedAtHopper` at `DUMPED_AT_HOPPER` time), because they alert on independent defects (wrong-era data vs. missing routing) and Requirement 12.1's "SHALL write no Haul Log entry and no Stockpile change" must hold regardless of which other defect is also present — the two early-return branches in `onDumpedAtHopper` are both reachable and both terminate the function before any write, so there is no ordering conflict, only two independent alerts.
- **Correction and alert resolution ordering.** `resolveTonnageReview` (kept name) already resolves `ACTIVE`/`ACKNOWLEDGED` Haul Review Alerts linked to an entry; a pre-cutover alert has no linked `tonnageLogId` (no entry was ever created) and is therefore never auto-resolved by a correction — it stays open until a dispatcher explicitly acknowledges it via `acknowledgeAlert`, which already handles an alert with no linked entry (this is the existing `tonnageEntryMissingMessage`/`OPEN`-with-no-entry path in `open-actions.ts`, reused unchanged for the pre-cutover case too, since both describe "this alert's haul was never booked").
- **Migration `0004`/`0005` failure or partial application.** The two changes live in separate files, so a failure in one cannot leave the other half-written. MySQL commits DDL implicitly, so `0004` stays applied if `0005` fails, and the next run of the migrator retries only `0005`. The cutover row is absent until `0005` succeeds, and until then ingest treats every frame as post-cutover (first bullet), which is the pre-change behavior. `0005` is `INSERT IGNORE`, so a retry, a server restart, or a replay against a database that already has the row leaves the original cutover instant unchanged and raises no duplicate-key error. If the row exists with a wrong value, correcting it is a manual `UPDATE` by the administrator, never a re-run of the migration.
- **Settings values left in tonnes-as-numbers after migration (Req 9.5).** `validateConfig` has no way to know that an existing `20` for `nominalTons` meant 20 tonnes rather than 20 cubic yards — the schema has no unit tag on the number. The design accepts this: the migration performs no value rewrite (Decision 4), the Settings Area simply displays the same number with a new unit suffix, and `docs/deploying-haul-cubic-yards.md` (new, see below) instructs the administrator to review and correct the Vehicle Class, Nominal Load and low-stock values immediately after deploy — this is a deployment runbook step, not a code-enforced invariant, because no code change can distinguish "a tonnage that happens to be numerically valid as a cubic-yard bound" from "a genuine cubic-yard bound."
- **Driver App reload before deploy completes.** If a phone reloads and fetches `/api/config` from a server that has migrated but a different phone has not yet reloaded (Req 9.7), the not-yet-reloaded phone's queued pre-cutover `LOADED` frame is still accepted (frame bytes are protocol-identical regardless of which unit the number means), and the Haul Unit Cutover Time comparison on the server is what classifies it correctly — no Driver App version skew can cause data loss, only a delay in when the dispatcher is told to book a particular haul by hand.

## Testing Strategy

**Unit and integration tests** (Vitest, `tests/<area>/*.test.ts`, updated or added in the same change per the testing rule):

- `tests/protocol/payloads.test.ts`, `tests/protocol/protocol-spec.test.ts` — renamed field assertions (`volumeTenths`, `loadTicket`); the CRC known vector (`0x29B1` for `"123456789"`) is untouched and re-asserted to show the frame layer is unaffected.
- `tests/driver/haul-validation.test.ts` — renamed exports; new cases for the `yd³` message text and for `validateLoadTicket`.
- `tests/driver/session-store.test.ts` — the new key `ghostlink_last_haul_volume`, and a case asserting the old `ghostlink_last_tonnage` key is never read as a haul volume after this change (Req 2.6).
- `tests/driver/driver-controller.test.ts` — the `plantPicker` open-screen gate (Property 17) as example cases: no route, non-quarry source, full route; `confirmPlantPicker` send/cancel/failed-send cases (Property 18 examples); `confirmHaulEntry` persists to the new storage key.
- `tests/server/inventory.test.ts`, `tests/server/corrections.test.ts` — renamed `decideHaulVolume`/`HaulVolumeDecision` assertions; new pre-cutover examples (linked `LOADED` frame with a pre-cutover alert seeded in the repo, linked frame without one, not linked), with no cutover configured in the agent test; new `DUMP_UNROUTED` examples for each of: no destination, a non-plant destination, no source, a non-quarry source, and a duplicate frame (Req 14.4).
- `tests/server/ingest-service.test.ts` — `checkHaulVolume` renamed assertions; a new pre-cutover `LOADED` frame example asserting `tonnageInBounds: null` is stored and one Haul Review Alert with `detail.preCutover: true` is raised.
- `tests/server/out-of-bounds-tonnage.property.test.ts` → renamed `out-of-bounds-haul-volume.property.test.ts`, implementing Property 11.
- `tests/server/tonnage-correction.property.test.ts`, `tests/server/correction-validation.property.test.ts` — updated unit literals (`"t"` → `"yd³"`), implementing Properties 12 and 13.
- `tests/server/low-stock.property.test.ts` — updated unit literals only; logic unchanged.
- `tests/integration/mysql-schema.test.ts` (gated by `MYSQL_TEST_URL`) — a new `describe` block applying migrations `0004` and `0005` to a throwaway database and asserting: the `alerts.type` enum accepts `'DUMP_UNROUTED'`; `cfg_meta` contains a `haul_unit_cutover_at` row with a plausible Unix-seconds value; executing the `0005` SQL a second time (simulating a retry or replay) leaves exactly one such row with the original `int_value` (Req 9.1, 9.2). A static check also asserts the generated `0004` SQL contains no `cfg_meta` statement.
- `tests/config/config-rows.test.ts`, `tests/config/config-schema.test.ts` — unit-label assertions updated; `validateConfig`'s multiple-of-0.1 and ordering rules re-asserted unchanged (Property 7 is the property-test counterpart).
- `tests/dashboard/settings-entities.test.ts`, `tests/dashboard/dashboard-units.test.ts` — `unit: "t"` display assertions become `unit: "yd³"`.
- `tests/dashboard/tonnage-correction.test.ts`, `tests/dashboard/alerts-inventory-logs.test.ts`, `tests/dashboard/alerts-inventory-logs-render.test.ts`, `tests/dashboard/fleet-state.test.ts` — unit literals, the `HAULS` tab label, the `DUMP_UNROUTED` alert row rendering and severity.
- `tests/design/checklist.test.ts` — the `PlantPicker` screen id registered and checked by `check:ui-review`.
- `tests/ui/screen-reader-copy.test.ts` — `"yd³"` spoken as `"cubic yards"` (Req 13.8).
- A copy-scan test in `tests/ui/` (new or extended) asserting no user-facing string for a dump haul or a Stockpile contains the literal `"t"` as a trailing unit, the word `"tonnage"`, `"tonnes"`, or `"scale"` (Req 10.7) — implemented as a static scan over the compiled copy modules' exported string/function literals, following the existing pattern of `tests/design/no-live-config.test.ts`'s static-scan style.

**Property-based tests** (fast-check, Vitest, minimum 100 runs — 500 for the `LOADED` payload round trip per the project testing rule — tag `Feature: haul-cubic-yards, Property N: <title>`):

- `tests/protocol/loaded-payload.property.test.ts` (new) — Property 3 (500 runs) and Property 4.
- `tests/copy/format.property.test.ts` (new, beside the existing `src/copy/format.ts`) — Property 1.
- `tests/dashboard/units.property.test.ts` (new) — Property 2.
- `tests/driver/haul-validation.property.test.ts` (renamed from the existing file) — Properties 5 and 6, replacing the tonnes-era assertions with the same generators over tenths (the file already generates arbitrary tenths and bounds; only the literal unit strings in assertion messages change).
- `tests/config/config-schema.property.test.ts` or an extension of `tests/server/config-changes.property.test.ts` — Property 7.
- `tests/server/pre-cutover-haul.property.test.ts` (new) — Property 8, generating arbitrary call signs, arbitrary pre/post-cutover timestamps, and arbitrary intervening frame sequences.
- `tests/server/inventory.property.test.ts` (existing, extended) — Property 9, with the pre-cutover case excluded per the property's own statement and covered separately by Property 8.
- `tests/server/ingest-idempotence.property.test.ts` (existing, extended) — Property 10.
- `tests/server/out-of-bounds-haul-volume.property.test.ts` (renamed) — Property 11.
- `tests/server/tonnage-correction.property.test.ts` (existing, extended) — Property 12.
- `tests/server/correction-validation.property.test.ts` (existing, extended) — Property 13.
- `tests/server/dump-unrouted.property.test.ts` (new) — Properties 14, 15 and 16, generating arbitrary source/destination code combinations including every quarry/plant/other value.
- `tests/driver/plant-picker.property.test.ts` (new) — Properties 17 and 18, generating arbitrary stored routes and arbitrary Plant Picker inputs including a failing send.
- `tests/config/config-rows.property.test.ts` (existing, extended with `yd³`-scale `arbConfig` values) — Property 19.

**Fixtures.** `tests/fixtures/test-config.ts` is updated so every dump truck Nominal Load, Haul Volume Bound and low-stock threshold is stated as a `yd³`-scale number with no value that reads as a plausible tonnage left unexamined (Req 14.5) — concretely, the fixture's existing `minTons`/`nominalTons`/`maxTons` ranges (5-30) are widened or shifted so a reviewer cannot mistake them for tonnes (e.g., 8-30 nominal 16, matching the Seed File placeholders of Decision 5), and a new `withHaulUnitCutoverAt(cfg, unixSeconds)` fixture helper is added for the pre-cutover property tests, since `tests/fixtures/test-config.ts` currently has no notion of the cutover instant at all.

**E2E** (Playwright, `tests/e2e/`, excluded from Vitest): `tests/e2e/driver/haul-entry.spec.ts` updated for the renamed payload fields and `yd³` text; a new `tests/e2e/driver/plant-picker.spec.ts` covering the open/confirm/cancel flow with axe-core in both driver themes and a 360×640/640×360 layout check; `tests/e2e/dashboard/alerts-inventory-logs.spec.ts` extended with a `DUMP_UNROUTED` alert fixture row and a HAULS-tab rename assertion; visual regression baselines are regenerated for every screen listed in Requirement 13.4 (`HaulEntry`, `PlantPicker` (new), `Console` with the HAULS tab, the Inventory panel, the Alert Area with both new/renamed alert texts, and the correction dialog) and left untouched for every other screen.

**Done means:** `npm test` (single run) passes, `npm run lint` passes for every changed file, `npm run check:ui-review` finds a completed record for `PlantPicker` and updated records for `HaulEntry`, `Main`, `Console` and `TonnageCorrectionDialog`, and the MySQL integration test for migrations `0004` and `0005` is exercised at least once against a throwaway database with `MYSQL_TEST_URL` set (never against the real database) before this change is considered deployable.
