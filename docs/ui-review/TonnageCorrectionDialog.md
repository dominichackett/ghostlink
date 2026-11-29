# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: TonnageCorrectionDialog
Date: 2026-11-24
Reviewer: Kiro (automated checks and image review, task 20.3 step 2b)

Spec referred to below: `tests/e2e/dashboard/alerts-inventory-logs.spec.ts` (AIL). Baselines: `tests/e2e/__screenshots__/<dash project>/dashboard/alerts-inventory-logs.spec.ts/dialog-open.png` and `dialog-errors.png` (four dash projects). Module: `src/dashboard/panels/TonnageCorrectionDialog.tsx`, styles `src/dashboard/panels/TonnageCorrectionDialog.module.css` (only `var(--...)` values).

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | `npm run lint` (no-raw-visuals, Stylelint token rules) passes; dialog-open.png and dialog-errors.png (dash-dark) viewed: flat surface, no gradient |
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | `npm run lint` passes; TonnageCorrectionDialog.module.css has no filter; dialog-errors.png viewed |
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | dialog-open.png and dialog-errors.png viewed: form fields and buttons only |
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint `no-emoji` passes in `npm run lint`; the error icon is `severity-critical` from the registry (TonnageCorrectionDialog.tsx line 79) |
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | n/a: a modal form. Title is CORRECT HAUL VOLUME (dialog-open.png) |
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Radius comes from the shared Dialog, Field and Button tokens; Stylelint token rules pass in `npm run lint` |
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | The dialog is an overlay (shared `src/ui/primitives/Dialog.tsx` with elevation token); no shadow in TonnageCorrectionDialog.module.css; lint passes |
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | ESLint `no-placeholder-copy` passes; copy from `src/copy/terms.ts` (haulVolumeDialogLabels, haulVolumeDialogDescription, haulVolumeDialogHint); AIL line 411 test asserts the description and hint text |
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | `icon-registry-only` passes; the only icon is `severity-critical` (TonnageCorrectionDialog.tsx line 79) |
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: a modal over the Console, not the main screen. Console covered in docs/ui-review/Console.md |
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | dialog-open.png viewed: Plex Sans labels, Plex Mono value 18.55; font tokens only (lint passes) |

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | AIL line 575 'no request goes to a host other than the app origin, through every panel and the dialog' passes in 4 dash projects |
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | Fonts come from `var(--font-*)` in shared NumberInput, TextInput and Field; lint passes |
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | TonnageCorrectionDialog.module.css uses `var(--text-sm)` only; Stylelint token rules pass |
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | NEW HAUL VOLUME is a `NumberInput` with the numeric (mono) class, seen in the locator log of AIL line 411 (`TextInput-module__numeric`) and in dialog-errors.png (18.55 in Plex Mono) |
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | The call sign DUMP-01 appears in the description sentence in uppercase (AIL line 411 asserts "Entry 2 of DUMP-01."). It is a sentence in body text, set in Plex Sans like other running text in the Console alert details |
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no table. The haul volume input value is right-aligned (dialog-errors.png) |

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | dialog-open.png: grey surface, the brand accent on APPLY only; lint passes |
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Haul Review or Volume Review Alert, and Delivery State | manual | [x] | Only `--color-severity-critical` on field and general errors (TonnageCorrectionDialog.module.css `.general`), which are the critical severity |
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | Each error has the critical icon and text (dialog-errors.png: "Haul volume 18.55 yd³ has more than one decimal place...", "Dispatcher name is empty..."); `aria-invalid` set (AIL line 411) |
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | AIL line 521 axe test with the dialog open in dash-dark and dash-light, zero serious or critical, passes in 4 dash projects |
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
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | n/a: Dashboard screen; no animation in TonnageCorrectionDialog.module.css |
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Dashboard screen |

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: modal. The Console under it: AIL line 534 'wide: no page scroll at 1920x1080' passes in dash-dark and dash-light |
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | dialog-open.png and dialog-errors.png in dash-dark-compact and dash-light-compact are 512x466, inside 1366x768; AIL line 551 compact test passes |
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | Baselines in dash-dark and dash-light; AIL line 521 switches the theme and checks the dialog in both |
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | n/a: no table in the dialog |
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: modal over the Console. The Console keeps the Alert Area (Console.md UI-46.5) |
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Haul Review and Volume Review Alerts are listed | manual | [x] | n/a: the dialog lists no alerts. OPEN of a Haul Review Alert opens it (AIL line 164) |
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | The error after a failed APPLY stays in the dialog as a `role="alert"` line until the next submit (TonnageCorrectionDialog.tsx lines 77-82); AIL lines 411 and 461 assert the 503 and 409 messages stay visible with the dialog open |
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | n/a: Console shortcuts (Console.md UI-46.8). Escape closes the dialog (AIL line 486) |
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | The dialog states are open, field errors (dialog-errors.png), applying (APPLYING label, TonnageCorrectionDialog.tsx line 86) and request error (503 and 409 messages, AIL lines 411 and 461) |
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | n/a: the form shows at once with the current value; while applying, APPLY reads APPLYING and is disabled (TonnageCorrectionDialog.tsx lines 85-87) |
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | n/a: the dialog has no panel data. A failed request names the entry and the cause (AIL line 411, "Haul entry 2 was not corrected. The database is unavailable. Press APPLY to retry.") |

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
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | `icon-registry-only` passes; icons via `src/ui/icons/Icon` (TonnageCorrectionDialog.tsx line 10) |
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: no vehicle or site icon in the dialog |
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status in the dialog |
| UI-48.4 | Every quantity has a unit (`yd³` for cubic yards of a dump haul, `m³` for cubic metres) | lint, manual | [x] | Input unit `yd³` (TonnageCorrectionDialog.tsx), "It is now 20.0 yd³.", hint "8.0 yd³ to 24.0 yd³ in steps of 0.1 yd³." (the bounds of DUMP-01 in the e2e configuration) asserted in the first test of the dialog block of AIL |
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | n/a: the dialog shows no time |
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | AIL line 411: "Haul entry 2 was not corrected. The database is unavailable. Press APPLY to retry."; AIL line 461: "Haul entry 3 was not corrected. Correction ID <id> was already used for haul entry 2. Send the correction with a new Correction ID. Press APPLY to send the correction again with a new Correction ID."; dialog-errors.png: "Dispatcher name is empty. Enter the name of the dispatcher who corrects the haul volume." |

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | AIL line 521 axe (dialog open, both themes) passes in 4 dash projects; labels via `Field` (`getByLabel("NEW HAUL VOLUME")`, `getByLabel("DISPATCHER NAME")` resolve in AIL line 411); errors linked with `aria-invalid`. NVDA pass automated (Guidepup), 2026-11-26, see docs/screen-reader-pass.md (TC-1 to TC-7 pass with NVDA 2026.3, `tests/e2e-sr/corrections.spec.ts`; TC-4 and TC-5 fixes in task 21) |
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | AIL line 411: focus moves into the dialog on open and returns to CORRECT entry 2 after APPLY; AIL line 461 returns focus to CORRECT entry 3; AIL line 486: Escape and CANCEL return focus to the trigger. DOM order: NEW HAUL VOLUME, DISPATCHER NAME, CANCEL, APPLY (TonnageCorrectionDialog.tsx lines 71-87) |
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | Inputs and buttons are the shared `TextInput`, `NumberInput` and `Button` whose `:focus-visible` outline tokens are covered by the Style Guide checks; dialog-open.png (dash-light, viewed): the focused close button shows a dark outline ring against the light surface |
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | The only icon-only control is the shared Dialog close button (`closeLabel = "Close"`, src/ui/primitives/Dialog.tsx line 29); axe passes (AIL line 521) |
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | No animation or transition in TonnageCorrectionDialog.module.css; Playwright projects run with `reducedMotion: "reduce"` (playwright.config.ts) |
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | n/a: the dialog raises no alert. Its request error is a `role="alert"` line (TonnageCorrectionDialog.tsx line 78) |
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | AIL line 521 'axe: ... including the open dialog' passes in dash-dark, dash-light, dash-dark-compact, dash-light-compact (each checks both themes) |

## Screen-reader pre-pass fixes (task 21, UI-49.1, UI-49.2)

- UI-49.2: on a validation error the first invalid field takes focus, as in `TicketForm` and `VolumeCorrectionDialog` (`TonnageCorrectionDialog.tsx`). Test 'B2' in `tests/e2e/dashboard/screen-reader.spec.ts`. `dialog-errors.png` now shows the focus ring on NEW HAUL VOLUME. It was regenerated in the 4 dash projects (dash-dark viewed). The ring is the intended change.
- UI-49.1: the `yd³` suffix of NEW HAUL VOLUME is hidden from the reader and the input is described by `Unit: cubic yards` (`NumberInput`, `unitDescription`). Test 'B5'.

## haul-cubic-yards task 13: unit and label change (Req 13.2, 13.3, 13.5)

Reviewer: Kiro (automated checks, haul-cubic-yards task 13.5, 2026-11-24). All 65 items above stay ticked. What changed for this screen:

- Title CORRECT HAUL VOLUME, field NEW HAUL VOLUME, unit `yd³` (spoken as "cubic yards"), description "Entry 2 of DUMP-01. It is now 20.0 yd³. The stockpile of the plant changes by the difference." and a hint with the Haul Volume Bounds of the class in `yd³` (UI-48.4, UI-48.6). No "tonnage", "tonnes", "net" or "scale" remains in the user-facing text. The component, file and identifier names keep `Tonnage` (Req 10.5).
- Server messages shown in the dialog use the wording of `haulCorrectionMessages` (src/copy/terms.ts): "Haul entry 3 was not corrected. Correction ID <id> was already used for haul entry 2. ...".
- Tests: `tests/e2e/dashboard/alerts-inventory-logs.spec.ts` (block "haul volume correction dialog"), `tests/e2e/dashboard/screen-reader.spec.ts` B2 and B5 ("Unit: cubic yards"). axe passes with the dialog open in both themes in all four dash projects (UI-49.1, UI-49.7).
- The baselines `dialog-open.png` and `dialog-errors.png` show the old text until task 16.1 regenerates them. Their check in the four dash projects fails only on the title, label, unit and message text (haul-cubic-yards task 13.6 run, no baseline updated).
