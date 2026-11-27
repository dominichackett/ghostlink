// Ticket detail (task 20.8; Req 38.8, 39.1, 39.4, 39.5, 43.6, 46.9, 46.11, 48.4, 48.5, 49.3). The model, the live feed
// with an injected clock, the volume correction hook-up and the markup of every state, driven in Node.
import { existsSync } from "node:fs";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { FleetState } from "../../src/dashboard/fleet-state";
import type { PanelSlotProps } from "../../src/dashboard/console/slots";
import {
  createTicketDetailApi, type ApiResult, type TicketDetailApi, type VolumeApi,
} from "../../src/dashboard/panels/api";
import { Button } from "../../src/ui/Button";
import { resolveVolumeSubject, VolumeCorrectionSession } from "../../src/dashboard/panels/volume-correction";
import { parseTicketConfig, reasonLabels } from "../../src/dashboard/panels/ticket-config";
import { TicketDetailFeed, type Loadable, type TicketDetailState } from "../../src/dashboard/panels/ticket-detail-feed";
import {
  buildPourRecord, parseAudit, parseTicketHistory, volumeTargetFor, type AuditRow, type TicketHistory,
} from "../../src/dashboard/panels/ticket-detail-model";
import { TicketDetailView } from "../../src/dashboard/panels/TicketDetail";
import { buildTicketRows } from "../../src/dashboard/panels/ticket-model";
import { TicketList } from "../../src/dashboard/panels/TicketList";
import { SyncClient } from "../../src/dashboard/sync-client";
import { SCREENS } from "../../src/design/screens";
import { ticketDetailLabels as L, ticketDetailStates as S } from "../../src/copy/terms";
import { PanelState } from "../../src/ui/PanelState";
import type { SnapshotMessage, Wire } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-12T13:00:00.000Z"); // 09:00:00 in Port of Spain
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;|\u00A0/g, " ").replace(/\s+/g, " ");

const resolved = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!resolved.valid) throw new Error("default config invalid");
const config = parseTicketConfig(JSON.parse(JSON.stringify({
  callSigns: resolved.config.callSigns, vehicleClasses: resolved.config.vehicleClasses, tickets: resolved.config.tickets,
  pour: { returnReasons: [{ code: 1, name: "CUSTOMER_REFUSED", label: "Customer refused" }], volumeToleranceM3: 0.5 },
  map: resolved.config.map,
})))!;
const LABELS = reasonLabels(config);

const TICKET: Wire = {
  ticketId: 102, revision: 2, callSign: "MIX-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeTenths: 60, batchTime: "2025-03-12T12:00:00.000Z", batchingPlant: "CONCRETE_PLANT_1", notes: "Gate B",
  ticketStatus: "COMPLETED", deliveryState: "DELIVERED", attemptCount: 2,
};
const POUR: Wire = {
  ticketId: 102, ticketRevision: 2, callSign: "MIX-01", orderedTenths: 60, pouredTenths: 50, returnedTenths: 10, reasonCode: 1,
  signeeName: "R. Ali", arrivedAt: "2025-03-12T12:05:00.000Z", pourStartedAt: "2025-03-12T12:45:00.000Z",
  pourCompleteAt: "2025-03-12T13:15:05.000Z", returnedAt: "2025-03-12T13:20:00.000Z", onSiteWaitSec: 2400, pourDurationSec: 1805,
  corrected: true, updatedAt: "2025-03-12T13:20:00.000Z",
};
const DEMURRAGE: Wire = { kind: "SITE", ticketId: 102, chargeCents: 2500, createdAt: "2025-03-12T13:20:00.000Z" };

const REVISIONS = [
  { ...TICKET, revision: 1, action: "ISSUE", volumeTenths: 55, createdAt: "2025-03-12T11:00:00.000Z" },
  { ...TICKET, revision: 2, action: "ISSUE", createdAt: "2025-03-12T11:30:00.000Z" },
];
const ATTEMPTS = [
  { ticketId: 102, revision: 2, attemptNo: 2, transport: "VHF", startedAt: "2025-03-12T11:31:00.000Z", endedAt: "2025-03-12T11:31:09.000Z", result: "SENT" },
  { ticketId: 102, revision: 1, attemptNo: 1, transport: "INTERNET", startedAt: "2025-03-12T11:00:05.000Z", endedAt: null, result: "FAILED_NO_STATION" },
];
const HISTORY_BODY = { ticket: TICKET, revisions: REVISIONS, attempts: ATTEMPTS, pour: POUR };

// Entries arrive out of order on purpose.
const AUDIT_BODY = {
  audit: [
    { id: 9, correctionId: "c2", ticketId: 102, actorKind: "DISPATCHER", actor: "Dee", at: "2025-03-12T13:20:00.000Z",
      oldPouredTenths: 55, oldReturnedTenths: 5, oldReasonCode: 1, newPouredTenths: 50, newReturnedTenths: 10, newReasonCode: 1 },
    { id: 3, correctionId: null, ticketId: 102, actorKind: "DRIVER", actor: "MIX-01", at: "2025-03-12T13:15:30.000Z",
      oldPouredTenths: null, oldReturnedTenths: null, oldReasonCode: null, newPouredTenths: 55, newReturnedTenths: 5, newReasonCode: 1 },
    { id: 5, correctionId: "c1", ticketId: 102, actorKind: "DISPATCHER", actor: "Sam", at: "2025-03-12T13:17:00.000Z",
      oldPouredTenths: 55, oldReturnedTenths: 5, oldReasonCode: 1, newPouredTenths: 55, newReturnedTenths: 5, newReasonCode: 0 },
  ],
};

const ok = <T>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const loaded = <T>(data: T): Loadable<T> => ({ status: "ready", data, message: null, httpStatus: null });
const pending = <T>(): Loadable<T> => ({ status: "loading", data: null, message: null, httpStatus: null });
const failed = <T>(message: string, httpStatus: number): Loadable<T> => ({ status: "error", data: null, message, httpStatus });

const HISTORY = parseTicketHistory(HISTORY_BODY) as TicketHistory;
const AUDIT = parseAudit(AUDIT_BODY) as AuditRow[];

function viewState(over: Partial<TicketDetailState> = {}): TicketDetailState {
  return {
    ticketId: 102, ticket: TICKET, pour: POUR, siteDemurrageCents: 2500, offline: false, lastUpdateMs: T0,
    history: loaded(HISTORY), audit: loaded(AUDIT), appliedAtMs: T0, ...over,
  };
}

const view = (over: Partial<TicketDetailState> = {}, props: { onCorrect?: () => void } = {}) =>
  renderToStaticMarkup(createElement(TicketDetailView, { state: viewState(over), labels: LABELS, onRetry: () => {}, ...props }));

describe("ticket history and audit parsing (Req 38.8)", () => {
  it("lists the revisions newest first and the attempts oldest first", () => {
    expect(HISTORY.revisions.map((r) => r.revision)).toEqual([2, 1]);
    expect(HISTORY.attempts.map((a) => [a.revision, a.attemptNo])).toEqual([[1, 1], [2, 2]]);
    expect(HISTORY.latest.ticketId).toBe(102);
  });

  it("returns null for a body without a latest revision", () => {
    expect(parseTicketHistory({ revisions: [] })).toBeNull();
    expect(parseTicketHistory(null)).toBeNull();
  });

  it("orders the Volume Audit Entries ascending by time, whatever the order they arrive in", () => {
    expect(AUDIT.map((e) => e.id)).toEqual([3, 5, 9]);
    const times = AUDIT.map((e) => e.atMs!);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("breaks a tie of equal times by id and skips a malformed entry", () => {
    const at = "2025-03-12T13:00:00.000Z";
    const rows = parseAudit({
      audit: [
        { id: 2, at, newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 0 },
        { id: 1, at, newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 0 },
        { id: 3, at },
        "junk",
      ],
    });
    expect(rows?.map((r) => r.id)).toEqual([1, 2]);
    expect(parseAudit({ nope: true })).toBeNull();
  });
});

describe("Pour Record model (Req 39.1)", () => {
  it("carries every field of the record with the configured Return Reason", () => {
    expect(buildPourRecord(POUR, 60, 2500, LABELS)).toEqual({
      orderedTenths: 60, pouredTenths: 50, returnedTenths: 10, reason: "Customer refused", signee: "R. Ali",
      arrivedMs: Date.parse("2025-03-12T12:05:00.000Z"), pourStartedMs: Date.parse("2025-03-12T12:45:00.000Z"),
      pourCompleteMs: Date.parse("2025-03-12T13:15:05.000Z"), returnedMs: Date.parse("2025-03-12T13:20:00.000Z"),
      onSiteWaitSec: 2400, pourDurationSec: 1805, siteDemurrageCents: 2500, corrected: true,
    });
  });

  it("is null without a Pour Record, and falls back to the ticket volume as the ordered volume", () => {
    expect(buildPourRecord(null, 60, null, LABELS)).toBeNull();
    const bare = buildPourRecord({ ticketId: 102 }, 60, null, LABELS);
    expect(bare).toMatchObject({ orderedTenths: 60, pouredTenths: null, reason: null, corrected: false, siteDemurrageCents: null });
  });
});

describe("TicketDetailView with a Pour Record (Req 38.8, 39.1, 39.4, 43.6, 48.4, 48.5)", () => {
  const html = view();
  const t = text(html);

  it("shows the latest revision, the revision history and the delivery attempts", () => {
    for (const heading of [L.latest, L.history, L.attempts, L.pour, L.audit]) expect(t, heading).toContain(heading);
    expect(t).toContain("Acme Builders");
    expect(t).toContain("Chaguanas Site");
    expect(t).toContain("CONCRETE_PLANT_1");
    expect(t).toContain("5.5 m³"); // revision 1 had 5.5 m³
    expect(t).toContain("2025-03-12 07:00:05"); // attempt 1 start, 24-hour Port of Spain time
    expect(t).toContain("FAILED NO STATION");
    expect(t).toContain("INTERNET");
    expect(t).toContain("VHF");
  });

  it("shows ordered, poured and returned volume in m³ to one decimal, each with its unit", () => {
    expect(t).toContain("6.0 m³");
    expect(t).toContain("5.0 m³");
    expect(t).toContain("1.0 m³");
    expect(html).toMatch(/<span class="[^"]*num[^"]*">5\.0<span class="[^"]*">\u00A0m³<\/span><\/span>/);
  });

  it("shows the reason, the signee, the four times, the waits, the charge and the corrected indicator", () => {
    expect(t).toContain("Customer refused");
    expect(t).toContain("R. Ali");
    for (const time of ["2025-03-12 08:05:00", "2025-03-12 08:45:00", "2025-03-12 09:15:05", "2025-03-12 09:20:00"]) {
      expect(t, time).toContain(time);
    }
    expect(t).toContain("40 min"); // On-Site Wait 2400 s
    expect(t).toContain("30 min 5 s"); // Pour Duration 1805 s
    expect(t).toContain("TTD 25.00");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg>CORRECTED/s); // icon and text, not colour alone
  });

  it("names every Pour Record field", () => {
    for (const label of [
      "ORDERED", "VOLUME POURED", "VOLUME RETURNED", "RETURN REASON", "SIGNEE NAME", "ARRIVED", "POUR STARTED", "POUR COMPLETE",
      "RETURN TIME", "ON-SITE WAIT", "POUR TIME", "SITE DEMURRAGE", "CORRECTED",
    ]) expect(t, label).toContain(label);
  });

  it("lists the Volume Audit Entries in ascending time order in the markup", () => {
    // The Pour Record above also shows 09:20:00 as the return time, so look inside the audit grid only.
    const grid = html.slice(html.indexOf(`aria-label="${L.auditTable}"`));
    const g = text(grid);
    const at = ["2025-03-12 09:15:30", "2025-03-12 09:17:00", "2025-03-12 09:20:00"].map((s) => g.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(g).toContain("MIX-01 (DRIVER)");
    expect(g).toContain("Dee (DISPATCHER)");
    expect(g).toContain(L.notSet); // the first entry had no old values (Req 38.7)
    // The audit order is fixed, so no column of the audit grid is a sort control.
    expect(grid).not.toContain("sort-button");
  });

  it("shows the CORRECT VOLUMES control only for a ticket with a Pour Record and a handler", () => {
    expect(t).not.toContain(L.correct);
    expect(text(view({}, { onCorrect: () => {} }))).toContain(L.correct);
    expect(text(view({ pour: null }, { onCorrect: () => {} }))).not.toContain(L.correct);
  });
});

describe("TicketDetailView without a Pour Record (Req 39.1, 46.9)", () => {
  const html = view({ pour: null, siteDemurrageCents: null, audit: loaded([]) }, { onCorrect: () => {} });
  const t = text(html);

  it("says that the ticket has no Pour Record and still shows the revision and attempts", () => {
    expect(t).toContain(S.noPour(102));
    expect(t).toContain("Acme Builders");
    expect(t).toContain("INTERNET");
    expect(t).not.toContain("VOLUME POURED");
    expect(t).not.toContain(L.correct);
  });

  it("says that there is no Volume Audit Entry", () => {
    expect(t).toContain(S.noAudit(102));
  });

  it("states the object, the condition and the action", () => {
    expect(S.noPour(102)).toMatch(/^TICKET 102: no Pour Record\. .+\./);
    expect(S.noAudit(102)).toMatch(/^TICKET 102: no Volume Audit Entry\. .+\./);
  });
});

describe("TicketDetailView states (Req 46.9, 46.11)", () => {
  it("shows a loading placeholder for the sections that are still being read, with the snapshot data in place", () => {
    const html = view({ history: pending(), audit: pending() });
    expect(html).toContain('data-state="loading"');
    expect(text(html)).toContain(S.loading(102, "revision history"));
    expect(text(html)).toContain(S.loading(102, "volume audit entries"));
    expect(text(html)).toContain("VOLUME POURED"); // the Pour Record is from the snapshot and does not wait
  });

  it("shows an error with a RETRY control for a failed read, with the server message", () => {
    const html = view({ audit: failed("The server answered 500.", 500), history: failed("The server answered 500.", 500) });
    const t = text(html);
    expect(t).toContain("TICKET 102: the volume audit entries could not be read. The server answered 500. Press RETRY.");
    expect(html).toContain('role="alert"');
    expect(t).toContain(L.retry);
  });

  it("shows the offline line above the data and the offline state for a section with no data", () => {
    const html = view({ offline: true, history: pending(), audit: pending(), lastUpdateMs: T0 });
    const t = text(html);
    expect(t).toContain("TICKET 102: no connection to the server. Showing ticket data from 09:00:00.");
    expect(t).toContain("TICKET 102: no connection to the server. The volume audit entries will load when the connection returns.");
    expect(html).toContain('data-state="offline"');
    expect(t).toContain("Acme Builders"); // the last data stays
  });

  it("keeps the audit it has when a newer read fails", () => {
    const html = view({ audit: { status: "error", data: AUDIT, message: "x", httpStatus: 0 } });
    expect(text(html)).toContain("Dee (DISPATCHER)");
  });

  it("shows the empty state for a ticket the server does not know, and loading, error or offline when there is no ticket yet", () => {
    const base = { ticket: null, pour: null, siteDemurrageCents: null };
    expect(text(view({ ...base, history: failed("Ticket 102 was not found.", 404) }))).toContain(S.missing(102));
    expect(view({ ...base, history: pending() })).toContain('data-state="loading"');
    expect(view({ ...base, history: failed("The server answered 500.", 500) })).toContain('data-state="error"');
    expect(view({ ...base, history: pending(), offline: true })).toContain('data-state="offline"');
  });

  it("builds the ticket from the server's latest revision when the snapshot does not hold it", () => {
    const t = text(view({ ticket: null, pour: null, siteDemurrageCents: null }));
    expect(t).toContain("Acme Builders");
    expect(t).toContain(S.noPour(102));
  });

  it("renders every state through PanelState with a message that names the ticket", () => {
    for (const state of ["empty", "loading", "error", "offline"] as const) {
      const html = renderToStaticMarkup(createElement(PanelState, { panel: "tickets", state, message: `TICKET 7: ${state}.` }));
      expect(html).toContain(`data-state="${state}"`);
      expect(text(html)).toContain(`TICKET 7: ${state}.`);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

const COUNTS = {
  statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 },
  validStatusFrames: 0, discards: 0,
};

function snapshotMessage(tickets: Wire[], pours: Wire[], demurrage: Wire[] = []): SnapshotMessage {
  return {
    type: "snapshot", configVersion: 0, fleet: [], inventory: [], alerts: [], tickets, hydration: [], tonnageToday: [], pours, returnedConcrete: [],
    demurrage, counts: COUNTS, volumeSummaryToday: { pouredTenths: 0 },
  };
}

interface Deferred<T> { promise: Promise<T>; resolve(v: T): void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/** An api whose audit replies are held until the test releases them. */
function heldApi() {
  const audits: Deferred<ApiResult<{ audit: Wire[] }>>[] = [];
  const api: TicketDetailApi & { auditCalls: number; historyCalls: number } = {
    auditCalls: 0,
    historyCalls: 0,
    ticketDetail: async () => { api.historyCalls += 1; return ok(HISTORY_BODY as unknown as Wire); },
    volumeAudit: () => {
      api.auditCalls += 1;
      const d = deferred<ApiResult<{ audit: Wire[] }>>();
      audits.push(d);
      return d.promise;
    },
  };
  return { api, audits };
}

describe("TicketDetailFeed: update within 200 ms of a pour message (Req 39.5)", () => {
  function setup() {
    let clock = T0;
    const fleet = new FleetState({ now: () => clock });
    fleet.setConnection("online");
    fleet.applySnapshot(snapshotMessage([TICKET], [POUR], [DEMURRAGE]));
    const held = heldApi();
    const feed = new TicketDetailFeed(102, fleet, held.api, () => clock);
    return { fleet, feed, ...held, advance: (ms: number) => { clock += ms; }, now: () => clock };
  }

  it("reads the history and the audit when it starts, and shows the Pour Record of the snapshot at once", async () => {
    const s = setup();
    expect(s.feed.getState().pour).toEqual(POUR);
    expect(s.feed.getState().siteDemurrageCents).toBe(2500);
    expect(s.feed.getState().history.status).toBe("loading");
    s.feed.start();
    await flush();
    expect(s.feed.getState().history.status).toBe("ready");
    expect(s.api.auditCalls).toBe(1);
    s.audits[0]!.resolve(ok(AUDIT_BODY as unknown as { audit: Wire[] }));
    await flush();
    expect(s.feed.getState().audit.data?.map((e) => e.id)).toEqual([3, 5, 9]);
    s.feed.dispose();
  });

  it("applies a `pour` message to the detail and the list in the same tick, and to the audit before 200 ms pass", async () => {
    const s = setup();
    s.feed.start();
    await flush();
    s.audits[0]!.resolve(ok({ audit: AUDIT_BODY.audit.slice(0, 2) as unknown as Wire[] }));
    await flush();
    expect(s.feed.getState().audit.data).toHaveLength(2);

    s.advance(5_000);
    const sentAt = s.now();
    const corrected = { ...POUR, pouredTenths: 55, returnedTenths: 5, updatedAt: "2025-03-12T13:25:00.000Z" };
    s.fleet.applyMessage({ type: "pour", pour: corrected, ticket: TICKET });

    // The detail and the list both hold the new volume before any clock time has passed.
    expect(s.feed.getState().pour).toEqual(corrected);
    expect(s.feed.getState().appliedAtMs - sentAt).toBeLessThanOrEqual(200);
    const [row] = buildTicketRows(s.fleet.getSnapshot().tickets, s.fleet.getSnapshot().pours, s.fleet.getSnapshot().demurrage);
    expect(row!.pour?.pouredTenths).toBe(55);
    expect(text(renderToStaticMarkup(createElement(TicketDetailView, { state: s.feed.getState(), labels: LABELS, onRetry: () => {} }))))
      .toContain("5.5 m³");

    // The audit is read again at once, and its reply lands inside the 200 ms budget.
    expect(s.api.auditCalls).toBe(2);
    s.advance(120);
    s.audits[1]!.resolve(ok(AUDIT_BODY as unknown as { audit: Wire[] }));
    await flush();
    expect(s.now() - sentAt).toBeLessThanOrEqual(200);
    expect(s.feed.getState().audit.data).toHaveLength(3);
    s.feed.dispose();
  });

  it("does not read again, or change state, for a message about another ticket or truck", async () => {
    const s = setup();
    s.feed.start();
    await flush();
    const before = s.feed.getState();
    s.fleet.applyMessage({ type: "pour", pour: { ...POUR, ticketId: 999 }, ticket: { ...TICKET, ticketId: 999 } });
    expect(s.feed.getState()).toBe(before);
    expect(s.api.auditCalls).toBe(1);
    s.feed.dispose();
  });

  it("reads the history again when the ticket gets a new delivery attempt", async () => {
    const s = setup();
    s.feed.start();
    await flush();
    expect(s.api.historyCalls).toBe(1);
    s.fleet.applyMessage({ type: "ticket", ticket: { ...TICKET, attemptCount: 3 } });
    await flush();
    expect(s.api.historyCalls).toBe(2);
    s.feed.dispose();
  });

  it("drops an audit reply that was overtaken by a newer request", async () => {
    const s = setup();
    s.feed.start();
    await flush();
    s.fleet.applyMessage({ type: "pour", pour: { ...POUR, pouredTenths: 52 }, ticket: TICKET });
    s.fleet.applyMessage({ type: "pour", pour: { ...POUR, pouredTenths: 53 }, ticket: TICKET });
    expect(s.api.auditCalls).toBe(3);
    s.audits[2]!.resolve(ok(AUDIT_BODY as unknown as { audit: Wire[] })); // newest first
    await flush();
    s.audits[1]!.resolve(ok({ audit: [] }));
    s.audits[0]!.resolve(ok({ audit: [] }));
    await flush();
    expect(s.feed.getState().audit.data).toHaveLength(3);
    s.feed.dispose();
  });

  it("keeps the last audit and reports the failure when a newer read fails, and reads again when the connection returns", async () => {
    const s = setup();
    s.feed.start();
    await flush();
    s.audits[0]!.resolve(ok(AUDIT_BODY as unknown as { audit: Wire[] }));
    await flush();
    s.fleet.setConnection("offline");
    expect(s.feed.getState().offline).toBe(true);
    s.fleet.setConnection("online");
    expect(s.api.auditCalls).toBe(2);
    s.audits[1]!.resolve({ ok: false, status: 0, message: "The server could not be reached. Check the network connection, then retry." });
    await flush();
    const audit = s.feed.getState().audit;
    expect(audit.status).toBe("error");
    expect(audit.data).toHaveLength(3);
    s.feed.dispose();
  });

  it("calls the same routes as the server provides", async () => {
    const urls: string[] = [];
    const api = createTicketDetailApi(async (url) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => ({}) };
    });
    await api.ticketDetail(102);
    await api.volumeAudit(102);
    expect(urls).toEqual(["/api/tickets/102", "/api/pours/102/audit"]);
  });
});

describe("opening the volume correction from the detail (Req 38.1, 38.4)", () => {
  function findButton(node: ReactNode, label: string): ReactElement<{ onClick: (e: unknown) => void }> | null {
    if (Array.isArray(node)) {
      for (const n of node) {
        const found = findButton(n, label);
        if (found) return found;
      }
      return null;
    }
    if (!isValidElement(node)) return null;
    const el = node as ReactElement<Record<string, unknown>>;
    if (el.type === Button && el.props.children === label) return el as ReactElement<{ onClick: (e: unknown) => void }>;
    for (const v of Object.values(el.props)) {
      const found = findButton(v as ReactNode, label);
      if (found) return found;
    }
    return null;
  }

  it("the CORRECT VOLUMES button hands the opener to the host, so focus can come back to it", () => {
    const opened: unknown[] = [];
    const tree = TicketDetailView({ state: viewState(), labels: LABELS, onRetry: () => {}, onCorrect: (o) => opened.push(o) });
    const button = findButton(tree, L.correct);
    expect(button).not.toBeNull();
    const opener = { tagName: "BUTTON" };
    button!.props.onClick({ currentTarget: opener });
    expect(opened).toEqual([opener]);
  });

  it("the target it opens resolves the ticket and Pour Record of the snapshot and posts the correction for that ticket", async () => {
    const fleet = new FleetState({ now: () => T0 });
    fleet.applySnapshot(snapshotMessage([TICKET], [POUR]));
    const target = volumeTargetFor(102, "MIX-01");
    expect(target).toEqual({ alertId: "ticket-102", ticketId: 102, callSign: "MIX-01" });
    const subject = resolveVolumeSubject(target, fleet.getSnapshot().tickets, fleet.getSnapshot().pours);
    expect(subject).toEqual({
      ticketId: 102, callSign: "MIX-01", ticketVolumeTenths: 60, pouredTenths: 50, returnedTenths: 10, reasonCode: 1,
    });
    const sent: unknown[] = [];
    const api: VolumeApi = { correctVolume: async (r) => { sent.push(r); return ok({ ...POUR, pouredTenths: 55 }); } };
    const session = new VolumeCorrectionSession(subject!, { toleranceTenths: 5, reasons: config.pour.returnReasons }, api);
    const out = await session.submit({ poured: "5.5", returned: "0.5", reason: "1", dispatcher: "Dee" });
    expect(out.kind).toBe("applied");
    expect(sent).toMatchObject([{ ticketId: 102, newPoured: 5.5, newReturned: 0.5, reasonCode: 1, dispatcher: "Dee" }]);
  });
});

describe("ticket list link and screen registration (Req 31.12, 50.2)", () => {
  const props = (): PanelSlotProps => {
    const fleet = new FleetState({ now: () => T0 });
    fleet.applySnapshot(snapshotMessage([TICKET], [POUR], [DEMURRAGE]));
    return {
      panel: "tickets", client: new SyncClient({ fleet }), snapshot: fleet.getSnapshot(), status: "ready", offline: false,
      lastUpdateMs: T0, nowMs: T0,
    };
  };

  it("the Ticket ID of each list row is a button named `Open ticket N`", () => {
    const html = renderToStaticMarkup(createElement(TicketList, { ...props(), config: { status: "ready", config } }));
    expect(html).toMatch(/<button[^>]*aria-label="Open ticket 102"[^>]*>102<\/button>/);
  });

  it("registers TicketDetail with the module that exists", () => {
    const entry = SCREENS.find((s) => s.id === "TicketDetail");
    expect(entry).toEqual({ id: "TicketDetail", app: "dashboard", module: "src/dashboard/panels/TicketDetail.tsx" });
    expect(existsSync(entry!.module)).toBe(true);
  });
});
