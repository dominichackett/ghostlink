import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { nvdaTest, type NVDAPlaywright } from "@guidepup/playwright";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { openConsole, TICKET_FIXTURE, type ConsoleHandle } from "../e2e/helpers/dashboard";

// Shared pieces of the automated NVDA pass of the Dashboard (task 21; UI-49.1, Req 49.1). Every assertion reads the phrase
// log that NVDA produced (`nvda.spokenPhraseLog()`), cleared before each step. Nothing is asserted about speech that the
// log did not contain. The matchers use contains and regex so NVDA's fixed wording (landmark, "heading level 2", ...) does
// not make a test brittle, but the name and the state always come from our code.

/** NVDA with the full phrase log, and the full log of the test printed when the test fails. */
export const test = nvdaTest.extend<{ dumpLogOnFailure: void }>({
  dumpLogOnFailure: [
    async ({ nvda }, use, testInfo) => {
      stepLogs.length = 0;
      await use();
      if (testInfo.status !== testInfo.expectedStatus) {
        // Every step clears NVDA's log, so the full log of the test is the list of step logs kept by `record`.
        const last = await nvda.spokenPhraseLog().catch(() => [] as string[]);
        const full = [...stepLogs, { id: "(after the last step)", phrases: last }];
        console.log(`\n===== NVDA phrase log of "${testInfo.title}" (failure, ${full.length} steps) =====\n${JSON.stringify(full, null, 2)}`);
        await testInfo.attach("nvda-phrase-log.json", { body: JSON.stringify(full, null, 2), contentType: "application/json" });
      }
    },
    { auto: true },
  ],
});
export { expect };

export type Nvda = NVDAPlaywright;

interface StepLog { id: string; phrases: string[] }
const stepLogs: StepLog[] = [];

export const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Clears the phrase log, runs the action, waits for speech to settle and returns the phrases spoken meanwhile. */
export async function heard(nvda: Nvda, id: string, action: () => Promise<unknown>, settleMs = 500): Promise<string[]> {
  await nvda.clearSpokenPhraseLog();
  await action();
  await delay(settleMs);
  const phrases = [...(await nvda.spokenPhraseLog())];
  record(id, phrases);
  return phrases;
}

/**
 * Same as `heard`, for an action that Playwright performs (a page-driven focus change, a message on the stubbed `/ws`).
 * NVDA only logs speech for those inside `nvda.capture`, which also waits for the speech to settle (up to `timeoutMs`).
 * A step with no speech at all ends with an empty list, which is what some steps assert.
 */
export async function heardPage(nvda: Nvda, id: string, action: () => Promise<unknown>, timeoutMs = 4000): Promise<string[]> {
  await nvda.clearSpokenPhraseLog();
  try {
    await nvda.capture(action, { timeout: timeoutMs });
  } catch (e) {
    // `capture` rejects when nothing is spoken before the timeout. The action itself has already run.
    console.log(`[NVDA ${id}] capture ended without speech: ${(e as Error).message.split("\n")[0]}`);
  }
  await delay(300);
  const phrases = [...(await nvda.spokenPhraseLog())];
  record(id, phrases);
  return phrases;
}

/**
 * Presses a key through NVDA and captures everything spoken until speech settles, including speech that follows a focus
 * move the page makes in its key handler (a dialog opening, focus to the first invalid field).
 */
export async function key(nvda: Nvda, id: string, k: string, settleMs = 500): Promise<string[]> {
  await nvda.clearSpokenPhraseLog();
  // `capture: true` waits for the whole utterance, not only its first part. Do not nest a Guidepup command inside
  // `nvda.capture`: that deadlocks.
  await nvda.press(k, { capture: true });
  // Speech that starts after the key's own utterance (the page moved focus in its handler) is only logged inside a capture.
  try {
    await nvda.capture(() => delay(Math.min(settleMs, 2000) + 300), { timeout: Math.min(settleMs, 2000) + 900 });
  } catch {
    /* nothing more was spoken */
  }
  const phrases = [...(await nvda.spokenPhraseLog())];
  record(id, phrases);
  return phrases;
}

/** Keeps the phrases of a step in memory and in `test-results-sr/phrases.jsonl`, so a failing run can be read in full. */
function record(id: string, phrases: string[], note = ""): void {
  stepLogs.push({ id, phrases });
  console.log(`[NVDA ${id}]${note} ${JSON.stringify(phrases)}`);
  try {
    mkdirSync("test-results-sr", { recursive: true });
    appendFileSync("test-results-sr/phrases.jsonl", `${JSON.stringify({ id, note, phrases })}\n`);
  } catch {
    /* the artifact is only a convenience */
  }
}

/** Puts Chromium's sequential focus starting point at the top of the page, so the next Tab reaches the first control. */
export async function resetTabStart(page: Page): Promise<void> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.getSelection()?.removeAllRanges();
    // Focusing the body itself moves the starting point to the top: the next Tab reaches the first control.
    document.body.setAttribute("tabindex", "-1");
    document.body.focus();
    document.body.removeAttribute("tabindex");
    window.scrollTo(0, 0);
  });
}

/** Joined text of a phrase list, for contains and regex matching. */
export const said = (phrases: string[]): string => phrases.join(" ").replace(/\s+/g, " ");

/** First phrase that matches, or undefined. */
export const phraseWith = (phrases: string[], re: RegExp): string | undefined => phrases.find((p) => re.test(p));

/** Soft assertion that `re` occurs in the phrases of step `id`. */
export function expectSaid(id: string, phrases: string[], re: RegExp): void {
  expect.soft(said(phrases), `${id}: expected NVDA to say ${re}`).toMatch(re);
}

/** Soft assertion that every regex occurs in the same phrase (name, role and state of one item). */
export function expectItem(id: string, phrases: string[], ...res: RegExp[]): void {
  const hit = phrases.find((p) => res.every((re) => re.test(p)));
  expect.soft(hit, `${id}: expected one phrase to match all of ${res.join(" and ")}; heard ${JSON.stringify(phrases)}`).toBeDefined();
}

/** Soft assertion that the regexes occur in this order across the phrases. */
export function expectInOrder(id: string, phrases: string[], res: RegExp[]): void {
  let from = 0;
  const text = said(phrases);
  for (const re of res) {
    const m = re.exec(text.slice(from));
    expect.soft(m, `${id}: expected ${re} after position ${from} in ${text}`).not.toBeNull();
    if (!m) return;
    from += m.index + m[0].length;
  }
}

/** Presses Tab until the phrase just spoken matches `re` (or `max` presses). Returns every phrase spoken on the way. */
export async function tabUntil(nvda: Nvda, id: string, re: RegExp, max = 40, key = "Tab"): Promise<string[]> {
  await nvda.clearSpokenPhraseLog();
  let n = 0;
  for (; n < max; n += 1) {
    await nvda.press(key);
    const log = await nvda.spokenPhraseLog();
    if (log.length && re.test(log[log.length - 1]!)) break;
  }
  await delay(300);
  const phrases = [...(await nvda.spokenPhraseLog())];
  record(id, phrases, ` after ${n + 1} ${key}`);
  return phrases;
}

/** Last phrase of a list, or "". */
export const lastOf = (phrases: string[]): string => phrases[phrases.length - 1] ?? "";

// ---------------------------------------------------------------------------------------------------------------
// Stubbed Dashboard, as the scratch spec of docs/screen-reader-pass.md section 1.3 builds it.

const json = (status: number, body: unknown) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
export const NOW = "2025-03-12T18:32:00.000Z";

export interface Dash {
  handle: ConsoleHandle;
  /** Number of POSTs the stubbed correction routes received. */
  posts: { volume: number; tonnage: number };
}

/** Opens the Dashboard in the compact profile (1366 x 768, INVENTORY and VOLUMES are tabs) with the operations and ticket data. */
export async function openDash(page: Page, testInfo: TestInfo, nvda: Nvda): Promise<Dash> {
  const posts = { volume: 0, tonnage: 0 };
  const handle = await openConsole(page, testInfo, {
    state: "ready",
    ops: true,
    viewport: { width: 1366, height: 768 },
    ticketData: { tickets: TICKET_FIXTURE.tickets, pours: TICKET_FIXTURE.pours, demurrage: TICKET_FIXTURE.demurrage },
    before: async (p) => {
      await p.route(/\/api\/tickets\/\d+$/, (r) => {
        const id = Number(/tickets\/(\d+)/.exec(r.request().url())![1]);
        type Row = { ticketId: number; revision: number; ticketStatus: string; deliveryState: string; customer: string; jobSite: string; mixDesign: string; volumeTenths: number; batchTime: string };
        const rows = TICKET_FIXTURE.tickets as unknown as readonly Row[];
        const t = rows.find((x) => x.ticketId === id) ?? rows[0]!;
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
        posts.volume += 1;
        if (posts.volume === 1) return r.fulfill(json(503, { error: "The database is unavailable." }));
        return r.fulfill(json(200, { ...TICKET_FIXTURE.pours[0], corrected: true }));
      });
      await p.route(/\/api\/tonnage\/2\/corrections$/, (r) => {
        posts.tonnage += 1;
        if (posts.tonnage === 1) return r.fulfill(json(503, { error: "The database is unavailable." }));
        return r.fulfill(json(200, { id: 2, callSign: "DUMP-01", tonnageTenths: 185, tonnageSource: "ENTERED", corrected: true }));
      });
    },
  });
  await expect(page.locator('[data-panel="alerts"] ul[aria-label="Active alerts"] > li')).toHaveCount(7, { timeout: 30_000 });
  await focusBrowser(page, nvda);
  return { handle, posts };
}

/**
 * Moves NVDA to the top of the page. Guidepup's `navigateToWebContent` sometimes cannot find the browser window right after NVDA
 * started (the window is behind another one), so bring the page to the front and retry a few times.
 */
export async function focusBrowser(page: Page, nvda: Nvda): Promise<void> {
  let last: unknown;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await page.bringToFront();
      // Windows often keeps the foreground on another window (NVDA then reports "Desktop"), and Guidepup's Alt+Esc
      // cycling gives up after 10 tries. Ask Windows to activate the test browser by its title first. The Alt key press
      // lets a background process take the foreground.
      activateBrowserWindow((await page.title()) || "GhostLink", attempt > 1);
      await nvda.navigateToWebContent();
      return;
    } catch (e) {
      last = e;
      console.log(`[NVDA] navigateToWebContent attempt ${attempt} failed: ${(e as Error).message.split("\n")[0]}`);
      await delay(1500);
    }
  }
  throw last;
}

/** `withAlt`: send an Alt key press first, which lets a background process take the foreground on a retry. */
function activateBrowserWindow(title: string, withAlt: boolean): void {
  try {
    execFileSync("powershell.exe", [
      "-NoProfile", "-Command",
      `$s = New-Object -ComObject WScript.Shell; ${withAlt ? "$s.SendKeys('%'); " : ""}[void]$s.AppActivate('${title.replace(/'/g, "''")} - Google Chrome for Testing')`,
    ], { timeout: 10_000 });
  } catch {
    /* Guidepup tries on its own */
  }
}

/**
 * Which NVDA mode is active. NVDA does not speak the mode change (it beeps), and it switches by itself when focus lands on a
 * grid row or an edit field, so the mode is probed: in browse mode NVDA swallows the unassigned letter "j", in focus mode the
 * page receives it. "j" is not a Dashboard shortcut. Not used while an edit field has focus, where "j" would be typed.
 */
export async function nvdaMode(page: Page, nvda: Nvda): Promise<"browse" | "focus"> {
  const editing = await page.evaluate(() => {
    const a = document.activeElement;
    return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || (a as HTMLElement).isContentEditable);
  });
  if (editing) return "focus";
  await page.evaluate(() => {
    const w = window as unknown as { __srProbe?: number; __srProbeOn?: boolean };
    w.__srProbe = 0;
    if (!w.__srProbeOn) {
      w.__srProbeOn = true;
      window.addEventListener("keydown", (e) => { if (e.key === "j") w.__srProbe = (w.__srProbe ?? 0) + 1; }, true);
    }
  });
  await nvda.press("j");
  await delay(200);
  const got = await page.evaluate(() => (window as unknown as { __srProbe?: number }).__srProbe ?? 0);
  return got > 0 ? "focus" : "browse";
}

/** Puts NVDA in focus mode (NVDA+Space if needed), so single keys and arrows reach the page ("pass-through"). */
export async function focusMode(page: Page, nvda: Nvda): Promise<void> {
  if ((await nvdaMode(page, nvda)) === "browse") await nvda.perform(nvda.keyboardCommands.toggleBetweenBrowseAndFocusMode);
  await delay(200);
}

/** Puts NVDA in browse mode (NVDA+Space if needed): landmarks, headings and line reading only work there. */
export async function browseMode(page: Page, nvda: Nvda): Promise<void> {
  if ((await nvdaMode(page, nvda)) === "focus") await nvda.perform(nvda.keyboardCommands.toggleBetweenBrowseAndFocusMode);
  await delay(200);
}

export const alertsPanel = (page: Page): Locator => page.locator('[data-panel="alerts"]');
export const dialogOf = (page: Page): Locator => page.getByRole("dialog");
