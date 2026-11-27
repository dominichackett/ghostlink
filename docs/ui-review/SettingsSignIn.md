# UI Review Record: SettingsSignIn

Copied from `docs/ui-review-checklist.md`. Rows with `[ ]` are not verified yet. Task 33.1 completes them.

Screen: SettingsSignIn
Date: 2026-12-02
Reviewer: Kiro (automated checks and image review, ghostlink-admin-maps task 17.3; measured checks, task 33.1)

Task 33.1 evidence. Spec `tests/e2e/dashboard/settings.spec.ts`, describe 'UI review gates', test 'SettingsSignIn: fonts, contrast, keyboard order, focus ring, reduced motion' (line 881), passes in dash-dark, dash-light, dash-dark-compact and dash-light-compact (70 of 70 tests per project across the three changed specs, snapshots not updated). Its `visualGates` (line 863) runs `expectPlexFontsOnly`, `scanComputedStyles`, `scanTextNodes`, `expectAxeColorContrast`, `expectContrast`, `expectAxeNoViolations` and `expectDocumentBasics` on the empty form and again with the generic sign-in error. Image viewed: `tests/e2e/__screenshots__/dash-dark/dashboard/settings.spec.ts/settings-signin.png` (1920x1080). Fix made in this task: the header Console link drew its focus ring outside a 32 px link in a 40 px header that clips overflow, so only 1.5 px of the ring showed (found by `expectKeyboardOrderAndFocus`). The ring is now drawn inside the link (src/dashboard/settings/SettingsRoot.module.css line 54).

Evidence key. Module: `src/dashboard/settings/SignInForm.tsx` (markup `SignInFormView`, no-account notice inside it). Browser check: a throwaway Playwright spec (deleted after the run) stubbed `/api/admin/*` and ran in dash-dark, dash-light (1920x1080), dash-dark-compact and dash-light-compact (1366x768), 24 tests passed. For this screen it covered the empty form, the field errors, three different 401 causes (unknown name, disabled account, wrong password) that all showed the one message, a lockout of 22:05:09Z shown as `18:05:09 AST (UTC-4)`, the no-account notice (`npm run admin:create`, no form, no input, no button), and a correct sign-in. Each state asserted no page scroll, zero serious or critical axe violations and no request to a host other than `127.0.0.1:3100`. Image viewed: the generic 401 state in dash-light at 1366x768. Unit tests: `tests/dashboard/settings-forms.test.ts` (markup of each state). `npm run lint` and `npx tsc --noEmit` pass. Dashboard screen, so the Driver App items are n/a.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | ESLint no-raw-visuals passes; image (dash-light, viewed): flat card
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | Stylelint passes on SettingsForm.module.css; image (viewed): no blur
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | image (viewed): none
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint no-emoji passes (npm run lint, exit 0)
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | image (viewed): title, one line of guidance, two fields, one button
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | token rules pass; radius tokens only
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | no box-shadow in SettingsForm.module.css; image (viewed): none
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | ESLint no-placeholder-copy passes; copy is signInLabels in terms.ts
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | icons: severity-info, severity-critical
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: not the console main screen
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | 'UI review gates' SettingsSignIn test: `expectPlexFontsOnly` on body, empty and with the error, four dash projects; settings-signin.png (dash-dark, viewed): Plex Sans text, Plex Mono footer

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | browser check: only host 127.0.0.1:3100
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | CSS reads var(--font-mono) and inherits the rest; lint passes
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | token rules pass
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | the lockout time is a mono span (`MonoTimes`); `tests/dashboard/settings-forms.test.ts` checks the markup and the permanent spec `tests/e2e/dashboard/settings.spec.ts` reads the computed font of `14:47:07 AST (UTC-4)` (plexMono) and of the sentence around it (plexSans) in all four dash projects
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | n/a: none on this screen; the command `npm run admin:create` is mono
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no table

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | image (dash-light, viewed): greys, one accent on SIGN IN
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | Only `--color-severity-critical`, on the sign-in and lockout message and the field errors (SettingsForm.module.css lines 60 and 66, shared Field `.error`). Decided as in TicketForm.md and VolumeCorrectionDialog.md: a form error is shown at the critical Severity Level, so this is a Severity Level use. The 'UI review gates' test asserts the message has its icon (one svg) and the text `adminMessages.signInFailed`
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | image (viewed): the message has an octagon icon, a left edge and text
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | 'UI review gates' SettingsSignIn test: `expectAxeColorContrast` (zero) and `expectContrast` (text 4.5:1; input, button and Console link boundaries and icons 3:1), empty and with the error, dash-dark and dash-light at both sizes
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
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | the only transitions are token durations; nothing loops
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Dashboard screen

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: not the console; no page scroll at 1920x1080 (browser check)
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | browser check in both compact projects: no page scroll in every state of this screen
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | browser check: data-theme follows the stored ghostlink_dash_theme in both themes
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | n/a: no table
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: not the console main screen
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | n/a: no alerts
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | n/a: no alerts
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | n/a: console item; no shortcut on this screen
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | n/a: a form, not a panel. Its states (idle, busy, error, lockout, no account) are exercised in settings.spec.ts 'sign-in' and 'UI review gates'; the page states around it (checking, offline, database unavailable) are `Message` in src/dashboard/settings/SettingsRoot.tsx, each with an icon and text, and 'shows only the database message and RETRY while MySQL is unavailable' and 'the real blank-database server...' cover the unavailable one
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | n/a: a form with no loading panel; the busy state changes the button label only, as in TicketForm.md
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
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | the lockout end reads `18:05:09 AST (UTC-4)` for 22:05:09Z (browser check and tests/dashboard/admin-api.test.ts); no AM or PM
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | signInLabels and adminMessages in terms.ts: object, condition, action; one term `Admin username`

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | 'UI review gates' SettingsSignIn test: `expectAxeNoViolations` (wcag2a, wcag2aa, wcag21aa, wcag22aa, any impact), `expectDocumentBasics`, contrast, keyboard and reduced-motion helpers, four dash projects. Automated subset only: the NVDA pass for this screen is pending (the suite under tests/e2e-sr/ was not run)
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | 'UI review gates' SettingsSignIn test: `expectKeyboardOrderAndFocus` with reading order reaches every control of the page once in DOM order (Console link, Admin username, Password, SIGN IN), no positive tabindex; 'sign-in' asserts focus on the field in error
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | 'UI review gates' SettingsSignIn test: each focused control has a solid outline of at least 2 px, 3:1 against its surface, different from unfocused, not covered and not clipped. It first failed on the Console link (ring clipped to 1.5 px); fixed in SettingsRoot.module.css line 54
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | no icon-only control on this screen; axe passes
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | 'UI review gates' SettingsSignIn test: `expectReducedMotionDisablesMotion` (tokens 0s under reduce, no transition or animation on any element, none running), four dash projects
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | the failure message has role=alert (tests/dashboard/settings-forms.test.ts); the notice above the form is role=status
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | browser check: 0 in all four projects, for every state listed above
