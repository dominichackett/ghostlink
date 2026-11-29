# Manual screen-reader pass (UI-49.1, Req 49.1)

> **Automated NVDA run, 2026-11-26.** Every Dashboard step (section 3) was run with NVDA 2026.3 (Guidepup portable build 0.2.1-2026.3, Guidepup 0.40.0, @guidepup/playwright 0.21.0) in Chrome for Testing 159.0.8154.6 (Playwright 1.65.1), headed, 1366 x 768, dark theme. The result: 15 tests passed. A step marked `[x] NVDA 2026.3 automated` passed an assertion on NVDA's captured phrase log (role, name and state). Where NVDA's wording differs from the Expected column, the Result cell has a note. Rerun it with `npm run test:sr` (specs in `tests/e2e-sr/`, config `playwright.sr.config.ts`, port 3100, about 25 minutes). NVDA takes over the desktop and speaks aloud, and the PC must stay unlocked. Each step's phrases are also written to `test-results-sr/phrases.jsonl`. Guidepup's NVDA profile changes only a few settings (for example it turns off say-all on page load), so NVDA's defaults apply and differ from section 1.2: the symbol level is "some", so `?` is not spoken and `_` is read as a space, and "Use screen layout" is on, NVDA's default. The Driver App rows (section 2) still need a phone and are not ticked. The haul-cubic-yards change (cubic yards instead of tonnes, the `HAULS` tab, `HAUL REVIEW`, `UNROUTED DUMP`, the Plant Picker) came after that run. The rows of that change are section 2.5, 2.5a, 3.5 and 3.5a and are `[ ]`. In section 3.1, CO-12, CO-17, CO-18 and CO-21 keep their `[x]` from the earlier run, but their expected text now names `yd³` and `HAULS`, so rerun them.

You run this script yourself. NVDA covers the Dashboard. VoiceOver (iOS Safari) or TalkBack (Android Chrome) covers the Driver App. The Dashboard rows are ticked by the automated NVDA run above. The Driver App rows start as `[ ]`, and `docs/ui-review-checklist.md` stays unticked until you have run the pass and decided.

Every expected announcement below comes from the code in `src/copy/terms.ts`, `src/copy/panel-states.ts`, `src/copy/alert-text.ts`, `src/driver/ui/`, `src/dashboard/` and `src/ui/`. Where the text depends on data, the table gives the pattern with the value of the fixture in this document.

Contents: [1 Setup](#1-setup) | [2 Driver App](#2-driver-app-voiceover-or-talkback) | [3 Dashboard](#3-dashboard-nvda) | [4 How to report](#4-how-to-report)

---

## 1. Setup

### 1.1 How to read the tables

| Mark | Meaning |
|---|---|
| `[ ]` | Not run (the state in which this file ships). |
| `[x]` | You heard the name, role and state in the Expected column. |
| `[!]` | You heard something else, or nothing. Write the step ID and what you heard (section 4). |
| `[-]` | The step could not be reached. Say why. |

- Names are in double quotes. Roles and states follow after commas. NVDA, VoiceOver and TalkBack word the role differently ("toggle button", "switch", "check box", "edit", "combo box", "pop-up button"). Compare the **name**, the **role** and the **state** (pressed, checked, selected, invalid, dimmed or disabled, collapsed or expanded), not the exact phrase.
- Driver App gestures: **Next** is swipe right and **Previous** is swipe left (VoiceOver and TalkBack). **Activate** is double-tap. **Top** is touch the top of the screen, or on VoiceOver a two-finger tap to stop speech followed by touching the top of the screen.
- Dashboard keys (NVDA): **Next control** is `Tab`. **Read next line** is `Down Arrow` in browse mode. `H` jumps to the next heading and `D` to the next landmark. `NVDA+F7` opens the Elements list. `NVDA+Space` switches between browse and focus mode. `NVDA+F2`, then a key, passes that key to the page.
- A row marked **Risk** has a mismatch that the code review expects. It is still a step. Record what you hear.

### 1.2 Settings

**NVDA** (Windows, Edge or Chrome, current stable):

- Settings, Browse Mode: "Use screen layout" off, "Automatic focus mode for focus changes" on.
- Settings, Object Presentation: "Report dynamic content changes" on. Live regions are not spoken without it.
- Settings, Document Formatting: report headings, landmarks and regions, tables, lists, and table row and column headers.
- Settings, Speech: symbol level "most", so codes such as `DUMP_TRUCK` and `AST (UTC-4)` are spoken as written.
- Tools, Speech Viewer: switch it on. Copy the exact lines from it into your report.
- Single-letter Dashboard shortcuts (`1`-`4`, `N`, `A`, `D`, `/`, `?`) clash with NVDA browse-mode quick keys. Decision (UI-49.1): the console is not a `role="application"`, because that would turn browse mode off for the whole page and remove heading, landmark and table navigation. The shortcuts stay as they are, work in focus mode and on any focused control, and the help dialog says so (`ShortcutHelp`, SH-6). Press `NVDA+Space` to switch to focus mode, or `NVDA+F2` then the key, whenever a step says "pass-through". Report if a shortcut works without it, or fails with it. Every shortcut also has a control: header buttons, `NEW TICKET`, `ACK`, the theme toggle, the fleet filter field, and the skip links.

**VoiceOver** (iPhone, Safari):

- Settings, Accessibility, VoiceOver, Verbosity: hints on, punctuation "some".
- Settings, Accessibility, VoiceOver, Rotor: add Headings, Landmarks, Form Controls and Links.
- Settings, Accessibility, VoiceOver, Caption Panel: on. It shows the spoken text so you can copy it.
- Portrait first. Repeat the Main screen and the entry screens once in landscape.

**TalkBack** (Android, Chrome):

- TalkBack settings, Verbosity: high.
- TalkBack settings, Advanced, Developer settings, Display speech output: on.
- Reading controls: add Headings, Controls and Landmarks.
- Do not use the system Back gesture to close a dialog. The page does not handle it and Back leaves the page. Use the dialog's close or cancel button.

### 1.3 Dashboard: get realistic state without MySQL

`npm run dev` starts `server.ts` without a database when no `MYSQL_*` variables are set (the log says `MySQL is not configured, running without a database`). `/ws` then closes with code 1013 and every panel shows its OFFLINE state with no data. That is useful for the offline wording only.

The e2e stubs (`tests/e2e/helpers/dashboard.ts`) are Playwright `page.route` and `routeWebSocket` handlers. A normal browser cannot load them. A browser that Playwright starts can, and Playwright can leave that browser open for you. The simplest route is a scratch spec:

1. Create `tests/e2e/dashboard/zz-sr-manual.spec.ts` with the code below. Do not commit it. Delete it after the pass.
2. Start NVDA, then run in PowerShell from the repository root:

```powershell
$env:SR_PASS = "1"          # visible browser, stays open until you close the window
$env:SR_STEP_S = "45"       # seconds between the three timed events (see below)
$env:SR_CHANNEL = "msedge"  # or "chrome"
npx playwright test tests/e2e/dashboard/zz-sr-manual.spec.ts --project=dash-dark-compact
```

3. Playwright starts its own server on `127.0.0.1:3100` (`webServer` in `playwright.config.ts`, reused if one is already running) and opens Edge or Chrome. The window is 1366 x 768 in the dark theme, so the compact layout applies: INVENTORY and VOLUMES are tabs, not side by side. Close the window to end the run.
4. Do not press LISTEN unless a step says so. It asks the browser for the real microphone.

What you will see: the clock reads `14:32:07 AST (UTC-4)` and does not move. There are 10 trucks, 6 tickets, 7 alerts (3 critical, 4 warning), inventory, hydration, billing and haul log data, and the pour records of tickets 10482 and 10470. `GET /api/config` is answered by the real server, so call signs, return reasons and the 0.5 m³ tolerance are the configured ones. The first volume correction and the first haul volume correction fail with 503 on purpose, and the retry succeeds, so the error announcement can be checked. Ticket creation, edit, resend and cancel reach the real server without a database and come back with an error.

Timed events (printed in the terminal as `[sr-pass] +45 s: ...`), at 1, 2 and 3 times `SR_STEP_S`:

| Time | Event | Expected live announcement |
|---|---|---|
| +45 s | Critical alert `HYDRATION_EXPIRY` for MIX-04 | Assertive (`role="alert"`): `Critical: HYDRATION EXPIRY MIX-04. Truck MIX-04 passed its hydration limit. Call the driver.` |
| +90 s | Warning alert `LOW_STOCK` at CONCRETE_PLANT_2 | Polite (`role="status"`): `Warning: LOW STOCK CONCRETE_PLANT_2. CONCRETE_PLANT_2 LIMESTONE stock is 90.0 yd³, below 100.0 yd³. Order aggregate.` The unit is read as "cubic yards" or an equivalent such as "yards cubed". Report "t", "tons" or "tonnes". |
| +135 s | Connection to the server lost | One polite announcement from the console: `Connection to the server lost. Panels keep their last data and show the time of their last update.` The panels' own offline lines (for example `FLEET: no connection to the server. Showing data from 14:31:07.`) are visible text and are not spoken by themselves. |

<details>
<summary>Code of <code>tests/e2e/dashboard/zz-sr-manual.spec.ts</code></summary>

```ts
import { test } from "@playwright/test";
import { TICKET_FIXTURE, openConsole } from "../helpers/dashboard";

// Scratch file for the manual screen-reader pass (docs/screen-reader-pass.md). Do not commit it.
// With SR_PASS=1 it opens the Dashboard in a visible browser with the e2e stubs and keeps the window open until you
// close it. Without SR_PASS it runs headless, loads the same state and ends.
// Timed events, so the live regions can be checked: a critical alert at STEP s, a warning alert at 2 x STEP s and a
// lost connection at 3 x STEP s. Each one is printed in the terminal when it fires.

const STEP_S = Number(process.env.SR_STEP_S ?? 45);

test.use({
  channel: (process.env.SR_CHANNEL as "msedge" | "chrome" | undefined) ?? "msedge",
  headless: process.env.SR_PASS !== "1",
  launchOptions: { args: ["--force-renderer-accessibility"] },
});

const json = (status: number, body: unknown) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NOW = "2025-03-12T18:32:00.000Z";

test("dashboard state for the screen-reader pass", async ({ page }, testInfo) => {
  test.setTimeout(0);
  let volumePosts = 0;
  let tonnagePosts = 0;
  const handle = await openConsole(page, testInfo, {
    state: "ready",
    ops: true,
    ticketData: { tickets: TICKET_FIXTURE.tickets, pours: TICKET_FIXTURE.pours, demurrage: TICKET_FIXTURE.demurrage },
    before: async (p) => {
      // Ticket detail reads. Each ticket has one revision and one delivery attempt, and no audit entry.
      await p.route(/\/api\/tickets\/\d+$/, (r) => {
        const id = Number(/tickets\/(\d+)/.exec(r.request().url())![1]);
        const t = TICKET_FIXTURE.tickets.find((x) => x.ticketId === id) ?? TICKET_FIXTURE.tickets[0];
        return r.fulfill(json(200, {
          ticket: t,
          revisions: [{
            revision: t.revision, action: "ISSUE", ticketStatus: t.ticketStatus, deliveryState: t.deliveryState,
            customer: t.customer, jobSite: t.jobSite, mixDesign: t.mixDesign, volumeTenths: t.volumeTenths,
            batchTime: t.batchTime, createdAt: t.batchTime,
          }],
          attempts: [{ revision: t.revision, attemptNo: 1, transport: "INTERNET", startedAt: t.batchTime, endedAt: t.batchTime, result: "PUSHED" }],
        }));
      });
      await p.route(/\/api\/pours\/\d+\/audit$/, (r) => r.fulfill(json(200, { audit: [] })));
      // The first correction of each kind fails with 503 so the error announcement can be checked. The retry succeeds.
      await p.route(/\/api\/pours\/10482\/corrections$/, (r) => {
        volumePosts += 1;
        if (volumePosts === 1) return r.fulfill(json(503, { error: "The database is unavailable." }));
        return r.fulfill(json(200, { ...TICKET_FIXTURE.pours[0], corrected: true }));
      });
      // The route and the wire field names keep "tonnage" (haul-cubic-yards Req 10.5). The values are cubic yards.
      await p.route(/\/api\/tonnage\/2\/corrections$/, (r) => {
        tonnagePosts += 1;
        if (tonnagePosts === 1) return r.fulfill(json(503, { error: "The database is unavailable." }));
        return r.fulfill(json(200, { id: 2, callSign: "DUMP-01", tonnageTenths: 185, tonnageSource: "ENTERED", corrected: true }));
      });
    },
  });

  const at = (n: number, what: string, run: () => void) =>
    setTimeout(() => {
      console.log(`[sr-pass] +${n * STEP_S} s: ${what}`);
      run();
    }, n * STEP_S * 1000);
  at(1, "critical alert HYDRATION EXPIRY MIX-04", () =>
    handle.send({ type: "alert", alert: { id: 6, type: "HYDRATION_EXPIRY", status: "ACTIVE", callSign: "MIX-04", remainingSeconds: 0, createdAt: NOW } }));
  at(2, "warning alert LOW STOCK CONCRETE_PLANT_2", () =>
    handle.send({ type: "alert", alert: { id: 7, type: "LOW_STOCK", status: "ACTIVE", plantCode: "CONCRETE_PLANT_2", aggregate: "LIMESTONE", levelTenths: 900, thresholdTenths: 1000, createdAt: NOW } }));
  at(3, "connection to the server lost", () => handle.disconnect());

  if (process.env.SR_PASS === "1") await page.waitForEvent("close", { timeout: 0 });
});
```

</details>

### 1.4 Driver App: start the server and reach it from a phone

Use a production build, not `npm run dev`. Next.js blocks `/_next/*` requests from another origin in dev mode unless `allowedDevOrigins` is set (this repository does not set it), so a phone gets a page that never becomes interactive. `npm start` runs `cross-env NODE_ENV=production tsx server.ts` and listens on `0.0.0.0:3000`.

```powershell
npm run build
npm start
```

Find the LAN address and let the phone in (second command needs an administrator PowerShell; remove the rule afterwards):

```powershell
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' } | Select-Object IPAddress, InterfaceAlias
New-NetFirewallRule -DisplayName "GhostLink SR pass" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
Remove-NetFirewallRule -DisplayName "GhostLink SR pass"   # after the pass
```

URLs: Driver App `http://<LAN-IP>:3000/driver`, Dashboard `http://localhost:3000/dashboard`. The phone and the PC must be on the same network.

**A plain-HTTP LAN address is not a secure context.** `navigator.mediaDevices` and geolocation are missing there, and `AudioContext.audioWorklet` is undefined, so `ModemHost.initTx` (`src/modem/modem-host.ts`) fails and the app shows the AUDIO FAULT screen after you choose a call sign. Use that on purpose for the AudioFault section. For every other Driver screen, open the app from a secure origin:

- **Android (TalkBack):** connect by USB with USB debugging on, run `adb reverse tcp:3000 tcp:3000`, and open `http://localhost:3000/driver` on the phone. `localhost` is a secure context.
- **iPhone (VoiceOver):** needs HTTPS. Either (a) run `cloudflared tunnel --url http://localhost:3000` and open the `https://....trycloudflare.com/driver` address it prints (internet needed, the address is public while it runs, stop it after the pass), or (b) install mkcert, run `mkcert -install; mkcert <LAN-IP>`, run `npx local-ssl-proxy --source 3443 --target 3000 --cert <LAN-IP>.pem --key <LAN-IP>-key.pem`, install `rootCA.pem` on the iPhone and enable full trust for it (Settings, General, About, Certificate Trust Settings), then open `https://<LAN-IP>:3443/driver`.

Allow the microphone and location when the browser asks, except where a step says to refuse. Reset between runs: Menu, then CHANGE DRIVER, or clear the site data for the host.

**State without MySQL.** The server answers `/api/config` without a database, so call signs, buttons and Route work. `GET /api/tickets/pending` and the ticket stream fail, so there is no Active Ticket, and `POST /api/frames` fails, so a status goes out over VHF (audio from the phone speaker) and the confirmation reads `SENT: <STATUS> / VHF`.

| Reachable without MySQL | Needs an Active Ticket (needs MySQL) |
|---|---|
| CallSignSelect, Main, MenuSheet, AudioFault, HaulEntry, NoTicketNotice, Directions (from the menu, destination is the route destination) | PourEntry, TicketView, CancelNotice, and Directions to a ticket site |

The e2e stubs of the Driver App also live in the browser that Playwright starts and cannot reach a phone. The simplest way to get the ticket screens is a throwaway MySQL 8 in Docker (database `ghostlink` is the default name in `src/server/db/pool.ts`; migrations run on first connect):

```powershell
docker run -d --name ghostlink-sr -e MYSQL_ROOT_PASSWORD=sr-pass -e MYSQL_DATABASE=ghostlink -p 3306:3306 mysql:8
docker logs ghostlink-sr --tail 3          # wait for "ready for connections" (about 30 s)
$env:MYSQL_HOST = "127.0.0.1"; $env:MYSQL_USER = "root"; $env:MYSQL_PASSWORD = "sr-pass"
npm start
# after the pass
docker rm -f ghostlink-sr
```

Never point these variables at a real database. Then open `http://localhost:3000/dashboard` on the PC, press `N`, and create this ticket for MIX-01: Ticket ID `10482`, Customer `Kamal Construction`, Job site `Arima`, Site latitude `10.6373`, Site longitude `-61.2819`, Mix design `C25`, Volume `6.0`, Batch time as filled in, Notes `Gate B. Call the site foreman 30 min before arrival.`, Batching plant None. With the Driver App open as MIX-01, the ticket arrives within seconds. To get the cancellation notice, use the ticket row's Actions menu, "Cancel ticket", then CANCEL TICKET. If you cannot run Docker, mark PourEntry, TicketView and CancelNotice `[-]` with the reason, and say so in your report.

Driver call signs in the configuration: DUMP-01, DUMP-02, DUMP-03 (dump trucks, status buttons LOADED, EN ROUTE, DUMPED AT HOPPER, RETURNING) and MIX-01, MIX-02 (ready-mix trucks, buttons LOADED, EN ROUTE, ARRIVED ON SITE, POUR STARTED, POUR COMPLETE, RETURNING, RETURNED TO PLANT). Dump trucks haul 8.0 yd³ to 24.0 yd³, with 16.0 yd³ as the nominal load (the placeholder values of the Seed File, `config/system-config.ts`). Your database may hold other bounds, so read them from Settings and use them wherever a step below names 8.0, 16.0 or 24.0. Say the unit as "cubic yards" when you write down what you heard.

---

## 2. Driver App (VoiceOver or TalkBack)

All Driver screens are in `/driver`. Every screen replaces the previous one. When a screen changes, `ScreenFocus` (`ScreenFocus.tsx`) moves focus to the screen's level 1 heading and sets the page title to `<screen name>, GhostLink` (for example `Haul entry, GhostLink`), so "on arrival" in the tables means: the screen name is spoken as a heading, then go to Top or Next and read forward. Focus does not move on first load or when the startup screen is replaced. The screen names are in `driverScreenNames` (`src/copy/terms.ts`).

### 2.1 CallSignSelect

Open: `/driver` with no stored call sign (first launch or site data cleared). Source: `CallSignSelect.tsx`, `DriverApp.tsx`.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| CS-1 | Open the page and wait. | Briefly: heading level 1 `"STARTING"` and a status `"Driver App is loading the configuration. Wait a moment."` (may pass too quickly to hear; note it). | `[ ]` |
| CS-2 | When `SELECT CALL SIGN` appears, do nothing. | No automatic announcement is expected on first load (focus is not moved). The page title is `Select call sign, GhostLink`. Write down what you hear. | `[ ]` |
| CS-3 | Top, then Next. | Landmark `main`. Heading level 1 `"SELECT CALL SIGN"`. | `[ ]` |
| CS-4 | Next. | Text `"Tap your vehicle call sign. The app keeps it until you tap Change Driver."` | `[ ]` |
| CS-5 | Next. | A list named `"call sign"` with 5 items. | `[ ]` |
| CS-6 | Next through the 5 buttons. | Buttons `"DUMP-01 DUMP_TRUCK"`, `"DUMP-02 DUMP_TRUCK"`, `"DUMP-03 DUMP_TRUCK"`, `"MIX-01 READY_MIX"`, `"MIX-02 READY_MIX"`, in that order. The truck icon is silent. Pattern: `"<CALL SIGN> <VEHICLE CLASS>"`. | `[ ]` |
| CS-7 | Open the Headings rotor or reading control. | One heading only: `"SELECT CALL SIGN"`. | `[ ]` |
| CS-8 | Activate `"MIX-01 READY_MIX"`. | Main replaces this screen. Focus moves to its heading, so `"Status"`, heading level 1, is spoken. The page title is `Status, GhostLink`. `SELECT CALL SIGN` is gone. | `[ ]` |

### 2.2 Main

Open: select MIX-01 (with the ticket 10482 if you have MySQL). Source: `Main.tsx`, `StatusBlock.tsx`, `IndicatorStrip.tsx`, `TicketCard.tsx`, `Notices.tsx`, `StatusButton.tsx`. For the notice steps, refuse the microphone when the browser asks.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| MA-1 | Top, Headings rotor. | Landmark `main`. One heading, level 1, `"Status"` (visually hidden, first in reading order). Page title `Status, GhostLink`. | `[ ]` |
| MA-2 | Next from the top, three stops. | `"MIX-01"` (text). `"Theme: DAY"` (or `"Theme: NIGHT"`), button. The name carries the visible word and there is no pressed state. `"Menu"`, button. Activate the theme button: the name changes to the other theme. | `[ ]` |
| MA-3 | Next. | Button `"NO STATUS SENT. ROUTE NOT SET. Change route"`. After a status and a route: `"<STATUS>. <SOURCE> > <DESTINATION>. Change route"`. | `[ ]` |
| MA-4 | Next. | Group `"Link status"`: `"TX"` `"INTERNET"` (or `"VHF"`), `"GPS"` `"FIX"` `"<n> s"` (or `"NO FIX"`), `"BEACON"` `"ACTIVE"`, then button `"PAUSE"`. With Wake Lock rejected the beacon cell reads `"BEACON"` `"ACTIVE"` `"MAY LOCK"` (the caption stays; the state is spoken, not drawn). | `[ ]` |
| MA-5 | Activate `"PAUSE"`. | The button is now named `"RESUME"` and BEACON reads `"PAUSED"`. The strip is not a live region, so no automatic announcement is expected. Activate `"RESUME"` to restore. | `[ ]` |
| MA-6 | Next (with a ticket). | Region `"Active ticket"`. Button `"TICKET 10482 r1 KAMAL CONSTRUCTION 6.0 m³ ARIMA"`. Button `"DIRECTIONS"`. | `[ ]` |
| MA-7 | Next through the status buttons. | `"LOADED"`, `"EN ROUTE"`, `"ARRIVED ON SITE"`, `"POUR STARTED"`, `"POUR COMPLETE"`, `"RETURNING"`, `"RETURNED TO PLANT"`, each a button and none dimmed. (Dump trucks: `"LOADED"`, `"EN ROUTE"`, `"DUMPED AT HOPPER"`, `"RETURNING"`.) | `[ ]` |
| MA-8 | Activate `"EN ROUTE"`. | Polite live region (`aria-live="polite"` on the status block): `"SENT: EN ROUTE / VHF"` (or `/ INTERNET`) and the time `HH:mm:ss`. While sending, the second line reads `"SENDING OVER VHF"` and the status buttons are dimmed. A screen reader double-tap sends a bare `click`, and the button sends exactly one frame (`StatusButton.tsx`, `press-gate.ts`). If nothing is sent, or two frames are sent, mark `[!]` and say so. | `[ ]` |
| MA-9 | Wait 5 s. | The confirmation line is replaced by the idle button `"EN ROUTE. <ROUTE>. Change route"`. Note whether this is read out a second time. | `[ ]` |
| MA-10 | Activate the status block button. | Dialog `"Route"`. Focus on `"Close route"`, button. Then combo boxes `"From"` and `"To"`, button `"DONE"`. Activate `"DONE"`: focus returns to the status block button. | `[ ]` |
| MA-11 | With the microphone refused, on arrival or after reload. | Assertive alert (`role="alert"`) `"VHF ticket receipt is off. Tap Enable to allow the microphone."` then button `"ENABLE"`. | `[ ]` |
| MA-12 | Rotate to landscape. | Same reading order and names as MA-2 to MA-7. | `[ ]` |

### 2.3 MenuSheet

Open: Main, activate `"Menu"`. Source: `MenuSheet.tsx`, `ui/primitives/Dialog.tsx`, `Notices.tsx`.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| MS-1 | Activate `"Menu"`. | Dialog `"Menu"`. Focus moves into the dialog, onto the first control, `"Close menu"`, button. | `[ ]` |
| MS-2 | Next. | Button `"DIRECTIONS"`. | `[ ]` |
| MS-3 | Next. | Radio group `"Theme"`: `"AUTO"`, `"DAY"`, `"NIGHT"`, each a radio button. Exactly one is checked. The text `"Theme"` is also read once as plain text. With a keyboard the three radios are one tab stop (the checked one) and the arrow keys move and select. | `[ ]` |
| MS-4 | Activate `"NIGHT"`. | `"NIGHT"`, radio button, checked. The page changes theme. | `[ ]` |
| MS-5 | Next. | `"Vibration"`, switch, on or off. The words ON and OFF are hidden from the reader (`aria-hidden`), so the state comes from the switch role only. | `[ ]` |
| MS-6 | Activate the switch. | State flips (`"Vibration"`, switch, off or on). | `[ ]` |
| MS-7 | Next. | Region `"Notices"`. It always contains the status `"Beaconing pauses while the app is in the background or the screen is locked. Keep the app open."` With the microphone refused it also has `"VHF ticket receipt is off because the microphone is blocked. Tap Enable to receive tickets by radio."` (alert) and button `"ENABLE"`. With no GPS fix after a send: `"GPS has no fix. Move to open sky. Frames send with position 0.0, 0.0."` | `[ ]` |
| MS-8 | Next. | Button `"CHANGE DRIVER"`. | `[ ]` |
| MS-9 | Next once more. | Focus stays inside the dialog (it wraps or stops). Main behind it, such as `"Theme"` or the status buttons, is not reachable. | `[ ]` |
| MS-10 | Activate `"Close menu"`. | Dialog closes. Focus returns to `"Menu"`, button. | `[ ]` |

### 2.4 AudioFault

Open: use the plain-HTTP LAN address (section 1.4), `http://<LAN-IP>:3000/driver`, and choose a call sign. If Main loads instead, the fault did not occur: mark the section `[-]` and say what the address was. Source: `AudioFault.tsx`, `modem-host.ts`.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| AF-1 | Choose a call sign and wait. | The new screen contains an assertive alert, and focus moves to its heading `"AUDIO FAULT"` (page title `Audio fault, GhostLink`), so `"Audio subsystem failed to start. Transmission is disabled. Reload the app and allow audio."` is expected to be spoken without you moving. Note whether it is. | `[ ]` |
| AF-2 | Top, then Next. | Landmark `main`. Heading level 1 `"AUDIO FAULT"` (icon silent). | `[ ]` |
| AF-3 | Next. | Text `"Audio subsystem failed to start. Transmission is disabled. Reload the app and allow audio."` | `[ ]` |
| AF-4 | Next. | Button `"RELOAD"` (icon silent). | `[ ]` |
| AF-5 | Next once more, and open the Headings list. | Nothing else is on the screen. No status buttons. One heading: `"AUDIO FAULT"`. | `[ ]` |
| AF-6 | Activate `"RELOAD"`. | The page reloads and starts again (`"STARTING"`). | `[ ]` |

### 2.5 HaulEntry

Open: DUMP-01 on Main (set a Route first with TAPANA_QTZ as From, so the source is chosen), activate `"LOADED"`. Source: `HaulEntry.tsx`, `Keypad.tsx`, `ui/primitives/Select.tsx`, `copy/terms.ts` (`haulLabels`, `haulVolumeMessages`). The unit is `yd³`, the spoken unit is "cubic yards" (`SPOKEN_UNITS`). The value is plain text inside an `output`, so your reader may say "yd³" as "yards cubed" or "cubic yards". Both are right. Report "t", "tons" or "tonnes".

| # | Step | Expected announcement | Result |
|---|---|---|---|
| HE-1 | Activate `"LOADED"` on Main. | Haul Entry replaces Main and nothing is sent yet. Focus moves to its heading: `"HAUL ENTRY"`, heading level 1, is spoken. Page title `Haul entry, GhostLink`. | `[ ]` |
| HE-2 | Top, then Next. | Landmark `main`. Heading level 1 `"HAUL ENTRY"`. Then `"DUMP-01 TAPANA_QTZ Quartzite"` (the source part only when a source is chosen). | `[ ]` |
| HE-3 | Next. | `"HAUL VOLUME"`, status (an `output`, polite live region), `"16.0 yd³"` (the last haul volume for the call sign, else the nominal load), spoken with the unit "cubic yards". | `[ ]` |
| HE-4 | Next. | `"Source"`, combo box, `"Quartzite"`. Activate: a list with `"Quartzite"` and `"Blue limestone"`, the chosen one marked selected. Choose one. | `[ ]` |
| HE-5 | Next. | `"Load ticket number"`, edit, with the hint `"Optional"`. The words "scale ticket" must not be heard. | `[ ]` |
| HE-6 | Next. | Group `"Haul volume keypad"` with buttons `"1"` to `"9"`, `"Decimal point"`, `"0"`, `"Delete last digit"`. | `[ ]` |
| HE-7 | Activate `"3"`, `"5"`, `"Decimal point"`, `"0"`. | Each key press updates the value. The polite live region reads the entry so far followed by the unit: `"3 yd³"`, `"35 yd³"`, ending with `"35.0 yd³"`, each spoken with "cubic yards". The first key replaces the `16.0 yd³` prefill. | `[ ]` |
| HE-8 | Next to `"CONFIRM"`, activate it. | Assertive alert (`role="alert"`) `"Haul volume 35.0 yd³ is above the 24.0 yd³ maximum. Enter 24.0 yd³ or less."` The haul volume is marked invalid. Focus does not move. | `[ ]` |
| HE-9 | Activate `"Delete last digit"` until empty, enter `1`, `8`, `Decimal point`, `5`. Choose a source. Activate `"CONFIRM"`. | The error is cleared. The button reads `"SENDING"` while busy. The screen closes to Main and the status block says `"SENT: LOADED / VHF"` (or INTERNET) and the time. | `[ ]` |
| HE-10 | Reopen, with no source chosen, and activate `"CONFIRM"`. | Alert `"Source is not selected. Select the source quarry, then tap Confirm."` and the `"Source"` combo box is marked invalid. | `[ ]` |
| HE-11 | Next after `"CONFIRM"`. | Button `"CANCEL"`. Activate: back to Main, nothing sent. | `[ ]` |
| HE-12 | Reopen, enter `5`, `Decimal point`, `0`, choose a source, activate `"CONFIRM"`. | Alert `"Haul volume 5.0 yd³ is below the 8.0 yd³ minimum. Enter 8.0 yd³ or more."` The haul volume is marked invalid. Nothing is sent. | `[ ]` |

### 2.5a PlantPicker

Open: DUMP-01 on Main with no route set, or with a route whose From is not a quarry, activate `"DUMPED AT HOPPER"`. With a route that has a quarry source and a destination plant the frame is sent at once and this screen does not open: check that too (PP-9). Needs no MySQL. Source: `PlantPicker.tsx`, `ui/primitives/ToggleGroup.tsx`, `copy/terms.ts` (`plantPickerLabels`, `plantMissingMessage`, `haulSourceMissingMessage`, `driverScreenNames`). Plant and quarry names are the `sites` names of the configuration. The picker shows six plants and, when the stored source is not a quarry, two quarries. No quantity is on this screen, so no unit is spoken.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| PP-1 | Activate `"DUMPED AT HOPPER"` with no route. | Plant Picker replaces Main and nothing is sent yet. Focus moves to its heading: `"SELECT PLANT"`, heading level 1, is spoken. Page title `Select plant, GhostLink`. | `[ ]` |
| PP-2 | Top, then Next. | Landmark `main`. Heading level 1 `"SELECT PLANT"`. Then `"DUMP-01"` and `"DUMPED AT HOPPER"` as text. | `[ ]` |
| PP-3 | Next. | Heading level 2 `"Source quarry"` (only when the stored source is not a quarry), then a radio group `"Source quarry"` with 2 radio buttons, none checked. Each is named by its site name and reads as `<n> of 2`. | `[ ]` |
| PP-4 | Next. | Heading level 2 `"Destination plant"`, then a radio group `"Destination plant"` with 6 radio buttons, none checked, each named by its site name and read as `<n> of 6`. | `[ ]` |
| PP-5 | Next. | Button `"CONFIRM"`, dimmed (disabled) while a required choice is missing. Choose one quarry and one plant, and it is no longer dimmed. | `[ ]` |
| PP-6 | Activate one plant, then one quarry. | Each activated name reads `"<name>, radio button, checked"`. Only one radio of a group is checked at a time. The check icon is silent, and the checked state is spoken, not only drawn. | `[ ]` |
| PP-7 | Activate `"CONFIRM"`. | The button reads `"SENDING"` while busy. The screen closes to Main, focus returns to the `"DUMPED AT HOPPER"` button, and the status block says `"SENT: DUMPED AT HOPPER / VHF"` (or INTERNET) and the time. The route now holds the chosen quarry and plant. | `[ ]` |
| PP-8 | Reopen the picker and look at `"CONFIRM"` before every required choice is made. Activate it. | The button is dimmed (disabled) and nothing happens. Nothing is sent. If the controller reports a missing choice, an alert is read instead, `"Plant is not selected. Select the destination plant, then tap Confirm."` or `"Source is not selected. Select the source quarry, then tap Confirm."`, and the group that lacks the choice is marked invalid and described by the alert. | `[ ]` |
| PP-9 | Cancel and send from a full route. Reopen the picker, activate `"CANCEL"`. Then set a Route with a quarry and a plant and activate `"DUMPED AT HOPPER"`. | Cancel closes the screen, focus returns to the `"DUMPED AT HOPPER"` button, nothing is sent and the route is unchanged. With a full route, no picker opens and the status block says `"SENT: DUMPED AT HOPPER / VHF"` (or INTERNET). | `[ ]` |
| PP-10 | Rotate to landscape. | Same reading order and names as PP-2 to PP-5, and no scrolling is needed to reach `"CONFIRM"` and `"CANCEL"`. | `[ ]` |

### 2.6 PourEntry

Open: MIX-01 with ticket 10482 (6.0 m³) on Main, activate `"POUR COMPLETE"`. Needs MySQL. Source: `PourEntry.tsx`, `ui/primitives/ToggleGroup.tsx`, `copy/terms.ts` (`pourLabels`, `pourMessages`, `pourValuesLine`). Return reasons are those of the configuration: Customer refused, Site not ready, Excess order, Rejected, quality, Hydration expired, Other.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| PE-1 | Activate `"POUR COMPLETE"` on Main. | Pour Entry replaces Main. Focus moves to its heading: `"POUR COMPLETE"`, heading level 1, is spoken. Page title `Pour complete, GhostLink`. | `[ ]` |
| PE-2 | Top, then Next. | Landmark `main`. Heading level 1 `"POUR COMPLETE"`. Then `"TICKET VOLUME"` `"6.0 m³"`. | `[ ]` |
| PE-3 | Next. | Toggle button, pressed, named `"Volume poured, 6.0 m³"`, with `"EDITING"` as its description (state, not part of the name). The value inside it is a polite live region. | `[ ]` |
| PE-4 | Next. | Toggle button, not pressed, named `"Volume returned, 0.0 m³"`, with `"OVERRIDE"` as its description. | `[ ]` |
| PE-5 | Next to the keypad group. | `"Volume poured keypad"`, group, with buttons `"1"` to `"9"`, `"Decimal point"`, `"0"`, `"Delete last digit"`. | `[ ]` |
| PE-6 | Activate `"4"`, `"Decimal point"`, `"0"`. | Polite live regions: the poured value reads `"4.0 m³"` and the returned value follows to `"2.0 m³"`. A group `"Return reason"` appears with 6 options, none checked. | `[ ]` |
| PE-7 | Activate `"CONFIRM"` with no reason. | Assertive alert `"Volume Returned 2.0 m³ needs a return reason. Select a reason."` followed by `"Poured 4.0 m³ · Returned 2.0 m³ · Ticket 6.0 m³ · Max total 6.5 m³"`. The `"Return reason"` group is described by the alert and marked invalid. | `[ ]` |
| PE-8 | Activate `"Excess order"`. | `"Excess order"`, radio button, checked. The alert is removed. | `[ ]` |
| PE-9 | Activate the volume returned toggle. | It becomes pressed and its state word changes to `"EDITING"`. The keypad group is now `"Volume returned keypad"`. | `[ ]` |
| PE-10 | Set poured to `7.0` with the poured toggle, then `"CONFIRM"`. | Alert `"Volume Poured plus Volume Returned is above the permitted maximum total. Lower a volume."` and the values line `"Poured 7.0 m³ · Returned 0.0 m³ · Ticket 6.0 m³ · Max total 6.5 m³"`. Both volume toggles are described by the alert. | `[ ]` |
| PE-11 | Next after the keypad. | `"Signee name"`, edit. Then `"CANCEL"` button, then `"CONFIRM"` button (DOM order: cancel first). | `[ ]` |
| PE-12 | Enter valid volumes (`6.0`, returned `0.0`) and activate `"CONFIRM"`. | The screen closes to Main. Status block: `"SENT: POUR COMPLETE / VHF"` (or INTERNET). The ticket card is gone. | `[ ]` |

### 2.7 NoTicketNotice

Open: MIX-01 with no Active Ticket and no stored pour entry, on Main, activate `"POUR COMPLETE"`. Source: `NoTicketNotice.tsx`, `terms.ts` (`noTicketMessage`).

| # | Step | Expected announcement | Result |
|---|---|---|---|
| NT-1 | Activate `"POUR COMPLETE"`. | The notice replaces Main. Focus moves to its heading, so `"POUR COMPLETE"`, heading level 1, is spoken. Page title `No ticket, GhostLink`. The message has `role="status"` but is present from the first render, so a separate announcement of it is not certain. | `[ ]` |
| NT-2 | Top, then Next. | Landmark `main`. Heading level 1 `"POUR COMPLETE"`. | `[ ]` |
| NT-3 | Next. | `"No ticket is active, so dispatch will enter the volumes. Tap Confirm to report the pour complete, or Cancel."` (the info icon is silent). | `[ ]` |
| NT-4 | Next. | `"CONFIRM"`, button, with the message of NT-3 read as its description. | `[ ]` |
| NT-5 | Next. | `"CANCEL"`, button. Activate: back to Main, nothing sent. | `[ ]` |
| NT-6 | Reopen, activate `"CONFIRM"`. | The button reads `"SENDING"`, then Main shows `"SENT: POUR COMPLETE / VHF"` (or INTERNET). | `[ ]` |

### 2.8 TicketView

Open: MIX-01 with ticket 10482 on Main, activate the ticket card button. Needs MySQL. Source: `TicketView.tsx`, `StatusDock.tsx`, `AllStatusesSheet.tsx`. Ticket values are those of section 1.4. The batch time is shown as `HH:mm` in Port of Spain time.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| TV-1 | Activate `"TICKET 10482 r1 KAMAL CONSTRUCTION 6.0 m³ ARIMA"`. | Ticket View replaces Main. Focus moves to its heading, so `"TICKET 10482 r1"`, heading level 1, is spoken. Page title `Ticket, GhostLink`. | `[ ]` |
| TV-2 | Top, then Next. | Landmark `main`. Heading level 1 `"TICKET 10482 r1"` (pattern `"TICKET <id> r<revision>"`). Then button `"CLOSE"`. | `[ ]` |
| TV-3 | Next. | Region `"Active ticket"` (a focus stop). | `[ ]` |
| TV-4 | Next through its contents. | Term and value pairs: `"Customer"` `"KAMAL CONSTRUCTION"`, `"Job site"` `"ARIMA"`, `"Mix design"` `"C25"`, `"Volume"` `"6.0 m³"`, `"Batch time"` `"<HH:mm>"`, `"Notes"` `"Gate B. Call the site foreman 30 min before arrival."` (`"NO NOTES"` when the ticket has none). | `[ ]` |
| TV-5 | Next. | Button `"DIRECTIONS"`. | `[ ]` |
| TV-6 | Next. | Region `"Status buttons"`. An empty status line. With no status sent: `"LOADED"`, `"EN ROUTE"`, `"ARRIVED ON SITE"` and `"ALL STATUSES"`, all buttons. | `[ ]` |
| TV-7 | Activate `"ALL STATUSES"`. | Dialog `"ALL STATUSES"`. Focus on `"Close all statuses"`, button. Then the 7 status buttons of the ready-mix truck. | `[ ]` |
| TV-8 | Activate `"Close all statuses"`. | Dialog closes. Focus returns to `"ALL STATUSES"`, button. | `[ ]` |
| TV-9 | Activate `"EN ROUTE"` in the dock. | The polite status line under the region name speaks `"SENT: EN ROUTE / VHF"` (or INTERNET). The three buttons move on to the next statuses. A failed send is spoken by a separate assertive alert line (two fixed regions, `StatusDock.tsx`), not by a role change. | `[ ]` |
| TV-10 | Activate `"CLOSE"`. | Back to Main. Focus moves to the Main heading: `"Status"`. | `[ ]` |

### 2.9 Directions

Open: ticket card icon button `"DIRECTIONS"` on Main, or `"DIRECTIONS"` in TicketView. Without a ticket: Menu, `"DIRECTIONS"`, with a Route destination set. Source: `Directions.tsx`, `ticket-screens.ts`, `terms.ts` (`directionsLabels`). Destination coordinates for the sample ticket are those of section 1.4.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| DI-1 | Activate `"DIRECTIONS"`. | Directions replaces the screen. Focus moves to its heading, so `"DIRECTIONS"`, heading level 1, is spoken. Page title `Directions, GhostLink`. | `[ ]` |
| DI-2 | Top, then Next. | Landmark `main`. Heading level 1 `"DIRECTIONS"`. Button `"DISMISS"`. | `[ ]` |
| DI-3 | Next. | `"Destination"` `"ARIMA"` (pattern: the job site, or the route destination, in capitals). | `[ ]` |
| DI-4 | Online, with a GPS fix. Next. | `"Open in"`, then links `"Open in Google Maps"`, `"Open in Apple Maps"`, `"Open in Waze"`. The visible words are GOOGLE, APPLE and WAZE. The links open a new tab with no spoken warning. | `[ ]` |
| DI-5 | Refuse location (or no fix), reopen. | Status `"GPS has no fix, so directions cannot start. Wait for a GPS fix. Status buttons still work."` and no links. | `[ ]` |
| DI-6 | With the page open and a GPS fix, switch off Wi-Fi and mobile data, then reopen Directions. | Image `"Destination is 12.4 km away. Turn to bearing 87 deg relative to your heading."` (pattern `"Destination is <distance> away. Turn to bearing <n> deg relative to your heading."`). Then `"DISTANCE"` `"12.4 km"`, `"BEARING"` `"87 deg"`, `"ETA"` `"17 min"` (or `"UNAVAILABLE"` when you are not moving). The image label is not a live region: it is not announced again when the heading changes. | `[ ]` |
| DI-7 | Next. | Region `"Status buttons"` as in TV-6. Activating a status here sends it as on Main. | `[ ]` |
| DI-8 | Activate `"DISMISS"`. | Back to Main. Focus moves to the Main heading: `"Status"`. | `[ ]` |

### 2.10 CancelNotice

Open: MIX-01 with ticket 10482 on Main (or TicketView or Directions). On the Dashboard, cancel the ticket from the row's Actions menu. Needs MySQL. Source: `CancelNotice.tsx`, `ticket-screens.ts` (`resolveScreen`), `terms.ts` (`cancelNoticeMessage`).

| # | Step | Expected announcement | Result |
|---|---|---|---|
| CN-1 | Leave the phone on Main, untouched, and cancel the ticket on the Dashboard. | The notice replaces Main by itself. Focus moves to its heading `"TICKET CANCELLED"` (page title `Ticket cancelled, GhostLink`) and its alert is mounted with the screen, so `"Ticket 10482 for KAMAL CONSTRUCTION at ARIMA is cancelled. Directions now use the route destination. Tap Dismiss."` is expected to be spoken without any gesture. Pattern: `"Ticket <id> for <CUSTOMER> at <JOB SITE> is cancelled. ..."`. | `[ ]` |
| CN-2 | Top, then Next. | Landmark `main`. Heading level 1 `"TICKET CANCELLED"` (warning icon silent). | `[ ]` |
| CN-3 | Next. | The message of CN-1 as text. | `[ ]` |
| CN-4 | Next. | Button `"DISMISS"`. | `[ ]` |
| CN-5 | Next. | Region `"Status buttons"` with the status buttons (ticket gone, so the first three statuses and `"ALL STATUSES"`). | `[ ]` |
| CN-6 | Repeat CN-1 with TicketView open, then with Directions open. | Same announcement. The notice replaces the open screen. | `[ ]` |
| CN-7 | Activate `"DISMISS"`. | Back to Main. The ticket card is gone. Focus moves to the Main heading: `"Status"`. | `[ ]` |

---

## 3. Dashboard (NVDA)

Run with the stubbed console of section 1.3 (`dash-dark-compact`). Dialogs are Radix dialogs: focus goes to the first focusable control, which is the `"Close"` icon button, and the page behind is hidden from the reader.

### 3.1 Console

Source: `Console.tsx`, `ConsoleHeader.tsx`, `AlertArea.tsx`, `AlertRow.tsx`, `FleetPanel.tsx`, `TicketList.tsx`, `DataTable.tsx`, `Panel.tsx`, `PanelState.tsx`, `shortcuts.ts`.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| CO-1 | Page loads. `NVDA+T`. | Title `"GhostLink"` (the same title as the Driver App). | `[x] NVDA 2026.3 automated`. Heard `"Ghost Link - Google Chrome for Testing"`: the synthesizer splits the camel-case title, and the DOM title is `GhostLink`. |
| CO-2 | `NVDA+F7`, Landmarks. | Navigation `"Skip links"`. Banner. Main `"Dispatch console"`, containing regions `"ALERTS"`, `"FLEET"`, `"TICKETS"`, `"MAP"`, `"INVENTORY"` and `"FRAMES"`. Content info (footer). (`VOLUMES` is a tab at this width, so it is not a region until selected.) | `[x] NVDA 2026.3 automated` (with `D` and `Shift+D` instead of the Elements list). NVDA joins the main landmark and the first region: `"Dispatch console, main landmark, ALERTS, region"`. INVENTORY is read `"INVENTORY, property page, INVENTORY, region"` (property page is NVDA's word for the tab panel). |
| CO-3 | `NVDA+F7`, Headings. | Level 1 `"GHOSTLINK DISPATCH"`. Level 2, in this order: `"ALERTS"`, `"FLEET"`, `"TICKETS"`, `"MAP"`, `"INVENTORY"`, `"FRAMES"`. | `[x] NVDA 2026.3 automated` (with `H` instead of the Elements list). |
| CO-4 | `Tab` from the top of the page. | Link `"Skip to Alert Area"`. `Tab`: link `"Skip to fleet table"`. Activate the first: focus moves to the alerts cell, a container with no role. Write down what is read. | `[x] NVDA 2026.3 automated`. The first link was focused by the test harness, then NVDA `Tab`, `Shift+Tab` and `Enter`. On activation NVDA reads on from the target: `"Dispatch console, main landmark, ALERTS, region, ALERTS, heading, level 2, UPDATED 14:31:07, CRITICAL 3WARNING 4, Active alerts, list, ..."`. |
| CO-5 | Read the header in browse mode, then `Tab` through its controls. | `"GHOSTLINK DISPATCH"` (heading 1). `"14:32:07 AST (UTC-4)"` (time). `"ONLINE updated <HH:mm:ss>"`, `"RADIO OFF"`, `"TX STATION: NONE"`. Controls: `"LISTEN"`, button. `"TRANSMIT"`, toggle button, not pressed. `"Theme: DARK"` (or `"Theme: LIGHT"`), button. `"Keyboard shortcuts"`, button. | `[x] NVDA 2026.3 automated`. In browse mode the three lamps are one line with no space between them: `"ONLINE updated 14:31:07RADIO OFFTX STATION: NONE"` (open finding, see the task 21 report). The controls are read as expected, with `"banner landmark"` before `"LISTEN, button"`. |
| CO-6 | Activate `"Theme: DARK"`. | The name changes to `"Theme: LIGHT"` and the page turns light. The name carries the visible word and the state, so there is no separate "pressed" or "not pressed" (`ThemeToggle.tsx` drops `aria-pressed`). Activate again: `"Theme: DARK"`. | `[x] NVDA 2026.3 automated`. On activation NVDA speaks only the new name (`"Theme: LIGHT"`, then `"Theme: DARK"`). |
| CO-7 | Move into the Alert Area. | Counts `"CRITICAL 3"`, `"WARNING 4"`. List `"Active alerts"` with 7 items. Critical rows come first. | `[x] NVDA 2026.3 automated`. The counts are one line with no space: `"CRITICAL 3WARNING 4"`. In browse mode a row's visible text is also run together, for example `"CRITICAL 2 min HYDRATION EXPIRYMIX-02Truck MIX-02 ..."` (open finding). In focus mode the row's name is read as in CO-8. |
| CO-8 | `Tab` to the current alert row (focus mode). | The row is a list item with an accessible name that summarises the alert (`AlertRow.tsx`, `alertRowLabels.row`). Pattern: `"Critical alert, <n> min. HYDRATION EXPIRY MIX-02. Truck MIX-02 passed its hydration limit. Call the driver."`, list item, `<k> of 7`. An acknowledged row reads `"Critical alert, acknowledged <HH:mm:ss>. ..."`. Record exactly what is read when it takes focus. | `[x] NVDA 2026.3 automated`. In focus mode with `NVDA+Tab`: `"Critical alert, 2 min. HYDRATION EXPIRY MIX-02. Truck MIX-02 passed its hydration limit. Call the driver., list item, focused, read only, 1 of 7, level 1"`. NVDA adds `"read only"` and the list `"level 1"`. |
| CO-9 | `Down Arrow` and `Up Arrow`, `End`, `Home` on a row. | Focus moves between the active rows and each row is read as in CO-8. `UNDELIVERED 10471 MIX-02` reads `"Ticket 10471 is undelivered after 5 attempts. Resend the ticket or call the driver."` and `NO CONTACT DUMP-05` reads `"Truck DUMP-05 has sent no frame since <HH:mm:ss>. Call the driver on voice."` | `[x] NVDA 2026.3 automated` (focus mode). Each row is read with its position, for example `"..., 2 of 7, level 1"`. |
| CO-10 | Open the warning rows (`HAUL REVIEW`, `VOLUME REVIEW`). `Tab` inside a row. | Buttons named per alert, for example `"Open: Volume review MIX-01"` then `"Acknowledge: Volume review MIX-01"`. The visible text stays `OPEN` and `ACK`, and each name contains it (WCAG 2.5.3). No two buttons in the Alert Area have the same name. | `[x] NVDA 2026.3 automated`. Unique names are checked in the DOM. |
| CO-11 | On a row, pass-through `A`. | The alert is acknowledged. The row leaves the list, `"ACKNOWLEDGED (1)"` appears as a collapsed summary below the list, and focus moves to the next active row (read as in CO-8). | `[x] NVDA 2026.3 automated`. Heard `"Critical alert, 1 min. NO CONTACT DUMP-05. ..., 1 of 6, level 1"`. The `ACKNOWLEDGED (1)` summary is checked in the DOM. |
| CO-12 | Pass-through `2`. | Focus goes into the fleet table: `"Fleet"`, grid, with column headers `"CALL SIGN"`, `"STATUS"`, `"LAST SEEN"`, `"AGE"`, `"LOAD"` (sortable headers are buttons with a sort state). The first row is `"DUMP-05"` with `"NO CONTACT"`. Other rows read for example `"DUMP-01 LOADED <HH:mm:ss> <n> min 18.5 yd³"`. | `[x] NVDA 2026.3 automated`. NVDA calls the grid a table: `"Fleet, table. DUMP-05 NO CONTACT 14:09:00 23 min, row, not selected"`. In browse mode: `"table, with 11 rows and 5 columns, Fleet"` and headers such as `"row 1, column 1, button, CALL SIGN"`. |
| CO-13 | Pass-through `/`, then type `xyz`. | `"FILTER /"`, search edit. The table is replaced by the status `"No call sign or status matches "xyz". Clear the filter to see the whole fleet."` (polite, read when it appears). Clear the text to restore. | `[x] NVDA 2026.3 automated`. Heard `"FILTER slash, edit, blank"` (role `edit`, not `search edit`). The status is read after each typed letter, without the quotation marks: `"z. No call sign or status matches xyz . Clear the filter to see the whole fleet."` Guidepup cannot press `/` as a key, so it was typed. |
| CO-14 | Pass-through `3`. | Focus goes into the tickets grid: `"Tickets"`, grid, 6 rows. Above it, the list `"Undelivered tickets"` with `"UNDELIVERED 10471 MIX-02. Ticket 10471 is undelivered after 5 attempts. Resend the ticket or call the driver."` and button `"Resend ticket 10471"`. In rows: buttons `"Open ticket 10490"` (visible text is the number), `"Resend ticket 10471"` and `"Actions for ticket 10490"`. The panel button is `"NEW TICKET"`. | `[x] NVDA 2026.3 automated`. Heard `"TICKETS, region. Tickets, table. Open ticket 10490 MIX-04 CREATED Pending ..., row, not selected"`. In browse mode: `"table, with 7 rows and 21 columns, Tickets"`, which counts the header row. `"NEW TICKET, button, N"` (NVDA reads the shortcut). |
| CO-15 | Activate `"Actions for ticket 10490"`. | A menu opens with menu items such as `"Edit ticket"`, `"Mark ARRIVED/POURING"`, `"Mark COMPLETED"`, `"Cancel ticket"` (only the legal ones for that status). `Esc` closes it and focus returns to `"Actions for ticket 10490"`. | `[x] NVDA 2026.3 automated`. Heard `"Actions for ticket 10490, menu button, collapsed, sub Menu"`, then `"Edit ticket, 1 of 2"` and `"Cancel ticket, 2 of 2"`. A CREATED ticket has only these two actions. |
| CO-16 | Pass-through `4`. | Focus goes to the map: `"Fleet map. The fleet table lists the same positions."`, application. Markers are images named like `"DUMP-01, Loaded, position at <HH:mm>"` and `"DUMP-05, NO CONTACT 14:09, last status En Route"`. | `[x] NVDA 2026.3 automated` for the map name. On focus NVDA says `"Fleet map. The fleet table lists the same positions.. Map, region"` without the word application. Browse mode reads `"application, Fleet map. ..."`. NVDA does not read inside an application, so the marker names were checked in the DOM only. |
| CO-17 | Move to INVENTORY, then to the tab list. | Tab list `"Inventory and volumes"` with tabs `"INVENTORY"` (selected) and `"VOLUMES"`. `Right Arrow` selects `"VOLUMES"`, tab, selected, and the region changes to `"VOLUMES"`. Inventory grid `"Inventory"` marks a low level with the word `"LOW"` (row `"Block Plant"`, cell `"QUARTZITE, column 2, LOW 80.0 yd³"`). | `[x] NVDA 2026.3 automated`. Doc corrected: the grid shows the plant's display name `Block Plant`, not the code `BLOCK_PLANT`. NVDA reads each selected tab twice, once on focus and once on selection (`"VOLUMES, tab, selected, 2 of 2. VOLUMES, tab, selected, 2 of 2"`). |
| CO-18 | Move to the logs tab list. | Tab list `"Logs"`: `"FRAMES"` (selected), `"BILLING"`, `"HAULS"`, `"RETURNED"`, `"HYDRATION"`. Selecting a tab changes the level 2 heading to its name (for example `"BILLING"`). | `[x] NVDA 2026.3 automated`. Heard `"Logs, tab control. FRAMES, tab, selected, 1 of 5"`. Each newly selected tab is read twice, as in CO-17. |
| CO-19 | Footer. | Content info. List `"Session counters"` (`FRAMES OK`, `DISCARDED`, `STATUS`, `BEACONS`, `ACKS` with their RADIO and INTERNET counts), then `"LAST SYNC <HH:mm:ss>"`. | `[x] NVDA 2026.3 automated`. Heard `"content info landmark, Session counters, list, with 4 items, FRAMES OK 52DISCARDED 4"`, `"STATUSRADIO 40INTERNET 12"`, `"BEACONSRADIO 7INTERNET 3"`, `"ACKSRADIO 5INTERNET 2"`, `"LAST SYNC 14:31:07"`. The words of each item run together (open finding). |
| CO-20 | At +45 s, with focus in any panel. | The critical alert is spoken at once, interrupting current speech, with no focus change: `"Critical: HYDRATION EXPIRY MIX-04. Truck MIX-04 passed its hydration limit. Call the driver."` The Alert Area count becomes `"CRITICAL 4"`. | `[x] NVDA 2026.3 automated`, with the alert sent over the stubbed `/ws` and no timer. It was spoken once, with no focus change. NVDA does not interrupt for it: when the alert arrived while a focused row was being read, the log has it after the row text, in the same utterance. A warning is treated the same way (CO-21). This is NVDA's handling of `role="alert"`, and the markup is assertive as intended. |
| CO-21 | At +90 s. | The warning is spoken after the current speech, without interrupting it: `"Warning: LOW STOCK CONCRETE_PLANT_2. CONCRETE_PLANT_2 LIMESTONE stock is 90.0 yd³, below 100.0 yd³. Order aggregate."` Alerts that arrive in one render are joined into one message for their level, and each new message is a new element, so a text identical to the last one is spoken again (`AlertArea.tsx`, `newAnnouncements`). Only the added message is read, not the earlier ones (`aria-atomic="false"`). | `[x] NVDA 2026.3 automated`. Spoken once, after the item being read, without the earlier critical message. At symbol level "some" the code is read as `"CONCRETE PLANT 2"`. |
| CO-22 | At +135 s. | The header lamp changes to `"OFFLINE last update <HH:mm:ss>"` (not a live region). The console speaks one polite message, `"Connection to the server lost. Panels keep their last data and show the time of their last update."` (`ConnectionAnnouncer.tsx`). Count how many announcements you hear: expected one. The panels add visible offline lines that are not live regions, so they are not spoken on their own, but are read when you move to them: `"ALERTS: no connection to the server. New alerts will not appear until the connection returns."`, `"FLEET: no connection to the server. Showing data from 14:31:07."`, the same for `"TICKETS"` (data), `"MAP"` (positions), `"INVENTORY"` (levels) and `"FRAMES"` (data). | `[x] NVDA 2026.3 automated`, with the connection dropped through the stubbed `/ws`. The message was announced exactly once. The lamp reads `"OFFLINE last update 14:31:07"`, `TRANSMIT` reads `"toggle button, unavailable, not pressed"`, and all six offline lines were read in browse mode. |

### 3.2 TicketForm

Open: tickets panel, activate `"NEW TICKET"` or pass-through `N`. Source: `TicketForm.tsx`, `Field.tsx`, `NumberInput.tsx`, `ticket-form-model.ts`, `ticket-validation.ts`, `terms.ts` (`ticketFormLabels`).

| # | Step | Expected announcement | Result |
|---|---|---|---|
| TF-1 | Activate `"NEW TICKET"`. | Dialog `"NEW TICKET"`, with the description `"Create a delivery ticket. It is sent to the driver when saved."` Focus lands on `"Close"`, button. The title is a level 2 heading. | `[x] NVDA 2026.3 automated`. NVDA reads the dialog twice when it opens, once for the focus and once for the browse-mode caret: `"NEW TICKET, dialog, Create a delivery ticket. ... Close, button. NEW TICKET, dialog, ... button, Close"`. This is NVDA's behaviour with every Radix dialog (TD-1, VC-2, TC-2, SH-1). |
| TF-2 | `Tab` through the fields. | `"Ticket ID"`, edit, with the hint `"Leave blank to assign the next ID."`. `"Call sign"`, combo box. `"Customer"`, edit. `"Job site"`, edit. `"Site latitude"`, edit. `"Site longitude"`, edit. `"Mix design"`, edit. `"Volume"`, edit. `"Batch time"`, edit, with `"YYYY-MM-DD HH:mm, 24-hour, Port of Spain time."` and the current local time as its value. `"Batching plant"`, combo box, `"None"`. `"Notes (optional)"`, edit. Buttons `"CLOSE"` and `"CREATE TICKET"`. The latitude and longitude fields also read the description `"Unit: degrees"` and the volume field `"Unit: cubic metres"` (`NumberInput.tsx`). The visible suffixes `deg` and `m³` are hidden from the reader, so the unit is spoken once. | `[x] NVDA 2026.3 automated`. Heard as expected, in this order, starting with `"form landmark. Ticket ID, edit, Leave blank to assign the next ID., blank"`. The batch time reads `"selected 2025-03-12 14:32"`. `deg` is not spoken. |
| TF-3 | Open `"Call sign"`. | A list with `"MIX-01"` and `"MIX-02"`. The chosen one is marked selected. | `[x] NVDA 2026.3 automated`. With nothing chosen yet, heard `"list. MIX-01, not selected, 1 of 2"` and `"MIX-02, not selected, 2 of 2"`. |
| TF-4 | Activate `"CREATE TICKET"` with the form empty. | Focus moves to the first invalid field, `"Call sign"`, combo box, invalid. Its message `"Target call sign "" is not a provisioned ready-mix call sign. Choose a ready-mix truck."` is read once, as the field's description. The error of the focused field is not also a live alert (`Field.tsx`, `errorLive`). | `[x] NVDA 2026.3 automated`. Fixed in task 21: NVDA used to read the message twice, as the description and again as `"alert, ..."`. Now it says `"Call sign, combo box, collapsed, invalid entry, opens list, Target call sign is not a provisioned ready-mix call sign. ..."` once. The `""` is not spoken. |
| TF-5 | Choose `"MIX-01"`, activate `"CREATE TICKET"`. | Focus moves to `"Customer"`, edit, invalid, with the description `"Customer name is empty. Enter a customer name."` (read once). | `[x] NVDA 2026.3 automated`. Heard `"Customer, edit, invalid entry, Customer name is empty. Enter a customer name., blank"`. |
| TF-6 | Fill every field (section 1.4 values) except Batch time `tomorrow`. Activate `"CREATE TICKET"`. | Focus moves to `"Batch time"`, edit, invalid, with the description `"Batch time is not a valid time. Enter the date and time as YYYY-MM-DD HH:mm in 24-hour Port of Spain time."` (read once, after the hint). | `[x] NVDA 2026.3 automated`. The fields were filled by the harness, then NVDA `Enter` on CREATE TICKET. Heard the hint, the message and the value `tomorrow`. |
| TF-7 | Fix the batch time and activate `"CREATE TICKET"`. | The button reads `"SAVING"` while busy. In the stubbed console the server has no database, so a general error is announced as an alert (text from the server; write it down). Focus stays on the button. | `[x] NVDA 2026.3 automated`. Fixed in task 21: the busy button was `disabled`, so focus fell to the page and NVDA said `"Ghost Link, document"`. It is now `aria-disabled` while saving. Heard `"unavailable. alert, The database is unavailable. Retry when the server reconnects."`, and focus stays on CREATE TICKET. |
| TF-8 | `Tab` past `"CREATE TICKET"`. | Focus wraps to `"Close"`. In browse mode the console behind is not reachable. | `[x] NVDA 2026.3 automated`. Heard `"Close, button"`. In browse mode `D` gives `"no next landmark"`. |
| TF-9 | `Esc`. | Dialog closes. Focus returns to the control that was focused when it opened: `"NEW TICKET"`, button (or the element you pressed `N` on). | `[x] NVDA 2026.3 automated`. Heard `"Ghost Link, document, ... TICKETS, region. NEW TICKET, button, N"`. NVDA names the document first whenever a dialog closes. |
| TF-10 | Open the Actions menu of ticket 10490, `"Edit ticket"`. | Dialog `"EDIT TICKET 10490"`, description `"Ticket 10490 is at revision 1. Saving stores revision 2 and sends it again."` `"Ticket ID"` is dimmed (disabled). The submit button reads `"SAVE CHANGES"`. `Esc` returns focus to the Actions button. | `[x] NVDA 2026.3 automated`. Fixed in task 21: focus used to return to the menu item, which no longer exists, so NVDA said only `"Ghost Link, document"`. Now it returns to `"Actions for ticket 10490, menu button, collapsed, sub Menu"`. This also applies to Cancel ticket. The dimmed field is read in browse mode as `"Ticket ID"`, then `"edit, unavailable, 10490"`. |

### 3.3 TicketDetail

Open: tickets grid, activate `"Open ticket 10482"` (or `Enter` on its row). Source: `TicketDetail.tsx`, `DataTable.tsx`, `PanelState.tsx`, `terms.ts` (`ticketDetailLabels`, `ticketDetailStates`).

| # | Step | Expected announcement | Result |
|---|---|---|---|
| TD-1 | Activate `"Open ticket 10482"`. | Dialog `"TICKET 10482"` (level 2 heading) with the description `"Ticket 10482 for Maharaj Homes at Couva Pour Site, call sign MIX-01."` Focus lands on `"Close"`, button. | `[x] NVDA 2026.3 automated`. The dialog is read twice on opening, as in TF-1. |
| TD-2 | Read the dialog in browse mode. | Sections are regions with level 3 headings, in this order: `"LATEST REVISION"`, `"POUR RECORD"`, `"REVISION HISTORY"`, `"DELIVERY ATTEMPTS"`, `"VOLUME AUDIT"`. | `[x] NVDA 2026.3 automated` (with `H`). |
| TD-3 | Read `"LATEST REVISION"`. | Term and value pairs: `"STATUS"` `"ARRIVED/POURING"`, `"DELIVERY"` `"Delivered"`, `"REV"` `"1"`, `"CALL SIGN"` `"MIX-01"`, `"CUSTOMER"` `"Maharaj Homes"`, `"JOB SITE"` `"Couva Pour Site"`, `"MIX"` `"C25"`, `"VOLUME"` `"6.0 m³"`, `"BATCH TIME"` `"<YYYY-MM-DD HH:mm>"`, `"BATCHING PLANT"` `"CONCRETE_PLANT_2"`, `"NOTES"` `"NONE"`. | `[x] NVDA 2026.3 automated`. Read as `"list, with 22 items"` of terms and values. At symbol level "some" NVDA reads `"ARRIVED slash POURING"`, `"C 25"`, `"6.0 m superscript 3"` and `"CONCRETE PLANT 2"`. |
| TD-4 | Read `"POUR RECORD"`. | Button `"CORRECT VOLUMES"`. Pairs include `"ORDERED"` `"6.0 m³"`, `"VOLUME POURED"` `"5.0 m³"`, `"VOLUME RETURNED"` `"1.0 m³"`, `"RETURN REASON"` `"Customer refused"`. Times the stub does not give read `"NOT REPORTED"`. No `"CORRECTED"` text for this ticket. | `[x] NVDA 2026.3 automated`. |
| TD-5 | `Tab` to the history table. | Region `"Revisions"` (a focus stop), then a table with column headers `"REV"`, `"ACTION"`, `"STORED"`, `"CUSTOMER"`, `"JOB SITE"`, `"MIX"`, `"VOLUME"`, `"BATCH TIME"`. With `Ctrl+Alt+Arrow`, each cell is read with its column header. | `[x] NVDA 2026.3 automated`. The region is a focus stop (`"REVISION HISTORY, region. Revisions, region"`). The table is read as `"table, with 2 rows and 8 columns"`, and `Ctrl+Alt+Right` gives `"ACTION, column 2, ISSUE"`. |
| TD-6 | `Tab` to the attempts table. | Region `"Delivery attempts"`, table headers `"REV"`, `"NO"`, `"TRANSPORT"`, `"STARTED"`, `"ENDED"`, `"RESULT"`, one row `1`, `1`, `INTERNET`, ..., `PUSHED`. | `[x] NVDA 2026.3 automated` (browse mode, with `T` and line reading). |
| TD-7 | Read `"VOLUME AUDIT"`. | Status `"TICKET 10482: no Volume Audit Entry. An entry appears when a dispatcher or the driver changes the volumes."` While it loads you may first hear `"TICKET 10482: loading the volume audit entries."` | `[x] NVDA 2026.3 automated`. The loading message was not heard: the stub answers at once. |
| TD-8 | Activate `"CORRECT VOLUMES"`. | A second dialog opens (see 3.4). `Esc` there returns focus to `"CORRECT VOLUMES"`, button, inside the first dialog. | `[x] NVDA 2026.3 automated`. On return NVDA reads the first dialog's name and description again before the button. |
| TD-9 | With the dialog open at the +135 s event. | Polite status inside the dialog: `"TICKET 10482: no connection to the server. Showing ticket data from <HH:mm:ss>. History, attempts and audit are not refreshed."` | `[x] NVDA 2026.3 automated`, with the connection dropped through the stubbed `/ws`. Fixed in task 21: NVDA used to say nothing. The line was not a live region, and the console's own announcement is hidden behind the modal. A polite region in the dialog (`TicketDetail.tsx`, `data-part="detail-connection"`) now gives `"TICKET 10482: no connection to the server. Showing ticket data from 14:31:07. History, attempts and audit are not refreshed."`, spoken once. |
| TD-10 | `Esc`. | Dialog closes. Focus returns to `"Open ticket 10482"`, button, in the tickets grid. | `[x] NVDA 2026.3 automated`. Heard `"... Tickets, table. Open ticket 10482, row 5, TICKET, column 1. Open ticket 10482, button"`. |

### 3.4 VolumeCorrectionDialog

Open: Alert Area, the `VOLUME REVIEW MIX-01` row, `"OPEN"`. Or from TicketDetail, `"CORRECT VOLUMES"`. Source: `VolumeCorrectionDialog.tsx`, `Field.tsx`, `terms.ts` (`volumeDialogLabels`, `volumeMessages`).

| # | Step | Expected announcement | Result |
|---|---|---|---|
| VC-1 | Read the alert row. | Name `"Warning alert, <n> min. VOLUME REVIEW MIX-01. Ticket 10482: ordered 6.0 m³, poured 5.0 m³, returned 2.0 m³, tolerance 0.5 m³. Poured plus returned is above the ticket volume by more than the tolerance. Correct the volumes."`, then buttons `"Open: Volume review MIX-01"` and `"Acknowledge: Volume review MIX-01"`. | `[x] NVDA 2026.3 automated` (focus mode). `m³` is read as `"m superscript 3"`. |
| VC-2 | Activate `"OPEN"`. | Dialog `"CORRECT VOLUMES"` with the description `"Ticket 10482 of MIX-01. Ordered 6.0 m³, tolerance 0.5 m³. It is now poured 5.0 m³, returned 1.0 m³."` (the stub's pour record differs from the alert text; both are fixture data). Focus lands on `"Close"`, button. | `[x] NVDA 2026.3 automated`. The dialog is read twice on opening, as in TF-1. |
| VC-3 | `Tab` through the fields. | `"NEW VOLUME POURED"`, edit, `"5.0"`, description `"Unit: cubic metres"` then `"In steps of 0.1 m³."`. `"NEW VOLUME RETURNED"`, edit, `"1.0"`, description `"Unit: cubic metres"` then `"In steps of 0.1 m³. Enter 0.0 m³ when nothing came back."`. `"RETURN REASON"`, combo box, `"Customer refused"`. `"DISPATCHER NAME"`, edit. Buttons `"CANCEL"`, `"APPLY"`. | `[x] NVDA 2026.3 automated`. Values are read as `"selected 5.0"` and `"selected 1.0"`, and the unit description and hint as one description. |
| VC-4 | Set poured `7.0`, returned `0.0`, leave the name empty. Activate `"APPLY"`. | Focus moves to the first invalid field and announces it as invalid, with its message as its description (read once): `"Poured 7.0 m³ plus returned 0.0 m³ is above the ticket volume plus tolerance of 6.5 m³. Lower one of the volumes."` The errors of the other fields stay live alerts: `"Dispatcher name is empty. Enter the name of the dispatcher who corrects the volumes."` | `[x] NVDA 2026.3 automated`. Fixed in task 21: the focused field's message used to be read twice, as the description and as an alert. Now it is read once, followed by `"alert, Dispatcher name is empty. ..."`. |
| VC-5 | Set poured `5.0`, returned `1.0`, reason `"Customer refused"`, name `A. Ramdeen`. Activate `"APPLY"`. | The button reads `"APPLYING"` and is dimmed. The first call returns 503: alert starting `"Ticket 10482 volumes were not corrected."` followed by `"The database is unavailable. Press APPLY to retry. The same Correction ID is sent, so a repeat cannot apply twice."` | `[x] NVDA 2026.3 automated`. Fixed in task 21: APPLY is now `aria-disabled` while applying, so NVDA says `"unavailable"` and focus stays on APPLY. Before, it was `disabled` and NVDA said `"Ghost Link, document"`. |
| VC-6 | Activate `"APPLY"` again. | The retry succeeds and the dialog closes. Focus returns to the button that opened it (`"OPEN"` in the Alert Area, or `"CORRECT VOLUMES"` in the detail). | `[x] NVDA 2026.3 automated` (from the Alert Area). Heard `"... Active alerts, list. Open: Volume review MIX-01, button"`. |
| VC-7 | Reopen and activate `"CANCEL"`. | Dialog closes, nothing is sent, focus returns as in VC-6. | `[x] NVDA 2026.3 automated`. |
| VC-8 | `Tab` around the dialog. | Focus cycles inside it. The console behind is not reachable in browse mode. | `[x] NVDA 2026.3 automated`. After APPLY, `Tab` wraps to `"Close, button"`. In browse mode `D` gives `"no next landmark"`. |

### 3.5 HaulVolumeCorrectionDialog

Open: Alert Area, the `HAUL REVIEW DUMP-01` row, `"OPEN"`. Or LOGS, tab `"HAULS"`, button `"CORRECT entry 2 of DUMP-01"`. The component and its file keep the old name: `TonnageCorrectionDialog.tsx` (haul-cubic-yards Req 10.5), and so does the UI review record `docs/ui-review/TonnageCorrectionDialog.md`. Source: `TonnageCorrectionDialog.tsx`, `Field.tsx`, `TonnageLog.tsx`, `terms.ts` (`haulVolumeDialogLabels`, `haulVolumeDialogDescription`, `haulVolumeDialogHint`, `haulVolumeMessages`), `alert-text.ts` (`haulReviewDetail`). The spoken unit is "cubic yards": `NumberInput` describes the field with `"Unit: cubic yards"` (`unitDescription`). The Haul Review rows below need their `[ ]` ticked by you. The earlier automated NVDA run covered the old tonne wording, so these rows were reset.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| TC-1 | Read the alert row. | Name `"Warning alert, <n> min. HAUL REVIEW DUMP-01. Reported 35.0 yd³ is outside the vehicle class bounds. Bounds are 8.0 yd³ to 24.0 yd³. Correct the haul entry."`, then buttons `"Open: Haul review DUMP-01"` and `"Acknowledge: Haul review DUMP-01"`. The words "tonnage", "tonnes" and "scale" are not heard. | `[ ]` |
| TC-2 | Activate `"OPEN"`. | Dialog `"CORRECT HAUL VOLUME"` with the description `"Entry 2 of DUMP-01. It is now 16.0 yd³. The stockpile of the plant changes by the difference."` Focus lands on `"Close"`, button. | `[ ]` |
| TC-3 | `Tab`. | `"NEW HAUL VOLUME"`, edit, `"16.0"`, description `"Unit: cubic yards"` then `"8.0 yd³ to 24.0 yd³ in steps of 0.1 yd³."`. `"DISPATCHER NAME"`, edit. Buttons `"CANCEL"`, `"APPLY"`. | `[ ]` |
| TC-4 | Enter `18.55`, leave the name empty, activate `"APPLY"`. | Each failed rule is named: the haul volume message mentions `0.1`, for example `"Haul volume 18.55 yd³ has more than one decimal place. Enter it to 0.1 yd³."`, and `"Dispatcher name is empty."` The haul volume field is marked invalid. Focus moves to the first invalid field, `"NEW HAUL VOLUME"`, so its error is read once, as its description. The dispatcher error is a live alert. | `[ ]` |
| TC-5 | Enter `18.5`, name `A. Ramdeen`, activate `"APPLY"`. | The first call returns 503: an alert that names haul entry 2, says the database is unavailable and says to press APPLY to retry. Focus stays on APPLY. | `[ ]` |
| TC-6 | Activate `"APPLY"` again. | The dialog closes. Focus returns to the button that opened it (`"OPEN"` or `"CORRECT entry 2 of DUMP-01"`). | `[ ]` |
| TC-7 | Reopen from the HAULS tab and activate `"CANCEL"`. | Dialog closes. Focus returns to `"CORRECT entry 2 of DUMP-01"`, button. Visible text is `CORRECT`. The HAULS tab's audit view may read `"alert, The corrections of haul entry 2 could not be read. ..."`, because the stub does not answer that read and the real server has no database. | `[ ]` |

### 3.5a Haul Review and Unrouted Dump alerts

Open: the Alert Area. The stub of section 1.3 has no `DUMP_UNROUTED` alert and no pre-cutover Haul Review Alert. Add both to the scratch spec by sending them over the stubbed `/ws` after `openConsole`, for example:

```ts
handle.send({ type: "alert", alert: { id: 8, type: "DUMP_UNROUTED", status: "ACTIVE", callSign: "DUMP-01", frameId: "DUMP-01:7:1741804320", detail: { sourceCode: 0, destCode: 0 }, createdAt: NOW } });
handle.send({ type: "alert", alert: { id: 9, type: "TONNAGE_REVIEW", status: "ACTIVE", callSign: "DUMP-02", frameId: "DUMP-02:4:1741804200", detail: { preCutover: true }, createdAt: NOW } });
```

The type name `TONNAGE_REVIEW` is the internal name and stays (Req 10.5). The row shows `HAUL REVIEW`. Source: `AlertRow.tsx`, `AlertArea.tsx`, `src/ui/alerts/severity.ts` (`ALERT_TYPE_LABEL_OVERRIDES`), `alert-text.ts` (`haulReviewDetail`, `dumpUnroutedDetail`), `terms.ts` (`alertRowLabels`).

| # | Step | Expected announcement | Result |
|---|---|---|---|
| HR-1 | Move to the `UNROUTED DUMP DUMP-01` row (focus mode). | Name `"Warning alert, <n> min. UNROUTED DUMP DUMP-01. Dump from DUMP-01 at <time> has no destination plant. Call the driver and book the load by hand."`, list item. The severity word is spoken, so the warning is not shown by colour alone. | `[ ]` |
| HR-2 | `Tab` inside that row. | One button, `"Acknowledge: Unrouted dump DUMP-01"`. There is no `OPEN` button: the alert has no correction to open. The visible text is `ACK` and the name contains it. | `[ ]` |
| HR-3 | Pass-through `A` on the row. | The alert is acknowledged. The row leaves the list, the `ACKNOWLEDGED` summary counts it, and focus moves to the next active row. | `[ ]` |
| HR-4 | Move to the pre-cutover `HAUL REVIEW DUMP-02` row. | Name `"Warning alert, <n> min. HAUL REVIEW DUMP-02. Frame 4 from DUMP-02 was sent before the haul volume cutover and adds nothing to any stockpile. Book the load by hand if it was delivered."` Then buttons `"Open: Haul review DUMP-02"` and `"Acknowledge: Haul review DUMP-02"`. The row never says "tonnage". | `[ ]` |
| HR-5 | Activate `"OPEN"` on the pre-cutover row. | No dialog opens when the entry has no haul entry. A live message is read: `"DUMP-02 has no haul entry yet. The entry is created when the truck reports Dumped at Hopper. Acknowledge the alert or open it again after that."` Focus stays on `"OPEN"`. | `[ ]` |
| HR-6 | Send the first new alert while a row has focus. | The new alert is announced once, politely, as `"Warning: UNROUTED DUMP DUMP-01. Dump from DUMP-01 at <time> has no destination plant. Call the driver and book the load by hand."`, with no focus change. | `[ ]` |

### 3.6 ShortcutHelp

Open: pass-through `?`, or activate `"Keyboard shortcuts"` in the header. Source: `ui/alerts/ShortcutHelp.tsx`, `ui/alerts/shortcuts.ts`, `console/shortcuts.ts`.

| # | Step | Expected announcement | Result |
|---|---|---|---|
| SH-1 | Activate `"Keyboard shortcuts"`. | Dialog `"KEYBOARD SHORTCUTS"` with the description `"Single keys are ignored while a field or dialog has focus."` Focus lands on `"Close"`, button. | `[x] NVDA 2026.3 automated`. The dialog is read twice on opening, as in TF-1. |
| SH-1a | Tab once from `"Close"`. | `"Single-key shortcuts ON"`, toggle button, pressed. (WCAG 2.1.4: the switch turns the single-character shortcuts off.) | `[x] NVDA 2026.3 automated`. Heard `"Single-key shortcuts ON, toggle button, pressed"`. |
| SH-2 | Read the dialog in browse mode. | A table with 13 rows (header plus 12, the last new one is `,` for Settings) and 2 columns, with column headers `"KEY"` and `"ACTION"`. The markup says `Key` and `Action`, and CSS draws them in capitals, which Chrome passes on. | `[x] NVDA 2026.3 automated`. Doc corrected from `"Key"` / `"Action"`: NVDA read `"table, with 12 rows and 2 columns, row 1, column 1, KEY"`, `"column 2, ACTION"` before the `,` row for Settings was added. The table now has 13 rows, so NVDA reads `"with 13 rows"`; that count follows from the markup and the NVDA run was not repeated. |
| SH-3 | Read the rows. | `"1"` `"Focus the Alert Area"`; `"2"` `"Focus the fleet table"`; `"3"` `"Focus the ticket list"`; `"4"` `"Focus the map (then arrow keys pan, + and - zoom)"`; `"N"` `"New ticket"`; `"A"` `"Acknowledge the selected alert"`; `"D"` `"Toggle dark and light theme"`; `"/"` `"Focus the fleet filter"`; `"?"` `"Open the shortcut help overlay"`; `"Esc"` `"Close the dialog or overlay"`; `"Arrows, Enter, Home, End"` `"Move through and open rows in the focused grid"`. | `[x] NVDA 2026.3 automated`. At symbol level "some", `/` is read as `"slash"`, the `?` cell is silent (`"row 10, KEY, column 1, "`), `+` is read as `"plus"`, and `-` is not spoken. At "most" (section 1.2) all three are spoken. |
| SH-4 | With the dialog open, pass-through `D`. | Nothing happens: the theme does not change, because single keys are ignored while a dialog is open. | `[x] NVDA 2026.3 automated` (focus mode, so `D` reaches the page). The theme is unchanged. |
| SH-5 | `Esc`. | Dialog closes. Focus returns to the element that had focus when the help opened: `"Keyboard shortcuts"`, button, when you used the button, or the grid row, row or control you pressed `?` on (`Console.tsx` passes it as `returnFocusTo`). Record where focus is. | `[x] NVDA 2026.3 automated`, both ways. From the button: `"... banner landmark. Keyboard shortcuts, button"`. From `?` on the fleet row: `"... Fleet, table. DUMP-05 NO CONTACT 14:09:00 23 min, row, not selected"`. |
| SH-6 | Read the paragraph under the table. | `"Screen reader users: NVDA keeps these keys for its own navigation in browse mode. Press NVDA+Space to switch to focus mode, or move with Tab and the arrow keys inside the alert, fleet and ticket grids. Every shortcut also has a button or field on the page."` (the full text is `shortcutHelpLabels.screenReaderNote`). Then check it: in browse mode on the page, `2` jumps to a heading (NVDA quick key) and the fleet table does not take focus. After `NVDA+Space` (focus mode), `2` focuses the fleet table. | `[x] NVDA 2026.3 automated`. The note is read as written, with `+` spoken as `"plus"`. In browse mode `2` gives `"... ALERTS, heading, level 2"` and the fleet table keeps no focus. In focus mode `2` gives `"FLEET, region. Fleet, table. DUMP-05 NO CONTACT ..., row"`. |
| SH-7 | On `"Single-key shortcuts ON"` press `Space`. | `"Single-key shortcuts OFF"`, toggle button, not pressed. The table gains a caption, read before the headers: `"Single-key shortcuts are off. The keys 1, 2, 3, 4, N, A, D, / and ? do nothing. Turn the switch on to use them. Esc and the grid keys still work."` (`shortcutHelpLabels.offNotice`). | `[x] NVDA 2026.3 automated`. On `Space` NVDA speaks only the changed state, `"not pressed"`. `NVDA+Tab` then gives `"Single-key shortcuts OFF, toggle button, focused, not pressed"`. The caption is read before the table, with `?` silent at symbol level "some" (`"... N, A, D, slash and do nothing. ..."`). |
| SH-8 | Press `Esc`, then in focus mode press `N`, `1`, `D` and `?`. Then Tab to a grid row and press `ArrowDown`. | The dialog closes. The character keys do nothing: no ticket form, no focus move, no theme change, no help. The grid keys still move between rows. | `[x] NVDA 2026.3 automated`. NVDA was silent for `N`, `1`, `D` and `?`, and the DOM shows no dialog, no theme change and no focus move. `ArrowDown` on the fleet row gives `"MIX-01 ARRIVED ON SITE ..., row, not selected"`. |
| SH-9 | Reload the page, activate `"Keyboard shortcuts"` in the header. | The switch is still `"Single-key shortcuts OFF"` (saved per browser). Press `Space` to turn it on, `Esc`, then `N` opens `"NEW TICKET"`. | `[x] NVDA 2026.3 automated`. After the reload, heard `"Single-key shortcuts OFF, toggle button, not pressed"`. `Space` gives `"pressed"`, `NVDA+Tab` gives `"Single-key shortcuts ON, toggle button, focused, pressed"`, and `N` gives `"NEW TICKET, dialog, ..."`. |

---

## 4. How to report

For each `[!]` or `[-]`, note the step ID and what was announced instead (or `nothing`). Copy the exact text from NVDA's Speech Viewer, VoiceOver's Caption Panel or TalkBack's speech output when you can. Mention the reader, browser or device, and the profile (`dash-dark-compact`, portrait or landscape).

Paste back into the chat one line per finding, in this format:

```
SR | <screen id> | <step id> | <reader + browser/device> | heard: "<what was announced, or nothing>" | expected: "<expected text from the table>" | note: <optional>
```

Example:

```
SR | PourEntry | PE-3 | VoiceOver iOS 18 Safari | heard: "VOLUME POURED, VOLUME POURED, editing, toggle button, selected" | expected: "VOLUME POURED 6.0 m³ EDITING" | note: value is missing
```

If every step in a screen matched, one line is enough: `SR | <screen id> | all | <reader + device> | OK`. Do not tick `UI-49.1` or any other checklist item for this pass until you have decided on the results.
