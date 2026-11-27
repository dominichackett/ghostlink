# UI Review Record: Settings

Copied from `docs/ui-review-checklist.md`. Rows with `[ ]` are not verified yet. Task 33.1 completes them.

Screen: Settings
Date: 2026-12-02
Reviewer: Kiro (automated checks and image review, ghostlink-admin-maps tasks 17.5 to 17.10; measured checks and image review, task 33.1)

Task 33.1 evidence. Spec `tests/e2e/dashboard/settings.spec.ts`, describe 'UI review gates' (line 880): 'Settings: fonts, contrast, keyboard order, focus ring, reduced motion, field error' (line 916, Call signs entry, then the Edit dialog with a field error), 'Settings: an entry with no rows shows its empty state...' (line 937) and 'the , key and the header link of the console open the Settings Area (UI-46.8)' (line 969). All pass in dash-dark, dash-light, dash-dark-compact and dash-light-compact (70 of 70 tests per project across settings.spec.ts, map-types.spec.ts and ticket-pin-picker.spec.ts, snapshots not updated). Images viewed in this task: `settings-callsigns.png` and `settings-loading.png` (dash-dark, 1920x1080). Fixes made in this task, found by `expectKeyboardOrderAndFocus`: (1) the Console link's ring was clipped to 1.5 px by the header, now drawn inside the link (src/dashboard/settings/SettingsRoot.module.css line 54); (2) Radix made the tab list itself a tab stop with no ring, now `tabIndex={-1}` on the list so the active tab is the one stop (src/ui/primitives/Tabs.tsx line 38); (3) the focused tab panel's outer ring was clipped at the viewport edge, now drawn inside the vertical panel (src/ui/primitives/Tabs.module.css line 88).

Evidence key. Module: `src/dashboard/settings/SettingsArea.tsx`, page `src/app/dashboard/settings/page.tsx`, shell `SettingsRoot.tsx`, entries `PartView.tsx` (tables `EntityTable.tsx`, add and edit dialog `EntityDialog.tsx`, forms `SingletonForm.tsx`), `AccountsView.tsx`, `TempPasswordDialog.tsx`, `AuditView.tsx`. The confirmation dialog is the separate screen `SettingsConfirm`. Browser check: the permanent spec `tests/e2e/dashboard/settings.spec.ts` (22 tests per project, all pass in dash-dark, dash-light, dash-dark-compact and dash-light-compact, then again without updating snapshots). The spec stubs `/api/admin/*` (`tests/e2e/helpers/settings.ts`). It asserts no page scroll (documentElement scroll size within client size) on each of the 17 entries, zero serious or critical axe violations (tags wcag2a, wcag2aa, wcag21aa, wcag22aa) on each entry and on the open dialogs, long tables scroll inside their frame (Audit with 250 entries), and no request to a host other than `127.0.0.1:3100`. Images viewed: Call signs and Beacon (dash-dark, 1920x1080), the retire confirmation (dash-dark) and Audit (dash-light-compact, 1366x768). Not viewed as images: the other baselines (Sites, Accounts, Conflict, Loading, Unavailable, Seed file, the sign-in and password forms, the temporary password dialog). `npm run lint`, `npx tsc --noEmit` and `npm test` pass. Unit tests: `tests/dashboard/settings-parts.test.ts`, `settings-forms.test.ts`, `settings-entities.test.ts`, `tests/ui/settings-primitives.test.ts`. This screen is a Dashboard screen, so the Driver App items are n/a.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | ESLint no-raw-visuals passes; shell image (dash-dark, viewed): flat surfaces
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | Stylelint passes on the three module.css files; shell image (viewed): no blur
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | shell image (viewed): none
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint no-emoji passes (npm run lint, exit 0)
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | shell image (viewed): title bar, facts bar, navigation and panel
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass; radius tokens only
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | no box-shadow in SettingsArea.module.css or SettingsRoot.module.css; the password dialog takes its shadow from the Dialog primitive
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | ESLint no-placeholder-copy passes; copy is in src/copy/terms.ts and settings-parts.ts
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | icons used: key-round, log-out, arrow-right, severity-info, severity-critical
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: this is the Settings Area, not the console main screen (design: navigation column and panel)
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | 'UI review gates' Settings tests: `expectPlexFontsOnly` on body with the Call signs table, with the Edit dialog and its error, and with the empty Call signs entry, four dash projects

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | browser check: the only host requested was 127.0.0.1:3100 in every test
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | CSS reads var(--font-mono) and inherits the rest; Stylelint and ESLint pass
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | token rules pass (npm run lint, exit 0)
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | version, times and counts are Plex Mono with tabular figures (Call signs, Beacon and Audit images, viewed); number inputs and table number cells are mono; times inside a sentence (conflict notice) are set in a mono span (`MonoTimes`, checked in the spec with the computed font of the span). Numbers that stay inside body sentences (for example the counts in a message) use the text font and are not covered by this tick
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | n/a: no call signs on this screen; the Config Source value SEED_FILE is mono and upper case
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | Call signs image (viewed): REFERENCES right-aligned through the DataTable number kind; Audit image (viewed): VERSION right-aligned

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | shell image (dash-dark, viewed): greys; the focus ring is the focus token
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | Status colours appear only as Severity Levels: critical on field errors (SettingsFields.module.css lines 61 and 67), the meta read error (SettingsArea.module.css line 83), action errors (line 107) and the database-unavailable message (SettingsRoot.module.css lines 88 and 107); warning on the SNAPSHOT or SEED_FILE banner (SettingsArea.module.css lines 28 and 34), the shown-once notice of the Temporary Password (TempPasswordDialog.module.css lines 16 and 22) and the field warning (SettingsFields.module.css line 77). Decided as in TicketForm.md and VolumeCorrectionDialog.md: a form error is the critical Severity Level. settings-callsigns.png (viewed): no status colour in the table
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | errors carry the severity-critical icon and text; the unavailable entry state has an info icon and a dashed edge
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | 'UI review gates' Settings tests: `expectAxeColorContrast` (zero) and `expectContrast` (text 4.5:1; tab, button, grid row and input boundaries and icons 3:1) on the Call signs entry, the Edit dialog with an error and the empty entry, dash-dark and dash-light at both sizes
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | n/a: Dashboard screen

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | n/a: Dashboard screen
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | n/a: Dashboard screen
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | n/a: Dashboard screen
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: Dashboard screen
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: Dashboard screen
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | n/a: Dashboard screen
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | n/a: Dashboard screen
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | n/a: Dashboard screen
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: Dashboard screen
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: Dashboard screen
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | n/a: Dashboard screen
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: Dashboard screen
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | the only motion is the Dialog fade and tab hover transition (token durations); nothing loops
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Dashboard screen

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: this is the Settings Area, not the console; it has no page scroll at 1920x1080 (browser check)
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | browser check in dash-dark-compact and dash-light-compact: no page scroll, all 17 navigation entries inside the viewport, scrolling is confined to the panel
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | browser check read the stored ghostlink_dash_theme and found data-theme equal to it in both themes; the Settings page has no toggle of its own, the console toggle sets it
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | the tables are the shared `DataTable` (sortable headers, sticky header, 28 px rows); Call signs and Audit images (viewed)
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: not the console main screen
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | n/a: no alerts on this screen
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | n/a: no alerts on this screen
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | settings.spec.ts 'the , key and the header link of the console open the Settings Area (UI-46.8)': on the console the header link has href /dashboard/settings and aria-keyshortcuts ",", pressing `,` opens /dashboard/settings and its heading, and after Back a click on the link does the same, four dash projects. The help overlay lists `,` Open Settings (help overlay image, viewed in task 17); the key mapping is unit-tested in tests/dashboard/shortcuts.test.ts
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | settings.spec.ts 'a form shows its offline, error and loading states...' asserts the offline, error (role=alert) and loading text of Vehicle classes, each naming the form and the condition; 'Settings: an entry with no rows shows its empty state...' asserts `stateCopy.emptyTable` ("Call signs: no call signs are stored. Add a call sign.") with its ADD CALL SIGN action and passes the visual gates; 'filters by part...' asserts the empty audit text. Every entry uses the one `EntryState` component (src/dashboard/settings/EntryState.tsx, PartView.tsx lines 59 and 191, AccountsView.tsx line 287, AuditView.tsx line 166). settings-loading.png (dash-dark, viewed): the loading text with a clock icon
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | settings-loading.png (dash-dark, viewed): a table-shaped skeleton (four columns, header line and six rows) above "Vehicle classes: loading the current values. Wait a moment."; the spec asserts `data-part="skeleton"` is visible
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | n/a: the Settings Area does not use the Sync Server; it reads the Admin API per request and its own offline state (server not reached) is text with RETRY, asserted in 'a form shows its offline, error and loading states...'

## Requirement 47: Offline Map

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-47.1 | Map renders from the self-hosted Vector Basemap with no request to a third-party tile service | layout, manual | [x] | n/a: no map on this screen
| UI-47.2 | Map renders with the same Vector Basemap when the internet is down and the LAN is up | layout, manual | [x] | n/a: no map on this screen
| UI-47.3 | One truck marker per call sign, shape by Vehicle Class, fill by load status colour, labelled with the Call Sign | visual | [x] | n/a: no map on this screen
| UI-47.4 | Quarries, plants and Customer Pour Sites of open tickets have labelled markers with a distinct shape per site type | visual | [x] | n/a: no map on this screen
| UI-47.5 | A `NO CONTACT` truck marker shows the `NO CONTACT` indicator and the time of its last position | visual, manual | [x] | n/a: no map on this screen

## Requirement 48: Iconography and Operational Copy

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | icons come from src/ui/icons/registry.ts through Icon; ESLint icon-registry-only passes
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: none of these icons on this screen
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status on this screen
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | every number field has its unit beside it (Beacon image, viewed: `s`, `ms`, `km/h`, `days`); table cells and audit values carry the unit (`describeAuditValue`, unit-tested)
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | last change shows 2025-03-12 14:32 for an audit time of 18:32Z (browser check); the footer states the zone
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | copy reviewed in terms.ts (settingsLabels): object, condition, action; one term `Admin username`

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | 'UI review gates' Settings tests: `expectAxeNoViolations` (wcag2a, wcag2aa, wcag21aa, wcag22aa, any impact), `expectDocumentBasics`, contrast, keyboard and reduced-motion helpers, four dash projects; 'every main view passes axe...' covers all 17 entries (serious and critical). Automated subset only: the NVDA pass for this screen is pending (the suite under tests/e2e-sr/ was not run)
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | 'UI review gates' Settings test: `expectKeyboardOrderAndFocus` on the Call signs entry reaches every control once in DOM order (Console, CHANGE PASSWORD, SIGN OUT, the active tab, the panel, ADD CALL SIGN, the sortable headers, the grid row and each row action), no positive tabindex, then the same inside the Edit dialog with reading order; 'the whole area can be used by keyboard...' covers arrows in the navigation and Enter and Escape on a row
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | 'UI review gates' Settings test: each focused control has a solid outline of at least 2 px, 3:1 against its surface, different from unfocused, not covered and not clipped, four dash projects (after the three fixes in the evidence key); settings-callsigns.png (viewed): the ring on the selected Call signs entry
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | this screen has no icon-only control (every button has text); axe passes
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | 'UI review gates' Settings test: `expectReducedMotionDisablesMotion` (tokens 0s under reduce, no transition or animation on any element, none running), four dash projects
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | n/a: no alerts; the password-changed notice is a role=status region (browser check)
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | browser check: 0 in dash-dark, dash-light, dash-dark-compact and dash-light-compact (shell and shell with dialog)
