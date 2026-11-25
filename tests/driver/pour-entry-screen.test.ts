import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { formatQuantity } from "../../src/copy/format";
import { pourLabels, pourMessages, pourVolumeName } from "../../src/copy/terms";
import { MAX_SIGNEE_LEN } from "../../src/protocol/constants";
import { SCREENS } from "../../src/design/screens";
import {
  defaultReturned,
  shownReturned,
  validatePourEntry,
  type PourEntryError,
  type PourEntryInput,
} from "../../src/driver/pour-validation";
import type { DriverController, DriverViewModel, PourEntryDefaults } from "../../src/driver/ui/driver-controller";
import { NoTicketNotice } from "../../src/driver/ui/NoTicketNotice";
import { PourEntry } from "../../src/driver/ui/PourEntry";
import { SCREEN_RENDERERS, type DriverScreenProps } from "../../src/driver/ui/screen-router";
import { ToggleGroup } from "../../src/ui/primitives/ToggleGroup";

const nb = (s: string) => s.replace(/\u00A0/g, " ");

// --- Messages: one per error code, naming only the rule that failed (Req 35.10) ----------------------------------------

const base: PourEntryInput = {
  ticketTenths: 60,
  pouredTenths: 60,
  returnedTenths: 0,
  reasonCode: 0,
  signee: "",
  toleranceTenths: 5,
  reasonCodes: new Set([1, 2, 3, 4, 5, 6]),
};

const failing: Record<PourEntryError, Partial<PourEntryInput>> = {
  VOLUME: { pouredTenths: -1 },
  TOTAL: { pouredTenths: 66 },
  REASON: { pouredTenths: 40, returnedTenths: 20 },
  SIGNEE: { signee: "x".repeat(MAX_SIGNEE_LEN + 1) },
};

// Words that identify another rule: the 0.1 step rule, the maximum total, the return reason, the signee.
const RULE_WORDS: Record<PourEntryError, RegExp> = {
  VOLUME: /steps of 0\.1/,
  TOTAL: /permitted maximum total/,
  REASON: /return reason/,
  SIGNEE: /Signee/,
};

describe("pour entry messages, one per error code (Req 35.10, task 18.5)", () => {
  for (const code of Object.keys(failing) as PourEntryError[]) {
    it(`${code}: the message follows from its own code and names no rule that did not fail`, () => {
      const r = validatePourEntry({ ...base, ...failing[code] });
      expect(r).toMatchObject({ ok: false, error: code });
      if (r.ok) return;
      const m = nb(r.message);
      expect(m).toMatch(RULE_WORDS[code]);
      for (const other of Object.keys(RULE_WORDS) as PourEntryError[]) {
        if (other !== code) expect(m, `${code} message must not mention the ${other} rule`).not.toMatch(RULE_WORDS[other]);
      }
    });
  }

  it("TOTAL names the maximum total rule and repeats no values, which the values line carries", () => {
    const r = validatePourEntry({ ...base, pouredTenths: 66 });
    expect(r.ok === false && nb(r.message)).toBe(
      "Volume Poured plus Volume Returned is above the permitted maximum total. Lower a volume.",
    );
    expect(r.ok === false && r.message).not.toMatch(/\d/);
    expect(r.ok === false && nb(r.valuesLine)).toBe("Poured 6.6 m³ · Returned 0.0 m³ · Ticket 6.0 m³ · Max total 6.5 m³");
  });

  for (const code of Object.keys(failing) as PourEntryError[]) {
    it(`${code}: the values line holds the entered volumes, the ticket volume and the maximum total (Req 35.10)`, () => {
      const input = { ...base, ...failing[code] };
      const r = validatePourEntry(input);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      const line = nb(r.valuesLine);
      expect(line).toMatch(/^Poured .+ m³ · Returned .+ m³ · Ticket 6\.0 m³ · Max total 6\.5 m³$/);
      expect(line).toContain(`Poured ${nb(formatQuantity(input.pouredTenths, "m³"))}`);
      expect(line).toContain(`Returned ${nb(formatQuantity(input.returnedTenths, "m³"))}`);
      // The values line is not part of the message line, which names only its own rule.
      expect(r.message).not.toBe(r.valuesLine);
      expect(r.message).not.toContain("Max total");
    });
  }

  it("the values line is always in the same role=alert region as the message line", () => {
    const src = readFileSync("src/driver/ui/PourEntry.tsx", "utf8");
    expect(src).toMatch(/role="alert"[\s\S]*data-part="error-message"[\s\S]*data-part="error-values"/);
  });

  it("REASON and SIGNEE state only the entered value that failed", () => {
    const reason = validatePourEntry({ ...base, ...failing.REASON });
    expect(reason.ok === false && nb(reason.message)).toBe(
      "Volume Returned 2.0 m³ needs a return reason. Select a reason.",
    );
    const signee = validatePourEntry({ ...base, ...failing.SIGNEE });
    expect(signee.ok === false && signee.message).toBe(pourMessages.SIGNEE(33, 32));
    expect(signee.ok === false && signee.message).not.toMatch(/m³/);
  });
});

// --- Recompute and override (Req 35.3, 35.5, 35.6) ----------------------------------------------------------------------

describe("Volume Returned follows the Volume Poured until overridden (Req 35.3, 35.5, 35.6)", () => {
  const follow = { active: false, tenths: null };
  it("is ticket minus poured, and 0.0 for the prefill", () => {
    expect(shownReturned(60, 60, follow)).toBe(0);
    expect(shownReturned(60, 45, follow)).toBe(15);
    expect(shownReturned(60, 45, follow)).toBe(defaultReturned(60, 45));
    expect(shownReturned(60, 70, follow)).toBe(0);
  });
  it("keeps the overridden value whatever the Volume Poured becomes", () => {
    const o = { active: true, tenths: 10 };
    for (const poured of [0, 20, 45, 60, 65]) expect(shownReturned(60, poured, o)).toBe(10);
    expect(shownReturned(60, 45, { active: true, tenths: null })).toBe(0);
  });
});

// --- Render to markup -----------------------------------------------------------------------------------------------

const reasons = [
  { code: 1, label: "Customer refused" },
  { code: 2, label: "Site not ready" },
  { code: 3, label: "Excess order" },
  { code: 4, label: "Rejected, quality" },
  { code: 5, label: "Hydration expired" },
  { code: 6, label: "Other" },
];

function defaults(over: Partial<PourEntryDefaults["prefill"]> = {}): PourEntryDefaults {
  return {
    callSign: "MIX-01",
    ticketId: 10482,
    revision: 1,
    ticketTenths: 60,
    prefill: { pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "", persisted: false, ...over },
    reasons,
    toleranceTenths: 5,
  };
}

function render(component: typeof PourEntry | typeof NoTicketNotice, d: PourEntryDefaults | null): string {
  const controller = { pourEntryDefaults: () => d } as unknown as DriverController;
  const props: DriverScreenProps = { controller, view: {} as DriverViewModel, onClose: () => undefined };
  return renderToStaticMarkup(createElement(component, props));
}

describe("PourEntry markup (Req 35.2, 35.3, 35.7, 35.8, 43.4, 48.4)", () => {
  it("shows the ticket volume, both volumes with m³, the keypad, the signee name, confirm and cancel", () => {
    const html = nb(render(PourEntry, defaults()));
    expect(html).toContain('data-screen="PourEntry"');
    expect(html).toContain("POUR COMPLETE");
    expect(html).toContain("TICKET VOLUME");
    // Ticket volume, Volume Poured prefill and Volume Returned 0.0.
    expect(html.match(/>6\.0<span[^>]*> m³/g)).toHaveLength(2);
    expect(html.match(/>0\.0<span[^>]*> m³/g)).toHaveLength(1);
    for (const k of ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "backspace"]) expect(html).toContain(`data-key="${k}"`);
    expect(html).toContain("Signee name");
    expect(html).toContain("OVERRIDE");
    expect(html).toContain(">CONFIRM<");
    expect(html).toContain(">CANCEL<");
  });

  it("shows no reason buttons while the Volume Returned is 0.0 (Req 35.8)", () => {
    const html = render(PourEntry, defaults());
    expect(html).not.toContain("Customer refused");
    expect(html).not.toContain('role="radio"');
  });

  it("shows every configured reason, none selected, while the Volume Returned is above zero (Req 35.7)", () => {
    // Persisted poured 4.5 with the default returned of 1.5, and no reason yet.
    const html = render(PourEntry, defaults({ pouredTenths: 45, returnedTenths: 15, persisted: true }));
    for (const r of reasons) expect(html).toContain(r.label);
    expect(html.match(/role="radio"/g)).toHaveLength(6);
    expect(html.match(/aria-checked="true"/g)).toBeNull();
    expect(nb(html)).toContain(">1.5<");
  });

  it("prefills a persisted entry with its reason checked, signee and an overridden Volume Returned (Req 35.14)", () => {
    const html = nb(render(PourEntry, defaults({ pouredTenths: 45, returnedTenths: 10, reasonCode: 3, signee: "A. Ali", persisted: true })));
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-checked="true"[^>]*>(?:(?!<\/button>).)*Excess order/s);
    expect(html).toContain('value="A. Ali"');
    expect(html).toContain('data-overridden="true"');
    expect(html).toContain(">1.0<");
    expect(html).not.toContain(">OVERRIDE<");
  });

  it("opens nothing without defaults", () => {
    expect(render(PourEntry, null)).toBe("");
  });

  it("names each volume toggle with its quantity, exposes the pressed state and keeps EDITING out of the name (Req 49.1)", () => {
    const html = nb(render(PourEntry, defaults({ pouredTenths: 45, returnedTenths: 15, persisted: true })));
    const buttons = html.match(/<button[^>]*aria-pressed[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain('aria-label="Volume poured, 4.5 m³"');
    expect(buttons[0]).toContain('aria-pressed="true"');
    expect(buttons[1]).toContain('aria-label="Volume returned, 1.5 m³"');
    expect(buttons[1]).toContain('aria-pressed="false"');
    for (const b of buttons) expect(b).not.toContain("EDITING");
    // No output refers to the button label any more: that reference made the name "VOLUME POURED VOLUME POURED EDITING".
    expect(html).not.toContain("aria-labelledby");
    // EDITING and OVERRIDE are state, described by the button.
    const describedBy = (/aria-describedby="([^"]+)"/.exec(buttons[0]!)?.[1] ?? "").split(" ");
    for (const id of describedBy) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/id="[^"]+" class="[^"]*row-state[^"]*">(?:<svg.*?<\/svg>)?EDITING</);
  });

  it("builds the toggle name from copy and format: `Volume poured, 6.0 m³`", () => {
    expect(nb(pourVolumeName(pourLabels.volumePouredName, formatQuantity(60, "m³")))).toBe("Volume poured, 6.0 m³");
  });
});

describe("NoTicketNotice markup (Req 35.15)", () => {
  it("states that no ticket is active and dispatch will enter the volumes, with confirm and cancel", () => {
    const html = render(NoTicketNotice, null);
    expect(html).toContain('data-screen="NoTicketNotice"');
    expect(html).toContain("No ticket is active, so dispatch will enter the volumes.");
    expect(html).toContain(">CONFIRM<");
    expect(html).toContain(">CANCEL<");
  });
});

describe("ToggleGroup checked state (Req 49.3)", () => {
  const options = [
    { value: "1", label: "One" },
    { value: "2", label: "Two" },
  ];
  it("marks the checked option by aria-checked, data-state and a check icon, not by colour alone", () => {
    const html = renderToStaticMarkup(createElement(ToggleGroup, { options, value: "2", onValueChange: () => undefined, label: "Pick" }));
    expect(html).toContain('role="radiogroup"');
    expect(html.match(/data-state="on"/g)).toHaveLength(1);
    expect(html.match(/<svg/g)).toHaveLength(2); // one check icon per option, shown by CSS only in the checked one
    const css = readFileSync("src/ui/primitives/Toggle.module.css", "utf8");
    expect(css).toMatch(/\.choice\[data-state="on"\]\s*{[^}]*background: var\(--color-accent\)/);
    expect(css).toMatch(/\.choice\[data-state="on"\] \.mark\s*{[^}]*display: inline-flex/);
  });
});

// --- Registration and entry points ----------------------------------------------------------------------------------

describe("registration and entry points (Req 5.13, 35.1, 50.2)", () => {
  it("registers PourEntry and NoTicketNotice in the screen router and the screen registry", () => {
    expect(SCREEN_RENDERERS.pourEntry).toBeTypeOf("function");
    expect(SCREEN_RENDERERS.noTicketNotice).toBeTypeOf("function");
    for (const id of ["PourEntry", "NoTicketNotice"]) {
      const entry = SCREENS.find((s) => s.id === id);
      expect(entry?.app).toBe("driver");
      expect(() => readFileSync(entry!.module, "utf8")).not.toThrow();
    }
  });

  it("Main, the status dock and the ALL STATUSES sheet only forward a status tap to onTapStatus, which opens the screen", () => {
    // All three call `onTapStatus(code)`, and DriverApp passes it to `controller.tapStatus`, which returns an open intent
    // for POUR_COMPLETE and sends nothing. None of them can send a pour frame by itself.
    for (const f of ["Main", "StatusDock", "AllStatusesSheet"]) {
      const src = readFileSync(`src/driver/ui/${f}.tsx`, "utf8");
      expect(src, f).toMatch(/onTapStatus/);
      expect(src, f).not.toMatch(/sendPourComplete|confirmPourEntry|confirmNoTicketPour|buildPourComplete/);
    }
    const app = readFileSync("src/driver/ui/DriverApp.tsx", "utf8");
    expect(app).toMatch(/controller\.tapStatus\(code\)/);
    expect(app).toMatch(/router\.open\(result\.screen\)/);
  });
});
