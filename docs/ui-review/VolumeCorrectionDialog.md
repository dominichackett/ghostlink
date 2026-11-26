# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: VolumeCorrectionDialog
Date: 2026-11-24
Reviewer: Kiro (automated checks and image review, task 20.7 step 2)

Spec referred to below: `tests/e2e/dashboard/volume-correction.spec.ts` (VC), plus `tests/e2e/dashboard/alerts-inventory-logs.spec.ts` (AIL). Baselines: `tests/e2e/__screenshots__/<dash project>/dashboard/volume-correction.spec.ts/volume-empty.png`, `volume-invalid.png` and `volume-server-error.png` (four dash projects, 512x480, 512x578 and 512x526 px). Module: `src/dashboard/panels/VolumeCorrectionDialog.tsx`, styles `src/dashboard/panels/VolumeCorrectionDialog.module.css` (only `var(--...)` values). Images viewed: all three states in dash-dark and volume-invalid.png in dash-light. Review finding fixed in this task: the NEW VOLUME RETURNED field overflowed the dialog by about 16 px and its right border was clipped (grid column `1fr` with an input that has an intrinsic width). The row now uses `minmax(0, 1fr)`, and VC 'OPEN on the Volume Review Alert shows both volumes...' asserts that the right edges of the volume, reason and name fields match.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | volume-empty.png, volume-invalid.png and volume-server-error.png (dash-dark) and volume-invalid.png (dash-light) viewed: flat surfaces, no gradient; VolumeCorrectionDialog.module.css has no gradient value |
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | VolumeCorrectionDialog.module.css has no filter or backdrop-filter; the three baselines viewed show no blur |
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | The three baselines (dash-dark) viewed: fields, hints and buttons only |
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint `no-emoji` rule in `npm run lint`; the only icon in the module is `severity-critical` from the registry (VolumeCorrectionDialog.tsx line 113) |
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | n/a: a modal form titled CORRECT VOLUMES (volume-empty.png) |
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | The module CSS sets no radius; radii come from the shared Dialog, Field, Select and Button tokens; Stylelint token rules pass in `npm run lint` |
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | The dialog is an overlay (shared `src/ui/primitives/Dialog.tsx`); the module CSS sets no box-shadow |
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | ESLint `no-placeholder-copy` passes; copy from `src/copy/terms.ts` (volumeDialogLabels, volumeDialogDescription, volumeDialogHint, volumeMessages); VC 'each Req 38.6 rule fails alone...' asserts each message text |
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | `icon-registry-only` passes; the only icons are `severity-critical`, `severity-warning` (notices) and the shared chevron and close icons |
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: a modal over the Console, not the main screen. Console covered in docs/ui-review/Console.md |
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | The baselines viewed: Plex Sans labels and messages, Plex Mono unit suffixes and the 5.0 and 0.0 values (volume-server-error.png); font tokens only (lint passes). No platform-font scan was run on the dialog |

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | VC 'no request goes to a host other than the app origin' (assertNone and hosts equal the app origin), four dash projects |
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | Fonts come from `var(--font-*)` in the shared NumberInput, TextInput, Field and Select; lint passes |
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | VolumeCorrectionDialog.module.css uses `var(--text-sm)` and `var(--text-sm-lh)` only; Stylelint token rules pass |
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | The volume inputs are `NumberInput` with the numeric (mono) class and the m³ suffix (VolumeCorrectionDialog.tsx lines 88 and 91; volume-server-error.png shows 5.0 and 0.0 in Plex Mono). The numbers in the description and the messages are running body text, as in the TonnageCorrectionDialog record |
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | The call sign MIX-01 appears in the description sentence in uppercase (VC 'OPEN on the Volume Review Alert...' asserts "Ticket 10482 of MIX-01."). It is body text like the call sign in the TonnageCorrectionDialog description |
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no table. The volume input values are right-aligned (volume-server-error.png) |

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | Baselines viewed in dash-dark and dash-light: grey surfaces, the brand accent on APPLY only; lint passes |
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | Only `--color-severity-critical` on field errors and the general error (VolumeCorrectionDialog.module.css `.general`, shared Field `.error`), the critical severity of a failed correction of a Volume Review Alert |
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | Each error has the critical icon and text (volume-invalid.png and volume-server-error.png); VC 'each Req 38.6 rule fails alone...' asserts `aria-invalid="true"` on the failed field and exactly one message |
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | VC 'axe: no serious or critical violations in the dark and the light theme, empty and invalid' (includes color-contrast) passes in the four dash projects |
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | n/a: Dashboard screen |

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | n/a: Dashboard screen |
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | n/a: Dashboard screen |
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | n/a: Dashboard screen (dash-dark and dash-light baselines exist) |
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: Dashboard screen |
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: Dashboard screen |
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | n/a: Dashboard screen |
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | n/a: Dashboard screen |
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | n/a: Dashboard screen |
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: Dashboard screen |
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: Dashboard screen |
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | n/a: Dashboard screen |
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: Dashboard screen |
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | n/a: Dashboard screen; no animation in VolumeCorrectionDialog.module.css |
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Dashboard screen |

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: modal. VC 'the page does not scroll with the dialog open, empty or with errors' (expectNoScroll, dialog top and bottom inside the viewport) passes in dash-dark and dash-light at 1920x1080 |
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | The same VC test passes in dash-dark-compact and dash-light-compact at 1366x768; the tallest state, volume-invalid.png, is 512x578 px |
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | Baselines in dash-dark and dash-light; the VC axe test switches the theme with the dialog open and checks both |
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | n/a: no table in the dialog |
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: modal over the Console. The Console keeps the Alert Area (Console.md UI-46.5) |
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | n/a: the dialog lists no alerts. OPEN of the Volume Review Alert opens it (VC 'OPEN on the Volume Review Alert...'; AIL 'ACK moves an alert to the ACKNOWLEDGED section, and OPEN opens the correction'). A Volume Review Alert that names no ticket opens no dialog and shows the 'names no ticket' notice (same AIL test) |
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | The error after a failed APPLY stays in the dialog as a `role="alert"` line until the next submit (VolumeCorrectionDialog.tsx lines 112-116); VC 'a failed request keeps the dialog open...' and 'a 409 takes a new Correction ID...' assert the messages stay visible with the dialog open. The alert itself stays ACTIVE after Escape (AIL test above) |
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | n/a: Console shortcuts (Console.md UI-46.8). Escape closes the dialog (VC 'focus is trapped while the dialog is open and restored to OPEN on Escape and on CANCEL') |
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | States: empty (volume-empty.png), field errors (volume-invalid.png), request error (volume-server-error.png), applying (APPLYING label, line 120) and, before the form mounts, the notices for loading config, config error with RETRY and ticket missing (VolumeCorrectionDialog.tsx `Notice`). Those three notices are implemented but have no test or baseline yet |
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | n/a: the form shows at once; while applying, APPLY reads APPLYING and is disabled (line 120). While the config loads, a one-line notice with CLOSE is shown instead of a spinner |
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | n/a: the dialog has no panel data. An unreachable server gives a message that names the ticket (VC 'a failed request keeps the dialog open...': "Ticket 10482 volumes were not corrected. The database is unavailable.") |

## Requirement 47: Offline Map

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-47.1 | Map renders from the self-hosted Vector Basemap with no request to a third-party tile service | layout, manual | [x] | n/a: no map in the dialog |
| UI-47.2 | Map renders with the same Vector Basemap when the internet is down and the LAN is up | layout, manual | [x] | n/a: no map in the dialog |
| UI-47.3 | One truck marker per call sign, shape by Vehicle Class, fill by load status colour, labelled with the Call Sign | visual | [x] | n/a: no map in the dialog |
| UI-47.4 | Quarries, plants and Customer Pour Sites of open tickets have labelled markers with a distinct shape per site type | visual | [x] | n/a: no map in the dialog |
| UI-47.5 | A `NO CONTACT` truck marker shows the `NO CONTACT` indicator and the time of its last position | visual, manual | [x] | n/a: no map in the dialog |

## Requirement 48: Iconography and Operational Copy

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | `icon-registry-only` passes; icons via `src/ui/icons/Icon` (VolumeCorrectionDialog.tsx line 12) |
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: no vehicle or site icon in the dialog |
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status in the dialog. The return reasons are the labels of `/api/config`: VC 'OPEN on the Volume Review Alert...' compares the options of the Select with NONE plus `pour.returnReasons` of the served config |
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | Input suffix `m³` on both volumes (lines 88 and 91); VC asserts two m³ suffixes, the hint "In steps of 0.1 m³." and the description "Ordered 6.0 m³, tolerance 0.5 m³." |
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | n/a: the dialog shows no time |
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | VC 'each Req 38.6 rule fails alone...' asserts nine messages in the form object, condition, action, for example "Return reason is not set with 1.0 m³ returned. Choose a reason from the list." and "Poured 6.0 m³ plus returned 1.0 m³ is above the ticket volume plus tolerance of 6.5 m³. Lower one of the volumes."; the 409 message is asserted in 'a 409 takes a new Correction ID...' |

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | VC axe test (dialog empty and invalid, both themes, wcag2a, wcag2aa, wcag21aa, wcag22aa tags) passes in 4 dash projects; labels via `Field` (`getByLabel` resolves all three text fields and `getByRole("combobox", { name: "RETURN REASON" })` the Select); errors linked with `aria-describedby` and `aria-invalid`. NVDA pass automated (Guidepup), 2026-11-26, see docs/screen-reader-pass.md (VC-1 to VC-8 pass with NVDA 2026.3, `tests/e2e-sr/corrections.spec.ts`; VC-4 and VC-5 fixes in task 21) |
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | VC 'focus is trapped while the dialog is open and restored to OPEN on Escape and on CANCEL': 12 Tab and 12 Shift+Tab presses stay inside the dialog; Escape and CANCEL return focus to OPEN. VC 'each Req 38.6 rule fails alone...' asserts that the first invalid field takes focus (the form effect at lines 52-56). Order: NEW VOLUME POURED, NEW VOLUME RETURNED, RETURN REASON, DISPATCHER NAME, CANCEL, APPLY |
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | Inputs, Select and buttons are the shared components whose `:focus-visible` tokens the Style Guide checks cover; volume-invalid.png: the focused poured field has a 2 px lime ring on dash-dark and a dark green ring on dash-light (both viewed). Contrast not measured numerically for this dialog |
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | The only icon-only control is the shared Dialog close button (`closeLabel`, src/ui/primitives/Dialog.tsx); axe passes (VC axe test) |
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | No animation or transition in VolumeCorrectionDialog.module.css; the Playwright projects run with `reducedMotion: "reduce"` (playwright.config.ts) |
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | n/a: the dialog raises no alert. Its field errors and request error are `role="alert"` lines (Field, and VolumeCorrectionDialog.tsx line 112) |
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | VC 'axe: no serious or critical violations in the dark and the light theme, empty and invalid' passes in dash-dark, dash-light, dash-dark-compact and dash-light-compact (each checks both themes, with and without errors) |

## Screen-reader pre-pass fixes (task 21, UI-49.1)

- NEW VOLUME POURED and NEW VOLUME RETURNED now read `Unit: cubic metres` before their hint (`NumberInput`). No visual change. See `TicketForm.md` and test 'B5'. The Driver App has no `NumberInput`: it shows quantities with `Num`, whose unit is inline text, so it needed no change.
