// Volume correction dialog (task 20.7; Req 36.7, 38.1, 38.4, 38.6, 48.4, 49.3). The session, the shared rules, the api
// and the form markup, driven in Node.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { newCorrectionId, UUID_V4 } from "../../src/dashboard/correction-id";
import { createVolumeApi, type ApiResult, type VolumeApi, type VolumeCorrectionRequest } from "../../src/dashboard/panels/api";
import {
  currentVolumeCorrectionOpener, registerVolumeCorrectionOpener, resolveOpen,
} from "../../src/dashboard/panels/open-actions";
import { parseTicketConfig } from "../../src/dashboard/panels/ticket-config";
import { rulesFrom, VolumeCorrectionForm } from "../../src/dashboard/panels/VolumeCorrectionDialog";
import {
  initialVolumeValues, resolveVolumeSubject, validateVolumeForm, VolumeCorrectionSession,
  type VolumeFormValues, type VolumeRules, type VolumeSubject,
} from "../../src/dashboard/panels/volume-correction";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { MAX_DISPATCHER_LENGTH as FROM_CORRECTIONS } from "../../src/server/agent/corrections";
import {
  MAX_DISPATCHER_LENGTH, validateVolumeCorrectionInput, validateVolumeCorrectionValues,
} from "../../src/server/agent/volume-correction-rules";
import * as server from "../../src/server/agent/volume-corrections";
import type { Wire } from "../../src/server/sync/messages";
import { SCREENS } from "../../src/design/screens";
import { existsSync } from "node:fs";

const NB = "\u00A0";
const REASONS = systemConfig.pour.returnReasons.map((r) => ({ code: r.code, name: r.name, label: r.label }));
const RULES: VolumeRules = { toleranceTenths: Math.round(systemConfig.pour.volumeToleranceM3 * 10), reasons: REASONS };
const SUBJECT: VolumeSubject = {
  ticketId: 10482, callSign: "MIX-01", ticketVolumeTenths: 60, pouredTenths: 50, returnedTenths: 20, reasonCode: REASONS[0]!.code,
};
const OK: VolumeFormValues = { poured: "4.0", returned: "2.0", reason: String(REASONS[0]!.code), dispatcher: "Dee" };
const POUR: Wire = { ticketId: 10482, pouredTenths: 40, returnedTenths: 20, reasonCode: 1, corrected: true };

const fail = (status: number, message: string, field?: string): ApiResult<Wire> => ({ ok: false, status, message, ...(field ? { field } : {}) });

function scriptedApi(...results: ApiResult<Wire>[]): VolumeApi & { requests: VolumeCorrectionRequest[] } {
  const requests: VolumeCorrectionRequest[] = [];
  return {
    requests,
    correctVolume: async (r) => {
      requests.push(r);
      return results.shift() ?? { ok: true, status: 200, body: POUR };
    },
  };
}

function counterIds(): () => string {
  let n = 0;
  return () => `id-${++n}`;
}

describe("shared rules (Req 38.6)", () => {
  it("are one implementation: the server module re-exports the functions the dialog imports", () => {
    expect(server.validateVolumeCorrectionInput).toBe(validateVolumeCorrectionInput);
    expect(server.validateVolumeCorrectionValues).toBe(validateVolumeCorrectionValues);
    expect(FROM_CORRECTIONS).toBe(MAX_DISPATCHER_LENGTH);
    expect(MAX_DISPATCHER_LENGTH).toBe(64);
  });
});

describe("validateVolumeForm mirrors Requirement 38 criterion 6", () => {
  const check = (over: Partial<VolumeFormValues>, subject = SUBJECT) => validateVolumeForm({ ...OK, ...over }, subject, RULES);

  it("accepts values inside the limit and converts them to tenths", () => {
    expect(check({})).toEqual({ ok: true, value: { newPouredTenths: 40, newReturnedTenths: 20, reasonCode: 1, dispatcher: "Dee" } });
  });

  it("accepts a sum equal to the ticket volume plus the Volume Tolerance and refuses one tenth more", () => {
    const limit = SUBJECT.ticketVolumeTenths + RULES.toleranceTenths;
    expect(check({ poured: (limit / 10).toFixed(1), returned: "0.0", reason: "0" }).ok).toBe(true);
    const over = check({ poured: ((limit + 1) / 10).toFixed(1), returned: "0.0", reason: "0" });
    expect(over).toEqual({
      ok: false,
      errors: { poured: `Poured 6.6${NB}m³ plus returned 0.0${NB}m³ is above the ticket volume plus tolerance of 6.5${NB}m³. Lower one of the volumes.` },
    });
  });

  it("names a negative volume, a non-number and a volume that is not a multiple of 0.1 m³ separately", () => {
    expect(check({ poured: "-1.0" })).toMatchObject({ ok: false, errors: { poured: "New volume poured is negative. Enter 0.0\u00A0m³ or more." } });
    expect(check({ returned: "abc", reason: "0" })).toMatchObject({ ok: false, errors: { returned: "New volume returned is not a number. Enter a volume in m³ such as 5.5." } });
    expect(check({ poured: "4.25" })).toMatchObject({ ok: false, errors: { poured: `New volume poured 4.25${NB}m³ is not a multiple of 0.1${NB}m³. Enter at most one decimal digit.` } });
  });

  it("requires a reason when the Volume Returned is above zero", () => {
    expect(check({ reason: "0" })).toMatchObject({
      ok: false,
      errors: { reason: `Return reason is not set with 2.0${NB}m³ returned. Choose a reason from the list.` },
    });
    expect(check({ reason: "99" })).toMatchObject({ ok: false, errors: { reason: expect.stringContaining("Return reason is not set") } });
  });

  it("refuses a reason with 0.0 m³ returned and accepts NONE", () => {
    expect(check({ returned: "0.0" })).toMatchObject({
      ok: false, errors: { reason: `Return reason is set with 0.0${NB}m³ returned. Choose NONE or enter a returned volume.` },
    });
    expect(check({ returned: "0.0", reason: "0" }).ok).toBe(true);
  });

  it("limits the dispatcher name to 1 to 64 characters after trimming", () => {
    expect(check({ dispatcher: "   " })).toMatchObject({ ok: false, errors: { dispatcher: expect.stringContaining("is empty") } });
    expect(check({ dispatcher: "x".repeat(65) })).toMatchObject({
      ok: false, errors: { dispatcher: "Dispatcher name has 65 characters. Enter 64 characters or fewer." },
    });
    expect(check({ dispatcher: "x".repeat(64) }).ok).toBe(true);
    expect(check({ dispatcher: "  Dee  " })).toMatchObject({ ok: true, value: { dispatcher: "Dee" } });
  });

  it("reports only the rules that failed", () => {
    const r = check({ poured: "", dispatcher: "" });
    expect(r).toMatchObject({ ok: false });
    expect(Object.keys((r as { errors: object }).errors).sort()).toEqual(["dispatcher", "poured"]);
  });

  it("agrees with the server validators on a grid of values", () => {
    const limit = SUBJECT.ticketVolumeTenths + RULES.toleranceTenths;
    for (const p of [0, 10, 40, 60, 65, 66]) {
      for (const r of [0, 1, 20, 65]) {
        for (const reason of [0, REASONS[0]!.code, 99]) {
          const client = validateVolumeForm(
            { poured: (p / 10).toFixed(1), returned: (r / 10).toFixed(1), reason: String(reason), dispatcher: "Dee" }, SUBJECT, RULES,
          ).ok;
          const input = { correctionId: "c", ticketId: 1, newPouredTenths: p, newReturnedTenths: r, newReasonCode: reason, dispatcher: "Dee" };
          const values = validateVolumeCorrectionValues(input, {
            ticketVolumeTenths: SUBJECT.ticketVolumeTenths, toleranceTenths: RULES.toleranceTenths,
            reasonCodes: REASONS.map((x) => x.code), currentReasonCode: SUBJECT.reasonCode,
          });
          expect(client, `poured ${p} returned ${r} reason ${reason} limit ${limit}`).toBe(!validateVolumeCorrectionInput(input) && values.ok);
        }
      }
    }
  });
});

describe("VolumeCorrectionSession (Req 38.4)", () => {
  it("creates a UUID v4 Correction ID when it starts", () => {
    expect(new VolumeCorrectionSession(SUBJECT, RULES, scriptedApi()).correctionId).toMatch(UUID_V4);
    expect(newCorrectionId()).toMatch(UUID_V4);
  });

  it("posts the volumes in m³ with the reason and dispatcher, and reports the applied Pour Record", async () => {
    const api = scriptedApi();
    const s = new VolumeCorrectionSession(SUBJECT, RULES, api, counterIds());
    expect(await s.submit(OK)).toEqual({ kind: "applied", pour: POUR });
    expect(api.requests).toEqual([{ ticketId: 10482, correctionId: "id-1", newPoured: 4, newReturned: 2, reasonCode: 1, dispatcher: "Dee" }]);
    expect(s.isApplied).toBe(true);
  });

  it("sends nothing for an invalid form", async () => {
    const api = scriptedApi();
    const s = new VolumeCorrectionSession(SUBJECT, RULES, api, counterIds());
    expect(await s.submit({ ...OK, dispatcher: "" })).toMatchObject({ kind: "invalid" });
    expect(api.requests).toHaveLength(0);
    expect(s.requests).toBe(0);
  });

  it("reuses the Correction ID on retry after a network failure", async () => {
    const api = scriptedApi(fail(0, "The server could not be reached."), fail(500, "Server error."));
    const s = new VolumeCorrectionSession(SUBJECT, RULES, api, counterIds());
    const a = await s.submit(OK);
    const b = await s.submit(OK);
    await s.submit(OK);
    expect(a).toMatchObject({ kind: "failed" });
    expect(b).toMatchObject({ kind: "failed", message: expect.stringContaining("The same Correction ID is sent") });
    expect(api.requests.map((r) => r.correctionId)).toEqual(["id-1", "id-1", "id-1"]);
  });

  it("shows the server message of a 400 under the field it names", async () => {
    const msg = "Field newPoured is not a volume in multiples of 0.1 m³. Send a number such as 5.5.";
    const s = new VolumeCorrectionSession(SUBJECT, RULES, scriptedApi(fail(400, msg, "newPoured")), counterIds());
    expect(await s.submit(OK)).toEqual({ kind: "invalid", errors: { poured: msg } });
    expect(s.correctionId).toBe("id-1"); // a 400 changed nothing, so the ID is kept
  });

  it("maps reasonCode, newReturned and dispatcher, and shows a 400 without a known field as a general message", async () => {
    const run = async (field: string | undefined) =>
      new VolumeCorrectionSession(SUBJECT, RULES, scriptedApi(fail(400, "Server says no.", field)), counterIds()).submit(OK);
    expect(await run("reasonCode")).toEqual({ kind: "invalid", errors: { reason: "Server says no." } });
    expect(await run("newReturned")).toEqual({ kind: "invalid", errors: { returned: "Server says no." } });
    expect(await run("dispatcher")).toEqual({ kind: "invalid", errors: { dispatcher: "Server says no." } });
    expect(await run(undefined)).toEqual({ kind: "invalid", errors: {}, general: "Server says no." });
  });

  it("takes a new Correction ID after a 409 and after a 400 that names the ID", async () => {
    const api = scriptedApi(fail(409, "Correction ID id-1 was already used for ticket 5."), fail(400, "Correction ID is used.", "correctionId"));
    const s = new VolumeCorrectionSession(SUBJECT, RULES, api, counterIds());
    expect(await s.submit(OK)).toMatchObject({ kind: "conflict" });
    expect(s.correctionId).toBe("id-2");
    expect(await s.submit(OK)).toMatchObject({ kind: "conflict" });
    expect(s.correctionId).toBe("id-3");
    await s.submit(OK);
    expect(api.requests.map((r) => r.correctionId)).toEqual(["id-1", "id-2", "id-3"]);
  });

  it("says a ticket was not found on a 404", async () => {
    const s = new VolumeCorrectionSession(SUBJECT, RULES, scriptedApi(fail(404, "Ticket 10482 was not found.")), counterIds());
    expect(await s.submit(OK)).toEqual({
      kind: "failed", message: "Ticket 10482 was not found. Ticket 10482 was not found. Close the dialog and check the ticket.",
    });
  });
});

describe("createVolumeApi", () => {
  it("posts to /api/pours/{ticketId}/corrections with the wire body", async () => {
    const calls: { url: string; init?: { method?: string; body?: string } }[] = [];
    const api = createVolumeApi(async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => POUR };
    });
    const res = await api.correctVolume({ ticketId: 10482, correctionId: "c-1", newPoured: 4, newReturned: 2, reasonCode: 1, dispatcher: "Dee" });
    expect(res).toEqual({ ok: true, status: 200, body: POUR });
    expect(calls[0]!.url).toBe("/api/pours/10482/corrections");
    expect(calls[0]!.init?.method).toBe("POST");
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual({ correctionId: "c-1", newPoured: 4, newReturned: 2, reasonCode: 1, dispatcher: "Dee" });
  });

  it("returns the server message and field of a 400", async () => {
    const api = createVolumeApi(async () => ({ ok: false, status: 400, json: async () => ({ error: "Bad volume.", field: "newPoured" }) }));
    expect(await api.correctVolume({ ticketId: 1, correctionId: "c", newPoured: 1, newReturned: 0, reasonCode: 0, dispatcher: "D" })).toEqual({
      ok: false, status: 400, message: "Bad volume.", field: "newPoured",
    });
  });
});

describe("resolveVolumeSubject and rulesFrom", () => {
  const tickets: Wire[] = [{ ticketId: 10482, callSign: "MIX-01", volumeTenths: 60 }];

  it("joins the ticket and its Pour Record, and leaves the volumes null without a Pour Record (Req 38.7)", () => {
    expect(resolveVolumeSubject({ ticketId: 10482, callSign: null }, tickets, [POUR])).toEqual({
      ticketId: 10482, callSign: "MIX-01", ticketVolumeTenths: 60, pouredTenths: 40, returnedTenths: 20, reasonCode: 1,
    });
    const none = resolveVolumeSubject({ ticketId: 10482, callSign: null }, tickets, [])!;
    expect(none).toMatchObject({ pouredTenths: null, returnedTenths: null, reasonCode: null });
    expect(initialVolumeValues(none, "")).toEqual({ poured: "", returned: "", reason: "0", dispatcher: "" });
    expect(initialVolumeValues(SUBJECT, "Dee")).toEqual({ poured: "5.0", returned: "2.0", reason: "1", dispatcher: "Dee" });
  });

  it("returns null for a ticket that is not listed or a pour with no ticket", () => {
    expect(resolveVolumeSubject({ ticketId: 7, callSign: null }, tickets, [])).toBeNull();
    expect(resolveVolumeSubject({ ticketId: null, callSign: "MIX-01" }, tickets, [])).toBeNull();
  });

  it("reads the Volume Tolerance and reasons from the public config body", () => {
    const config = parseTicketConfig(JSON.parse(JSON.stringify({
      callSigns: systemConfig.callSigns, vehicleClasses: systemConfig.vehicleClasses, tickets: systemConfig.tickets, pour: systemConfig.pour,
      map: systemConfig.map,
    })))!;
    const rules = rulesFrom(config)!;
    expect(rules.toleranceTenths).toBe(RULES.toleranceTenths);
    expect(rules.reasons.map((r) => r.code)).toEqual(REASONS.map((r) => r.code));
    expect(rulesFrom({ ...config, pour: { returnReasons: [] } })).toBeNull();
  });
});

describe("Volume Review alert link (Req 36.7)", () => {
  const alert = (ticketId: number | null) => ({
    id: "alert-3", type: "VOLUME_REVIEW" as const, createdMs: 0, subject: "MIX-01", detail: "", status: "ACTIVE" as const,
    ref: { serverId: 3, ticketId, callSign: "MIX-01" },
  });

  it("hands the alert to the registered dialog and removes it again", () => {
    const seen: unknown[] = [];
    const off = registerVolumeCorrectionOpener((t) => seen.push(t));
    const r = resolveOpen(systemConfig, alert(10482), []);
    expect(r).toEqual({ kind: "volume", target: { alertId: "alert-3", ticketId: 10482, callSign: "MIX-01" } });
    if (r?.kind === "volume") currentVolumeCorrectionOpener()?.(r.target);
    expect(seen).toHaveLength(1);
    off();
    expect(currentVolumeCorrectionOpener()).toBeNull();
  });

  it("no longer says the control is unavailable", () => {
    expect(resolveOpen(systemConfig, alert(10482), [])).toMatchObject({ kind: "volume" });
    expect(resolveOpen(systemConfig, alert(null), [])).toMatchObject({ kind: "notice", text: expect.stringContaining("names no ticket") });
  });
});

describe("VolumeCorrectionForm markup (Req 38.1, 38.4, 48.4, 49.3)", () => {
  const html = (session: VolumeCorrectionSession) =>
    renderToStaticMarkup(createElement(VolumeCorrectionForm, { session, onApplied: () => undefined, onCancel: () => undefined }));

  it("has two m³ inputs with units, a reason select, a dispatcher field, APPLY and CANCEL, and the Correction ID of its session", () => {
    const session = new VolumeCorrectionSession(SUBJECT, RULES, scriptedApi());
    const out = html(session);
    expect(out).toContain(`data-correction-id="${session.correctionId}"`);
    for (const label of ["NEW VOLUME POURED", "NEW VOLUME RETURNED", "RETURN REASON", "DISPATCHER NAME"]) {
      expect(out).toMatch(new RegExp(`<label[^>]*for="[^"]+">${label}</label>`));
    }
    expect(out.match(/>m³</g)).toHaveLength(2);
    expect(out).toContain('value="5.0"');
    expect(out).toContain('value="2.0"');
    expect(out).toContain(">APPLY<");
    expect(out).toContain(">CANCEL<");
    expect(html(session)).toContain(`data-correction-id="${session.correctionId}"`);
  });

  it("starts empty for a ticket without a Pour Record", () => {
    const empty = { ...SUBJECT, pouredTenths: null, returnedTenths: null, reasonCode: null };
    const out = html(new VolumeCorrectionSession(empty, RULES, scriptedApi()));
    expect(out).not.toContain('value="5.0"');
  });
});

describe("screen registry", () => {
  it("registers VolumeCorrectionDialog with a module that exists", () => {
    const s = SCREENS.find((x) => x.id === "VolumeCorrectionDialog");
    expect(s).toMatchObject({ app: "dashboard", module: "src/dashboard/panels/VolumeCorrectionDialog.tsx" });
    expect(existsSync(s!.module)).toBe(true);
  });
});
