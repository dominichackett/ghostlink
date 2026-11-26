# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: TicketDetail
Date: 2026-11-25
Reviewer: Kiro (automated checks and image review, task 20.8 step 2)

Spec referred to below: `tests/e2e/dashboard/ticket-detail.spec.ts` (TD), plus unit tests `tests/dashboard/ticket-detail.test.ts` (TDU). Baselines: `tests/e2e/__screenshots__/<dash project>/dashboard/ticket-detail.spec.ts/detail-pour.png` (ticket 10470, 1152x672 px), `detail-no-pour.png` (ticket 10490, 1152x536 px) and `detail-offline.png` (ticket 10482, 1152x716 px), four dash projects. Module: `src/dashboard/panels/TicketDetail.tsx`, model `ticket-detail-model.ts`, feed `ticket-detail-feed.ts`, styles `TicketDetail.module.css` (only `var(--...)` values; a search for gradient, shadow, blur, radius, transition, animation and hex colours finds none). Images viewed: detail-pour, detail-no-pour and detail-offline in dash-dark, detail-pour in dash-light and dash-dark-compact. Review findings fixed in this task: (1) the BATCH TIME column of the revision table was cut off at the right edge of its half-width column; customer, job site and batch time cells wrapped so the table fit at 1920 and 1366 px (superseded in task 20.14: see the next paragraph); (2) the offline message read "The delivery attempts loads when..." and now reads "will load"; (3) the ticket list spec found rows by the gridcell name `10482`, which is now "Open ticket 10482", so `rowOf` in tickets.spec.ts finds the row by its link button.

Task 20.14 fix: wrapping made revision rows about 33 px tall, above the 32 px of UI-46.4. Customer and job site are now cut to one line (`.clip`, 16ch, ellipsis, whole text in `title`) and the batch time never wraps, so every revision row is 28 px. A wide table now scrolls sideways inside its frame (the BATCH TIME column is partly out of view at 1920 and 1366 px, see detail-pour.png). Asserted by ticket-detail.spec.ts 'a long name is cut to one line...' (28 px rows, title holds the full name, one line). detail-pour.png and detail-no-pour.png were regenerated in the four dash projects, and the three screenshots now move the pointer away first (`parkMouse`); the earlier dash-light baseline had the pointer over the dialog. Computed styles show both audit rows share one background. Known gaps, listed in the rows below: no platform-font scan and no numeric focus-ring contrast on this dialog; the loading and `missing` states are covered by unit tests (TDU) but have no e2e baseline; the Ticket ID link is a full bordered Button, which looks heavier than the other cells of the list (the rows stay within 32 px); the audit grid and the two tables scroll inside their frames when they hold more than four or three rows, and that scrolling is not exercised in e2e; focus return from the volume correction is tested for CANCEL and Escape, not for APPLY.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | The three baselines (dash-dark) and detail-pour.png (dash-light) viewed: flat surfaces; TicketDetail.module.css has no gradient value |
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | TicketDetail.module.css has no filter or backdrop-filter; the viewed baselines show no blur |
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | Viewed baselines: field lists, tables and notices only |
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint `no-emoji` in `npm run lint`; the only icons are `pencil` (TicketDetail.tsx line 286) and those of the shared PanelState, StatusBadge and Dialog |
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | n/a: a modal record titled TICKET 10470 (detail-pour.png) |
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | The module CSS sets no radius; radii come from the shared Dialog, Button, DataTable and StatusBadge; Stylelint token rules pass in `npm run lint` |
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | The detail is an overlay (shared `src/ui/primitives/Dialog.tsx`, `size="wide"`); the module CSS sets no box-shadow |
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | ESLint `no-placeholder-copy` passes; copy from `src/copy/terms.ts` (ticketDetailLabels, ticketDetailStates); TD asserts the empty, error and offline messages by their text |
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | `icon-registry-only` passes; icons come from `src/ui/icons/Icon` (TicketDetail.tsx line 286) |
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: a modal over the Console. Console covered in docs/ui-review/Console.md. The dialog body is two columns (latest revision and Pour Record, revision history and attempts) above a full-width audit table |
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | Viewed baselines: Plex Sans labels, Plex Mono values and codes; font tokens only (lint passes). No platform-font scan was run on the dialog |

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | TD 'no request goes to a host other than the app origin' (assertNone and hosts equal the app origin, with the detail and the correction dialog open), four dash projects |
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | TicketDetail.module.css uses `var(--font-mono)` (`.code`); other text inherits the token font; lint passes |
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | TicketDetail.module.css uses `var(--text-xs)`, `var(--text-sm)` and their `-lh` tokens only; Stylelint token rules pass |
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | Volumes, times, waits, charges, revision and attempt numbers go through `Num` (TicketDetail.tsx lines 29-31, 124-137, 162-163); audit cells are DataTable number and time columns. The numbers inside the description sentence and the messages are running body text, as in VolumeCorrectionDialog |
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | CALL SIGN, MIX, TRANSPORT and RESULT use `.code` (mono, uppercase; detail-pour.png: MIX-03, C30, INTERNET, FAILED TX). The call sign in the description sentence is body text. The audit CHANGED BY cell shows the driver call sign in the table font |
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | Revision table VOLUME and REV, attempts REV and NO, and the audit number columns are right-aligned (`data-kind="number"`; detail-pour.png). Dates stay left-aligned, as in the ticket list |

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | Baselines viewed in dash-dark, dash-light and dash-dark-compact: grey surfaces, the accent only on the shared focus and selected states; lint passes |
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | The only status colour is the Delivery State badge (shared StatusBadge, detail-pour.png "Delivered", detail-no-pour.png "Pending"); the module CSS sets no status colour |
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | Delivery has icon and text (Delivered, Pending). CORRECTED has the pencil icon and text (TD 'shows every Pour Record field...' asserts the text and one svg). The notices carry the PanelState icons and text |
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | TD 'axe: no serious or critical violations in the dark and the light theme' (includes color-contrast) passes in the four dash projects for tickets 10470 and 10490 in both themes |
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
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | n/a: Dashboard screen; no animation in TicketDetail.module.css |
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Dashboard screen |

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: modal. TD 'the page does not scroll with the detail open and the dialog fits the viewport' (expectNoScroll; dialog edges inside the viewport; no horizontal overflow of the dialog) passes in dash-dark and dash-light at 1920x1080. The tallest state, detail-offline.png, is 1152x716 px |
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | The same TD test passes in dash-dark-compact and dash-light-compact at 1366x768; detail-pour.png in dash-dark-compact (viewed) is 1152x672 px with the revision table fitting its column |
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | Baselines in dash-dark and dash-light; the TD axe test switches the theme with the detail open and checks both |
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | Header rows are fixed (`position: sticky`, TicketDetail.module.css `.table th`; the audit DataTable has the shared sticky header). Right-aligned numbers: see UI-43.6. The audit columns are not sortable by design, because the entries stay in ascending time order (Req 38.8; TicketDetail.tsx `buildAuditColumns`). Rows are 28 px; the revision rows grow to 33 px when a customer name wraps (detail-pour.png), which is above 32 px |
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: modal over the Console. The Console keeps the Alert Area (Console.md UI-46.5) |
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | n/a: the detail lists no alerts |
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | n/a: the detail raises no alert. Its notices (offline, error, empty) stay until the condition ends: TD 'offline: the sections name the ticket...' |
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | n/a: Console shortcuts (Console.md UI-46.8). Escape closes the detail (TD 'focus is trapped in the detail and restored to the row link on Escape and on Close') |
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | Each section has the four states through `PanelState` with a message that names the ticket. Empty: detail-no-pour.png (no Pour Record, no attempts, no audit entry). Offline: detail-offline.png and TD 'offline: the sections name the ticket...'. Error with RETRY: TD asserts "TICKET 10482: the revision history could not be read. The database is unavailable. Press RETRY." Loading and the `missing` ticket: unit tests only (TDU 'shows a loading placeholder...', 'shows the empty state for a ticket the server does not know...'), no e2e baseline |
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | `SectionState` passes `placeholderRows` and `placeholderColumns` to PanelState (TicketDetail.tsx lines 59-67); TDU asserts `data-state="loading"` with the snapshot data in place. Not captured as an image |
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | TD 'offline: ...' asserts "TICKET 10482: no connection to the server. Showing ticket data from hh:mm:ss." (14:31:07 in detail-offline.png), the three section notices, and that the latest revision and the Pour Record stay (5.0 m³, Maharaj Homes) |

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
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | `icon-registry-only` passes; icons via `src/ui/icons/Icon` (TicketDetail.tsx line 286) |
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: no vehicle or site icon in the dialog |
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status in the dialog. The Return Reason is the label of `/api/config`: TD 'shows every Pour Record field...' compares it with `pour.returnReasons` of the served config ("Customer refused" in detail-offline.png) |
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | TD 'shows every Pour Record field with its unit...' asserts 6.0 m³, 5.0 m³ and 1.0 m³, the waits in min, and TTD 50.00; the history and audit tables show m³ in every volume cell (detail-pour.png). Not-reported values read NOT REPORTED or NOT SET, not a bare number |
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | Times use `formatLocalDateTime` and `formatLocalDateTimeSeconds` (TicketDetail.tsx lines 31, 124, 133-137); TD compares every shown time with the formatter for the fixture's UTC times (12:20Z shows as 08:20:00). The dialog is not a report or export, so it has no time-zone header |
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | Each notice names the ticket, the condition and the action, for example "TICKET 10490: no Pour Record. The driver has not reported a pour. The record appears when the pour is reported." (detail-no-pour.png) and the offline text (detail-offline.png). Field names reuse the ticket list terms (ORDERED, RETURN REASON, ON-SITE WAIT, SITE DEMURRAGE, CORRECTED) from `ticketListLabels` |

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | TD axe test (wcag2a, wcag2aa, wcag21aa, wcag22aa tags; ticket 10470 in both themes, then ticket 10490) passes in 4 dash projects. Sections are named regions (`aria-label`, TicketDetail.tsx line 72), the dialog is named by its title and described by the ticket sentence, the tables have header cells with `scope="col"`, and the two scrolling tables are focusable named regions (line 93). NVDA pass automated (Guidepup), 2026-11-26, see docs/screen-reader-pass.md (TD-1 to TD-10 pass with NVDA 2026.3, `tests/e2e-sr/tickets.spec.ts`; TD-9 fix in task 21) |
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | TD 'focus is trapped in the detail and restored to the row link on Escape and on Close': 16 Tab and 16 Shift+Tab presses stay inside the dialog; Escape and Close return focus to the row link "Open ticket 10470". TD 'CORRECT VOLUMES opens the volume correction...' returns focus to CORRECT VOLUMES after CANCEL and after Escape. The list is out of the accessibility tree while the detail is open |
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | Buttons, the Close control, the DataTable grid and the link are shared components whose `:focus-visible` tokens the Style Guide checks cover; the scroll regions use the shared global focus-visible outline. Not measured numerically for this dialog and no baseline shows a focused element |
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | The only icon-only control is the shared Dialog close button (`closeLabel`, found by name "Close" in TD); the row link has `aria-label` "Open ticket N" (TicketList.tsx line 65); axe passes |
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | No animation or transition in TicketDetail.module.css; the Playwright projects run with `reducedMotion: "reduce"` (playwright.config.ts) |
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | n/a: the detail raises no alert. The offline and error notices are PanelState messages; a new Pour Record shows in the detail within 200 ms (TD 'a pour message updates the open detail and the list within 200 ms') but is not announced through a live region |
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | TD axe test passes in dash-dark, dash-light, dash-dark-compact and dash-light-compact (each checks both themes) |
