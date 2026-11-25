# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: <screen-id>
Date: <YYYY-MM-DD>
Reviewer: <name>

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [ ] |
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [ ] |
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [ ] |
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [ ] |
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [ ] |
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [ ] |
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [ ] |
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [ ] |
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [ ] |
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [ ] |
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [ ] |

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [ ] |
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [ ] |
| UI-43.3 | Only the named sizes of the type scale are used | lint | [ ] |
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [ ] |
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [ ] |
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [ ] |

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [ ] |
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [ ] |
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [ ] |
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [ ] |
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [ ] |

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [ ] |
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [ ] |
| UI-45.3 | Day Mode and Night Mode are both available | visual | [ ] |
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [ ] |
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [ ] |
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [ ] |
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [ ] |
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [ ] |
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [ ] |
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [ ] |
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [ ] |
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [ ] |
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [ ] |
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [ ] |

Note on UI-45.14. A primary label is the text a driver reads first to identify the screen's subject or state. Captions, units, hints and secondary lines may be smaller. Status button labels are at least 20 px bold. The Driver App primary labels are:

- Main: the call sign in the header, the current load status in the status block, and the Active Ticket customer and job site.
- CallSignSelect: the call sign choices.
- AudioFault: the fault message.

Each later screen record must name its own primary labels in its UI-45.14 row.

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [ ] |
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [ ] |
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [ ] |
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [ ] |
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [ ] |
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [ ] |
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [ ] |
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [ ] |
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [ ] |
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [ ] |
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [ ] |

## Requirement 47: Offline Map

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-47.1 | Map renders from the self-hosted Vector Basemap with no request to a third-party tile service | layout, manual | [ ] |
| UI-47.2 | Map renders with the same Vector Basemap when the internet is down and the LAN is up | layout, manual | [ ] |
| UI-47.3 | One truck marker per call sign, shape by Vehicle Class, fill by load status colour, labelled with the Call Sign | visual | [ ] |
| UI-47.4 | Quarries, plants and Customer Pour Sites of open tickets have labelled markers with a distinct shape per site type | visual | [ ] |
| UI-47.5 | A `NO CONTACT` truck marker shows the `NO CONTACT` indicator and the time of its last position | visual, manual | [ ] |

## Requirement 48: Iconography and Operational Copy

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [ ] |
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [ ] |
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [ ] |
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [ ] |
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [ ] |
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [ ] |

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [ ] |
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [ ] |
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [ ] |
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [ ] |
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [ ] |
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [ ] |
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [ ] |

> UI-49.1 manual screen-reader pass: the NVDA or VoiceOver pass over all Driver and Dashboard screens moved from checkpoint 19 to the final checkpoint (task 21). Until it is done, a [x] on UI-49.1 covers the automated subset only (axe-core and the layout, contrast, keyboard and motion checks). No manual screen-reader item is ticked.
> The script for that pass, with setup and the expected announcements for all 16 screens, is `docs/screen-reader-pass.md`.
