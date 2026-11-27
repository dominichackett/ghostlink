# UI Review Record: SettingsPassword

Copied from `docs/ui-review-checklist.md`. Rows with `[ ]` are not verified yet. Task 33.1 completes them.

Screen: SettingsPassword
Date: 2026-12-02
Reviewer: Kiro (automated checks, ghostlink-admin-maps task 17.4). No image of this screen was viewed, so the visual items are open.

Evidence key. Module: `src/dashboard/settings/ChangePasswordForm.tsx` (markup `ChangePasswordFormView`). It serves the forced change (only this form and Sign out) and the voluntary change (inside a Dialog, title and intro supplied by the dialog). Browser check: a throwaway Playwright spec (deleted after the run) stubbed `/api/admin/*` and ran in dash-dark, dash-light (1920x1080), dash-dark-compact and dash-light-compact (1366x768), 24 tests passed. For this screen it covered the forced change (3 fields and 2 buttons in `main`, no navigation, no Settings Area, no Console link), a wrong current password (message on that field, focus on it), a 422 common-password message on the new password field (focus on it), a mismatch caught in the page with nothing sent, a success that reached the shell, and the voluntary dialog (axe with the dialog open, Escape returns focus to the header button, a polite status notice after success). Each state asserted no page scroll, zero serious or critical axe violations and no request to a host other than `127.0.0.1:3100`. Unit tests: `tests/dashboard/settings-forms.test.ts`. `npm run lint` and `npx tsc --noEmit` pass. Dashboard screen, so the Driver App items are n/a.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [ ] | lint passes (no-raw-visuals); no image viewed
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [ ] | Stylelint passes; no image viewed
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [ ] | no image viewed
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint no-emoji passes (npm run lint, exit 0)
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [ ] | no image viewed (the copy has no greeting: terms.ts passwordLabels)
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | token rules pass; radius tokens only
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [ ] | no box-shadow in SettingsForm.module.css; the dialog uses the Dialog primitive; no image viewed
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | ESLint no-placeholder-copy passes; copy is passwordLabels in terms.ts
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | icon: severity-critical only
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: not the console main screen
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [ ] | platform-font scan not run

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | browser check: only host 127.0.0.1:3100
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | CSS reads tokens only; lint passes
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | token rules pass
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | n/a: the only numbers are in the policy hint (`10 to 128 characters`), a rule text, not a quantity
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | n/a: none
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no table

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [ ] | no image viewed
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [ ] | the field and form errors use the critical severity colour; reviewer to confirm that a form error counts as a Severity Level
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [ ] | field errors carry an icon and text (Field primitive); not viewed
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [ ] | axe (with color-contrast) passes in both themes; the non-text measurement was not run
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
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | only token durations; nothing loops
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Dashboard screen

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: not the console; no page scroll at 1920x1080 (browser check)
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | browser check in both compact projects: no page scroll in the forced form, its error states and the dialog
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | browser check: data-theme follows the stored ghostlink_dash_theme in both themes
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | n/a: no table
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: not the console main screen
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | n/a: no alerts
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | n/a: no alerts
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | n/a: console item
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [ ] | idle, busy (button text), field errors and form error exist and were exercised; not viewed as images
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [ ] | the busy state changes the button label only
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | n/a: the form does not use the Sync Server

## Requirement 47: Offline Map

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-47.1 | Map renders from the self-hosted Vector Basemap with no request to a third-party tile service | layout, manual | [x] | n/a: no map
| UI-47.2 | Map renders with the same Vector Basemap when the internet is down and the LAN is up | layout, manual | [x] | n/a: no map
| UI-47.3 | One truck marker per call sign, shape by Vehicle Class, fill by load status colour, labelled with the Call Sign | visual | [x] | n/a: no map
| UI-47.4 | Quarries, plants and Customer Pour Sites of open tickets have labelled markers with a distinct shape per site type | visual | [x] | n/a: no map
| UI-47.5 | A `NO CONTACT` truck marker shows the `NO CONTACT` indicator and the time of its last position | visual, manual | [x] | n/a: no map

## Requirement 48: Iconography and Operational Copy

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | icons come from the registry through Icon; ESLint icon-registry-only passes
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: none
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | n/a: no quantities
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | n/a: no times
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | passwordLabels and adminMessages in terms.ts: object, condition, action

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [ ] | axe with the WCAG tags passes; the layout, keyboard and contrast helpers and the screen-reader pass were not run (task 33.1)
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [ ] | the browser check asserted focus on the first invalid field and Escape returning focus from the dialog; a full Tab-order check was not run
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [ ] | measured check not run; no image viewed
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | no icon-only control on this screen; axe passes
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [ ] | expectReducedMotionDisablesMotion was not run
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | the form error has role=alert (tests/dashboard/settings-forms.test.ts); the later fields' errors are alerts and the focused field's error is its description, as in TicketForm
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | browser check: 0 in all four projects, for every state listed above
