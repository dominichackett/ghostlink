// RETURNED tab of the logs panel (task 20.9; Req 37.4, 37.5, 37.6, 37.8, 43.6, 46.4, 46.9-46.11, 48.4, 49.3). The model,
// the Disposition rules shared with the server, the session, live `returned` updates and the markup, driven in Node.
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { formatLocalTime } from "../../src/copy/format";
import { panelStateMessage } from "../../src/copy/panel-states";
import { consoleSlots, type PanelSlotProps } from "../../src/dashboard/console/slots";
import { FleetState } from "../../src/dashboard/fleet-state";
import "../../src/dashboard/panels/register";
import { createReturnedApi, type FetchLike } from "../../src/dashboard/panels/api";
import { DispositionForm } from "../../src/dashboard/panels/DispositionDialog";
import { DispositionSession, validateDispositionForm } from "../../src/dashboard/panels/returned-disposition";
import { applyOverride, buildReturnedRows, pendingCount } from "../../src/dashboard/panels/returned-model";
import { ReturnedConcretePanel } from "../../src/dashboard/panels/ReturnedConcretePanel";
import { SyncClient } from "../../src/dashboard/sync-client";
import { dispatcherProblem, isSettableDisposition } from "../../src/server/agent/disposition-rules";
import { validateDisposition } from "../../src/server/agent/returned-concrete";
import type { SnapshotMessage } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-12T18:32:07.000Z"); // 14:32:07 in Port of Spain
const iso = (ms: number) => new Date(ms).toISOString();
const min = (n: number) => n * 60_000;

const rec = (id: number, ticketId: number, ago: number, over: Record<string, unknown> = {}) => ({
  id, ticketId, plantCode: "CONCRETE_PLANT_2", volumeTenths: 10, reasonCode: 1, returnedAt: iso(T0 - min(ago)),
  disposition: "PENDING", dispositionBy: null, dispositionAt: null, ...over,
});

/** Two PENDING records (40 and 90 min old) and two settled ones that are newer. */
const RECORDS = [
  rec(11, 10482, 40),
  rec(12, 10470, 3, { plantCode: "CONCRETE_PLANT_1", volumeTenths: 25, reasonCode: 2, disposition: "REUSED", dispositionBy: "K. Baptiste", dispositionAt: iso(T0 - min(1)) }),
  rec(13, 10475, 90, { plantCode: "UNASSIGNED", volumeTenths: 5 }),
  rec(14, 10460, 10, { volumeTenths: 30, reasonCode: 2, disposition: "WASTED", dispositionBy: "A. Ramdeen", dispositionAt: iso(T0 - min(5)) }),
];

const COUNTS = {
  statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 },
  validStatusFrames: 0, discards: 0,
};

function snapshotOf(records: readonly object[]): SnapshotMessage {
  return {
    type: "snapshot", configVersion: 0, fleet: [], counts: COUNTS, pours: [], returnedConcrete: [...records] as never, demurrage: [],
    volumeSummaryToday: { pouredTenths: 0 }, inventory: [], alerts: [], tickets: [], hydration: [], tonnageToday: [],
  };
}

function state(records: readonly object[] | null) {
  const fleet = new FleetState({ now: () => T0 });
  if (records) fleet.applySnapshot(snapshotOf(records));
  return { fleet, client: new SyncClient({ fleet }) };
}

function slotProps(s: ReturnType<typeof state>, over: Partial<PanelSlotProps> = {}): PanelSlotProps {
  return {
    panel: "logs", tab: "RETURNED", client: s.client, snapshot: s.fleet.getSnapshot(), status: "ready", offline: false,
    lastUpdateMs: T0, nowMs: T0, ...over,
  };
}

const html = (c: ComponentType<never>, props: object) => renderToStaticMarkup(createElement(c as ComponentType<object>, props));
const text = (out: string) =>
  out.replace(/<[^>]+>/g, " ").replace(/&nbsp;|\u00A0/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

const LABELS = new Map([[1, "Customer refused"], [2, "Site not ready"]]);

describe("slot registration (task 20.9)", () => {
  it("registers ReturnedConcretePanel as the RETURNED tab of the logs panel", () => {
    expect(consoleSlots.has("logs:RETURNED")).toBe(true);
    expect(consoleSlots.get("logs:RETURNED")).toBe(ReturnedConcretePanel);
  });
});

describe("buildReturnedRows (Req 37.4)", () => {
  it("lists PENDING records first, newest return first, then the settled records", () => {
    const rows = buildReturnedRows(snapshotOf(RECORDS).returnedConcrete, LABELS);
    expect(rows.map((r) => r.ticketId)).toEqual([10482, 10475, 10470, 10460]);
    expect(rows.map((r) => r.disposition)).toEqual(["PENDING", "PENDING", "REUSED", "WASTED"]);
    expect(pendingCount(rows)).toBe(2);
  });

  it("carries the ticket, plant, volume in tenths, reason label and return time", () => {
    const [first] = buildReturnedRows(RECORDS, LABELS);
    expect(first).toMatchObject({
      id: 11, ticketId: 10482, plantCode: "CONCRETE_PLANT_2", volumeTenths: 10, reason: "Customer refused", returnedMs: T0 - min(40),
      disposition: "PENDING", dispositionBy: null,
    });
  });

  it("names an unconfigured reason by its code, has no reason for NONE and skips a malformed record", () => {
    const rows = buildReturnedRows([rec(1, 1, 5, { reasonCode: 9 }), rec(2, 2, 6, { reasonCode: 0 }), { id: 3 }], LABELS);
    expect(rows.map((r) => r.reason)).toEqual(["Code 9", null]);
  });

  it("breaks a tie in return time by the highest id", () => {
    const rows = buildReturnedRows([rec(5, 50, 10), rec(6, 60, 10)]);
    expect(rows.map((r) => r.id)).toEqual([6, 5]);
  });

  it("shows a confirmed Disposition over a record that still says PENDING, and not over a later one", () => {
    const confirmed = { id: 11, disposition: "CREDITED", dispositionBy: "Sam", dispositionAt: iso(T0) };
    const rows = buildReturnedRows(RECORDS, LABELS, new Map([[11, confirmed]]));
    expect(rows.find((r) => r.id === 11)).toMatchObject({ disposition: "CREDITED", dispositionBy: "Sam", dispositionAtMs: T0 });
    expect(rows.map((r) => r.id)).toEqual([13, 12, 14, 11]); // one PENDING left, then settled by return time
    expect(rows[0]!.disposition).toBe("PENDING");
    // The broadcast of a later change wins over the override.
    const later = { ...RECORDS[0]!, disposition: "WASTED", dispositionBy: "Lee", dispositionAt: iso(T0 + 1000) };
    expect(applyOverride(later, confirmed)).toBe(later);
  });
});

describe("Disposition rules shared with the server (Req 37.5, 37.6)", () => {
  const subject = { id: 11, ticketId: 10482 };

  it("accepts REUSED, WASTED and CREDITED with a name of 1 to 64 characters", () => {
    for (const d of ["REUSED", "WASTED", "CREDITED"]) {
      expect(validateDispositionForm({ disposition: d, dispatcher: " A. Ramdeen " }, subject)).toEqual({
        ok: true, value: { disposition: d, dispatcher: "A. Ramdeen" },
      });
    }
    expect(validateDispositionForm({ disposition: "WASTED", dispatcher: "x".repeat(64) }, subject).ok).toBe(true);
  });

  it("names only the failed rule", () => {
    const none = validateDispositionForm({ disposition: "", dispatcher: "Sam" }, subject);
    expect(none).toEqual({ ok: false, errors: { disposition: "Disposition of ticket 10482 is not chosen. Choose REUSED, WASTED or CREDITED." } });
    const bad = validateDispositionForm({ disposition: "PENDING", dispatcher: "Sam" }, subject);
    expect(bad).toEqual({ ok: false, errors: { disposition: "Disposition PENDING of ticket 10482 is not allowed. Choose REUSED, WASTED or CREDITED." } });
    const empty = validateDispositionForm({ disposition: "REUSED", dispatcher: "   " }, subject);
    expect(empty).toEqual({ ok: false, errors: { dispatcher: "Dispatcher name is empty. Enter the name of the dispatcher who sets the disposition." } });
    const long = validateDispositionForm({ disposition: "REUSED", dispatcher: "x".repeat(65) }, subject);
    expect(long).toEqual({ ok: false, errors: { dispatcher: "Dispatcher name has 65 characters. Enter 64 characters or fewer." } });
    const both = validateDispositionForm({ disposition: "", dispatcher: "" }, subject);
    expect(both.ok === false && Object.keys(both.errors).sort()).toEqual(["dispatcher", "disposition"]);
  });

  it("agrees with the server rule for every Disposition and name length", () => {
    for (const d of ["PENDING", "REUSED", "WASTED", "CREDITED", "reused", "", "x"]) {
      for (const n of ["", "a", "x".repeat(64), "x".repeat(65)]) {
        const client = validateDispositionForm({ disposition: d, dispatcher: n }, subject).ok;
        const server = validateDisposition({ disposition: d, dispatcher: n }) === undefined;
        expect(client, `${d} / ${n.length}`).toBe(server);
        expect(server).toBe(isSettableDisposition(d) && dispatcherProblem(n) === undefined);
      }
    }
  });
});

describe("DispositionSession (Req 37.5, 37.6)", () => {
  interface Call { url: string; method?: string; body: Record<string, unknown> }

  function fake(status: number, body: unknown): { fetchFn: FetchLike; calls: Call[] } {
    const calls: Call[] = [];
    const fetchFn: FetchLike = async (url, init) => {
      calls.push({ url, ...(init?.method ? { method: init.method } : {}), body: JSON.parse(init?.body ?? "{}") });
      return { ok: status >= 200 && status < 300, status, json: async () => body };
    };
    return { fetchFn, calls };
  }
  const session = (f: ReturnType<typeof fake>) => new DispositionSession({ id: 11, ticketId: 10482 }, createReturnedApi(f.fetchFn));

  it("PATCHes /api/returned-concrete/{id}/disposition with the Disposition and the trimmed dispatcher name", async () => {
    const updated = rec(11, 10482, 40, { disposition: "CREDITED", dispositionBy: "Sam", dispositionAt: iso(T0) });
    const f = fake(200, updated);
    const out = await session(f).submit({ disposition: "CREDITED", dispatcher: " Sam " });
    expect(out).toEqual({ kind: "applied", record: updated });
    expect(f.calls).toEqual([{ url: "/api/returned-concrete/11/disposition", method: "PATCH", body: { disposition: "CREDITED", dispatcher: "Sam" } }]);
  });

  it("sends nothing for invalid input", async () => {
    const f = fake(200, {});
    const s = session(f);
    expect((await s.submit({ disposition: "", dispatcher: "Sam" })).kind).toBe("invalid");
    expect((await s.submit({ disposition: "WASTED", dispatcher: "" })).kind).toBe("invalid");
    expect(f.calls).toHaveLength(0);
    expect(s.requests).toBe(0);
  });

  it("puts a server 400 under the field it names, or in general when it names none", async () => {
    const named = await session(fake(400, { error: "Dispatcher name must be 1 to 64 characters.", field: "dispatcher" })).submit({ disposition: "WASTED", dispatcher: "Sam" });
    expect(named).toEqual({ kind: "invalid", errors: { dispatcher: "Dispatcher name must be 1 to 64 characters." } });
    const general = await session(fake(400, { error: "Body is not JSON." })).submit({ disposition: "WASTED", dispatcher: "Sam" });
    expect(general).toEqual({ kind: "invalid", errors: {}, general: "Body is not JSON." });
  });

  it("names the ticket for a 404, a 503 and an unreachable server", async () => {
    const notFound = await session(fake(404, { error: "Returned concrete record 11 was not found." })).submit({ disposition: "WASTED", dispatcher: "Sam" });
    expect(notFound).toEqual({ kind: "failed", message: "Returned concrete of ticket 10482 was not found. Returned concrete record 11 was not found. Close the dialog and check the ticket." });
    const down = await session(fake(503, { error: "The database is unavailable." })).submit({ disposition: "WASTED", dispatcher: "Sam" });
    expect(down).toEqual({ kind: "failed", message: "Disposition of ticket 10482 was not set. The database is unavailable. Press APPLY to retry." });
    const unreachable = await new DispositionSession({ id: 11, ticketId: 10482 }, createReturnedApi(async () => { throw new Error("offline"); }))
      .submit({ disposition: "WASTED", dispatcher: "Sam" });
    expect(unreachable.kind).toBe("failed");
  });
});

describe("live `returned` messages (Req 37.8)", () => {
  it("adds a record, changes a Disposition and keeps PENDING records on top", () => {
    const s = state(RECORDS);
    const rowsOf = () => buildReturnedRows(s.fleet.getSnapshot().returnedConcrete, LABELS);
    expect(rowsOf().map((r) => r.ticketId)).toEqual([10482, 10475, 10470, 10460]);

    s.fleet.applyMessage({ type: "returned", record: rec(15, 10490, 1, { volumeTenths: 7 }) });
    expect(rowsOf().map((r) => r.ticketId)).toEqual([10490, 10482, 10475, 10470, 10460]);

    s.fleet.applyMessage({ type: "returned", record: { ...RECORDS[0]!, disposition: "REUSED", dispositionBy: "Sam", dispositionAt: iso(T0) } });
    const rows = rowsOf();
    expect(rows.map((r) => r.ticketId)).toEqual([10490, 10475, 10470, 10460, 10482]);
    expect(rows.find((r) => r.ticketId === 10482)).toMatchObject({ disposition: "REUSED", dispositionBy: "Sam" });
    expect(rows.slice(0, 2).every((r) => r.disposition === "PENDING")).toBe(true);
    expect(rows.slice(2).every((r) => r.disposition !== "PENDING")).toBe(true);
    expect(s.fleet.getSnapshot().lastUpdateMs.logs).toBe(T0);
  });
});

describe("ReturnedConcretePanel markup (Req 37.4, 43.6, 46.4, 46.9-46.11, 48.4)", () => {
  const out = html(ReturnedConcretePanel, slotProps(state(RECORDS)));
  const flat = text(out);

  it("is a grid with the six columns of Requirement 37 criterion 4", () => {
    expect(out).toContain('aria-label="Returned concrete"');
    expect(out).toContain('role="grid"');
    for (const h of ["TICKET", "PLANT", "VOLUME", "REASON", "RETURNED", "DISPOSITION"]) expect(out).toContain(`>${h}<`);
    expect(out.match(/role="row"[^>]*data-index/g)).toHaveLength(4);
  });

  it("lists the PENDING records first with the badge text, the icon and the attention tone", () => {
    expect(out.indexOf("10482")).toBeLessThan(out.indexOf("10470"));
    expect(out.indexOf("10475")).toBeLessThan(out.indexOf("10470"));
    expect(out.match(/data-tone="attention"/g)).toHaveLength(2);
    expect(out.match(/>PENDING</g)).toHaveLength(2);
    const badge = /<span class="[^"]*" data-size="sm" data-tone="delivery-pending"[^>]*>(.*?)<\/span><\/span>/.exec(out);
    expect(badge?.[1]).toContain("<svg");
  });

  it("shows m³ with one decimal, 24-hour Port of Spain times, plants and reason labels", () => {
    expect(flat).toContain("1.0 m³");
    expect(flat).toContain("2.5 m³");
    expect(flat).toContain(formatLocalTime(T0 - min(40)));
    expect(flat).toContain("13:52:07");
    expect(flat).toContain("CONCRETE_PLANT_2");
    expect(flat).toContain("UNASSIGNED");
    expect(flat).not.toMatch(/\bAM\b|\bPM\b/);
  });

  it("right-aligns the volume column, which is a number column (Req 43.6)", () => {
    expect(out).toMatch(/data-kind="number"[^>]*>VOLUME|VOLUME[^]*?data-kind="number"/);
    expect(out).toContain('data-kind="number"');
  });

  it("shows a settled Disposition as text with an icon, and SET or CHANGE buttons that name the ticket", () => {
    expect(flat).toContain("REUSED");
    expect(flat).toContain("WASTED");
    expect(out).toContain('aria-label="SET disposition of ticket 10482"');
    expect(out).toContain('aria-label="CHANGE disposition of ticket 10470"');
    expect(out.match(/>SET</g)).toHaveLength(2);
    expect(out.match(/>CHANGE</g)).toHaveLength(2);
  });

  it("renders loading, error and offline through PanelState, and empty for a loaded tab with no record", () => {
    const loading = html(ReturnedConcretePanel, slotProps(state(null), { status: "loading" }));
    expect(loading).toContain('data-state="loading"');
    expect(text(loading)).toContain(panelStateMessage("logs", "loading", { tab: "RETURNED" }));
    const error = html(ReturnedConcretePanel, slotProps(state(null), { status: "error" }));
    expect(error).toContain('data-state="error"');
    const offline = html(ReturnedConcretePanel, slotProps(state([]), { offline: true, lastUpdateMs: null }));
    expect(offline).toContain('data-state="offline"');
    const empty = html(ReturnedConcretePanel, slotProps(state([])));
    expect(empty).toContain('data-state="empty"');
    expect(text(empty)).toContain("RETURNED: no load of concrete has been returned to a plant in this session.");
  });

  it("keeps the rows and puts the offline line above them while the connection is lost", () => {
    const off = html(ReturnedConcretePanel, slotProps(state(RECORDS), { offline: true }));
    expect(off.indexOf('data-state="offline"')).toBeGreaterThan(-1);
    expect(off.indexOf('data-state="offline"')).toBeLessThan(off.indexOf('role="grid"'));
    expect(text(off)).toContain("no connection to the server. Showing data from 14:32:07.");
  });
});

describe("DispositionForm markup (Req 37.5, 49.3)", () => {
  const form = renderToStaticMarkup(createElement(DispositionForm, {
    session: new DispositionSession({ id: 11, ticketId: 10482 }, createReturnedApi(async () => ({ ok: true, status: 200, json: async () => ({}) }))),
    onApplied: () => undefined, onCancel: () => undefined,
  }));

  it("has a Disposition select with a placeholder, a dispatcher name field, APPLY and CANCEL", () => {
    expect(form).toContain(">DISPOSITION<");
    expect(form).toContain('role="combobox"');
    expect(form).toContain("Choose a disposition");
    expect(form).toContain(">DISPATCHER NAME<");
    expect(form).toContain(">APPLY<");
    expect(form).toContain(">CANCEL<");
  });
});
