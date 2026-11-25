import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { systemConfig } from "../../config/system-config";
import { formatLocalDateTime, parseLocalDateTime } from "../../src/copy/format";
import { FleetState } from "../../src/dashboard/fleet-state";
import type { PanelSlotProps } from "../../src/dashboard/console/slots";
import { createTicketApi } from "../../src/dashboard/panels/api";
import { SyncClient } from "../../src/dashboard/sync-client";
import { isNewTicketShortcut, onOpenTicketForm, openTicketForm } from "../../src/dashboard/panels/ticket-form-command";
import {
  BATCH_TIME_MESSAGE, emptyFormValues, toTicketInput, updateBody, validateTicketForm, valuesFromRow,
  type TicketFormValues,
} from "../../src/dashboard/panels/ticket-form-model";
import { parseTicketConfig, readyMixCallSigns, reasonLabels, type TicketConfig } from "../../src/dashboard/panels/ticket-config";
import {
  buildTicketRows, legalActions, sortByBatchTimeDesc, undeliveredRows, type TicketRowAction,
} from "../../src/dashboard/panels/ticket-model";
import { TicketFormBody } from "../../src/dashboard/panels/TicketForm";
import { TicketList } from "../../src/dashboard/panels/TicketList";
import type { TicketStatus } from "../../src/server/db/agent-repo";
import type { SnapshotMessage } from "../../src/server/sync/messages";
import * as service from "../../src/server/tickets/ticket-service";
import * as transitions from "../../src/server/tickets/ticket-transitions";
import { validateTicketInput, type TicketInput } from "../../src/server/tickets/ticket-validation";

const resolved = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!resolved.valid) throw new Error("default config invalid");
const serverCfg = resolved.config;
// The body of `GET /api/config` has these members with the same shape as the resolved configuration.
const config = parseTicketConfig(JSON.parse(JSON.stringify({
  callSigns: serverCfg.callSigns, vehicleClasses: serverCfg.vehicleClasses, tickets: serverCfg.tickets, pour: serverCfg.pour,
})))!;

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;|\u00A0/g, " ").replace(/\s+/g, " ");

describe("ticket form validation mirrors the server (Req 31.2)", () => {
  const baseValues: TicketFormValues = {
    ticketId: "", callSign: "MIX-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: "10.5", siteLon: "-61.4",
    mixDesign: "M25", volume: "6.0", batchTime: "2025-01-01 04:30", notes: "Gate B", batchingPlant: "",
  };
  const baseInput: TicketInput = {
    callSign: "MIX-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
    mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B",
  };

  // The cases of tests/server/ticket-service.test.ts, as the server input and as what a dispatcher types.
  const cases: [Partial<TicketInput>, Partial<TicketFormValues>, string][] = [
    [{ ticketId: 0 }, { ticketId: "0" }, "ticketId"],
    [{ ticketId: 4294967296 }, { ticketId: "4294967296" }, "ticketId"],
    [{ ticketId: 1.5 }, { ticketId: "1.5" }, "ticketId"],
    [{ callSign: "DUMP-01" }, { callSign: "DUMP-01" }, "callSign"],
    [{ callSign: "NOPE" }, { callSign: "NOPE" }, "callSign"],
    [{ customer: "" }, { customer: "" }, "customer"],
    [{ customer: "é".repeat(33) }, { customer: "é".repeat(33) }, "customer"],
    [{ jobSite: "  " }, { jobSite: "  " }, "jobSite"],
    [{ jobSite: "x".repeat(65) }, { jobSite: "x".repeat(65) }, "jobSite"],
    [{ siteLat: 90.1 }, { siteLat: "90.1" }, "siteLat"],
    [{ siteLon: -180.1 }, { siteLon: "-180.1" }, "siteLon"],
    [{ siteLat: Number.NaN }, { siteLat: "north" }, "siteLat"],
    [{ mixDesign: "" }, { mixDesign: "" }, "mixDesign"],
    [{ mixDesign: "x".repeat(17) }, { mixDesign: "x".repeat(17) }, "mixDesign"],
    [{ mixDesign: "M2é" }, { mixDesign: "M2é" }, "mixDesign"],
    [{ volumeM3: 0 }, { volume: "0" }, "volumeM3"],
    [{ volumeM3: 6.05 }, { volume: "6.05" }, "volumeM3"],
    [{ volumeM3: 12.1 }, { volume: "12.1" }, "volumeM3"],
    [{ batchTime: "not a time" }, { batchTime: "not a time" }, "batchTime"],
    [{ batchTime: "2025-01-01T08:30:00" }, { batchTime: "2025-02-30 08:30" }, "batchTime"],
    [{ notes: "n".repeat(121) }, { notes: "n".repeat(121) }, "notes"],
    [{ batchingPlant: "BLOCK_PLANT" }, { batchingPlant: "BLOCK_PLANT" }, "batchingPlant"],
    [{ batchingPlant: "CONCRETE_PLANT_6" }, { batchingPlant: "CONCRETE_PLANT_6" }, "batchingPlant"],
  ];

  it.each(cases)("rejects %j on the same field as the server, with the server's message", (serverPatch, formPatch, field) => {
    const server = validateTicketInput({ ...baseInput, ...serverPatch }, serverCfg);
    const form = validateTicketForm({ ...baseValues, ...formPatch }, config);
    expect(server.ok).toBe(false);
    expect(form.ok).toBe(false);
    if (server.ok || form.ok) return;
    expect(server.field).toBe(field);
    expect(form.field).toBe(field);
    // The batch time field reads Port of Spain time, so only its unreadable-text message differs.
    expect(form.message).toBe(field === "batchTime" ? BATCH_TIME_MESSAGE : server.message);
  });

  it("accepts a valid ticket and the boundaries the server accepts", () => {
    const ok = validateTicketForm({ ...baseValues, batchingPlant: "CONCRETE_PLANT_5" }, config);
    expect(ok.ok && ok.input).toMatchObject({ ticketId: null, volumeM3: 6, batchTime: "2025-01-01T08:30:00.000Z", batchingPlant: "CONCRETE_PLANT_5" });
    for (const patch of [
      { ticketId: "1" }, { ticketId: "4294967295" }, { volume: "12" }, { volume: "0.1" },
      { customer: "x".repeat(64), mixDesign: "x".repeat(16), notes: "n".repeat(serverCfg.tickets.notesMaxBytes) },
    ] as Partial<TicketFormValues>[]) {
      expect(validateTicketForm({ ...baseValues, ...patch }, config).ok, JSON.stringify(patch).slice(0, 40)).toBe(true);
    }
  });

  it("reports only the first failing rule, in form order", () => {
    const r = validateTicketForm({ ...baseValues, customer: "", volume: "0", notes: "n".repeat(500) }, config);
    expect(!r.ok && r.field).toBe("customer");
  });

  it("states object, condition and action in the message", () => {
    const r = validateTicketForm({ ...baseValues, volume: "13" }, config);
    expect(!r.ok && r.message).toBe("Volume is above the maximum of 12.0 m³. Enter a smaller volume or split the ticket.");
  });

  it("ignores the Ticket ID of an edit, as the server does, and drops it from the body", () => {
    const edit = validateTicketForm({ ...baseValues, ticketId: "abc" }, config, true);
    expect(edit.ok).toBe(true);
    expect(validateTicketForm({ ...baseValues, ticketId: "abc" }, config, false).ok).toBe(false);
    expect(edit.ok && "ticketId" in updateBody(edit.input)).toBe(false);
  });

  it("reads the batch time in Port of Spain time and converts it to UTC", () => {
    expect(parseLocalDateTime("2025-01-01 08:30")).toBe("2025-01-01T12:30:00.000Z");
    expect(parseLocalDateTime("2025-01-01T23:59")).toBe("2025-01-02T03:59:00.000Z");
    for (const bad of ["", "2025-01-01", "2025-13-01 08:30", "2025-02-30 08:30", "2025-01-01 24:00", "08:30"]) {
      expect(parseLocalDateTime(bad), bad).toBeNull();
    }
    const ms = Date.parse("2025-03-12T18:32:00.000Z");
    expect(formatLocalDateTime(ms)).toBe("2025-03-12 14:32");
    expect(parseLocalDateTime(formatLocalDateTime(ms))).toBe(new Date(ms).toISOString());
    expect(toTicketInput(baseValues).input.ticketId).toBeNull();
  });

  it("fills a new form with the current time and an edit form with the stored ticket", () => {
    expect(emptyFormValues(Date.parse("2025-03-12T18:32:07.000Z")).batchTime).toBe("2025-03-12 14:32");
    const [row] = buildTicketRows([ticket({ ticketId: 7, volumeTenths: 65, batchingPlant: "CONCRETE_PLANT_2" })], [], []);
    expect(valuesFromRow(row)).toMatchObject({ ticketId: "7", volume: "6.5", batchingPlant: "CONCRETE_PLANT_2", batchTime: "2025-03-12 04:00" });
  });

  it("lists only provisioned ready-mix call signs", () => {
    const list = readyMixCallSigns(config);
    expect(list).toContain("MIX-01");
    expect(list).not.toContain("DUMP-01");
  });

  it("shares the validation and transition rules with the server", () => {
    expect(service.transitionTicket).toBe(transitions.transitionTicket);
    expect(service.TICKET_TRANSITIONS).toBe(transitions.TICKET_TRANSITIONS);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

const T0 = Date.parse("2025-03-12T18:32:07.000Z"); // 14:32:07 in Port of Spain

function ticket(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ticketId: 1, revision: 1, callSign: "MIX-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
    mixDesign: "M25", volumeTenths: 60, batchTime: "2025-03-12T08:00:00.000Z", batchingPlant: null, notes: "",
    ticketStatus: "SENT", deliveryState: "DELIVERED", attemptCount: 1, lastAttempt: null, ...over,
  };
}

describe("legal ticket actions (Req 31.7-31.11, 31.14)", () => {
  const ALL: TicketStatus[] = ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING", "COMPLETED", "CANCELLED"];
  const expected: Record<Exclude<TicketRowAction, "resend">, TicketStatus[]> = {
    edit: ["CREATED", "SENT", "ACKNOWLEDGED"],
    arrived: ["SENT", "ACKNOWLEDGED"],
    // A ticket that is already COMPLETED is a no-op on the server, so the list does not offer it.
    complete: ["SENT", "ACKNOWLEDGED", "ARRIVED_POURING"],
    cancel: ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"],
  };

  it.each(Object.keys(expected) as (keyof typeof expected)[])("offers %s only from its legal statuses", (action) => {
    for (const status of ALL) {
      const offered = legalActions({ ticketId: 1, revision: 1, status, delivery: "DELIVERED" }).includes(action);
      expect(offered, `${action} from ${status}`).toBe(expected[action].includes(status));
    }
  });

  it("offers nothing to change at revision 255 and nothing for a completed or cancelled ticket", () => {
    expect(legalActions({ ticketId: 1, revision: 255, status: "SENT", delivery: "DELIVERED" })).toEqual([]);
    for (const status of ["COMPLETED", "CANCELLED"] as const) {
      expect(legalActions({ ticketId: 1, revision: 1, status, delivery: "DELIVERED" })).toEqual([]);
    }
  });

  it("offers resend for an UNDELIVERED ticket only", () => {
    for (const delivery of ["PENDING", "DELIVERED"] as const) {
      expect(legalActions({ ticketId: 1, revision: 1, status: "SENT", delivery })).not.toContain("resend");
    }
    expect(legalActions({ ticketId: 1, revision: 1, status: "SENT", delivery: "UNDELIVERED" })[0]).toBe("resend");
  });

  it("agrees with the server transition rules for every status", () => {
    for (const status of ALL) {
      const cur = { ticketId: 1, ticketStatus: status, revision: 1 };
      const actions = legalActions({ ticketId: 1, revision: 1, status, delivery: "DELIVERED" });
      expect(actions.includes("edit")).toBe(transitions.transitionTicket(cur, "update").ok);
      expect(actions.includes("arrived")).toBe(transitions.transitionTicket(cur, "arrived").ok);
      expect(actions.includes("cancel")).toBe(transitions.transitionTicket(cur, "cancel").ok);
    }
  });
});

const POURED = ticket({ ticketId: 102, ticketStatus: "ACKNOWLEDGED", batchTime: "2025-03-12T09:00:00.000Z", lastAttempt: { transport: "INTERNET", startedAt: "2025-03-12T09:01:05.000Z", result: "PUSHED" } });
const pour = {
  ticketId: 102, orderedTenths: 60, pouredTenths: 50, returnedTenths: 10, reasonCode: 1, onSiteWaitSec: 2400, pourDurationSec: 1805, corrected: true,
};
const TICKETS = [
  ticket({ ticketId: 101, batchTime: "2025-03-12T08:00:00.000Z" }),
  POURED,
  ticket({ ticketId: 103, batchTime: "2025-03-12T10:00:00.000Z", deliveryState: "UNDELIVERED", attemptCount: 5, lastAttempt: { transport: "VHF", startedAt: "2025-03-12T10:20:00.000Z", result: "TIMEOUT" } }),
  ticket({ ticketId: 104, batchTime: "2025-03-12T07:00:00.000Z", ticketStatus: "COMPLETED" }),
  ticket({ ticketId: 105, batchTime: "2025-03-12T06:00:00.000Z", ticketStatus: "CANCELLED", deliveryState: "PENDING" }),
];
const REASONS = reasonLabels({ ...config, pour: { returnReasons: [{ code: 1, name: "CUSTOMER_REFUSED", label: "Customer refused" }] } } satisfies TicketConfig);
const DEMURRAGE = [{ ticketId: 102, chargeCents: 2500 }, { ticketId: null, chargeCents: 900, id: 4 }];

describe("ticket list model (Req 31.12, 31.13, 36.15, 39.4, 39.6)", () => {
  const rows = buildTicketRows(TICKETS, [pour], DEMURRAGE, REASONS);
  const by = (id: number) => rows.find((r) => r.ticketId === id)!;

  it("sorts by batch time, newest first", () => {
    expect(sortByBatchTimeDesc(rows).map((r) => r.ticketId)).toEqual([103, 102, 101, 104, 105]);
  });

  it("breaks a batch time tie by Ticket ID, newest first", () => {
    const tied = buildTicketRows([ticket({ ticketId: 1 }), ticket({ ticketId: 3 }), ticket({ ticketId: 2 })], [], []);
    expect(sortByBatchTimeDesc(tied).map((r) => r.ticketId)).toEqual([3, 2, 1]);
  });

  it("carries the Pour Record columns of a ticket that has one, and none for the others", () => {
    expect(by(102).pour).toEqual({
      orderedTenths: 60, pouredTenths: 50, returnedTenths: 10, reason: "Customer refused", onSiteWaitSec: 2400,
      pourDurationSec: 1805, corrected: true,
    });
    expect(by(102).siteDemurrageCents).toBe(2500);
    expect(by(101).pour).toBeNull();
    expect(by(101).siteDemurrageCents).toBeNull();
  });

  it("names an unconfigured Return Reason by its code", () => {
    const [r] = buildTicketRows([POURED], [{ ...pour, reasonCode: 9 }], [], REASONS);
    expect(r.pour?.reason).toBe("Code 9");
  });

  it("carries the latest delivery attempt with its Transport and time", () => {
    expect(by(102).lastAttempt).toEqual({ transport: "INTERNET", atMs: Date.parse("2025-03-12T09:01:05.000Z") });
    expect(by(103).lastAttempt?.transport).toBe("VHF");
    expect(by(101).lastAttempt).toBeNull();
    expect(by(103).attempts).toBe(5);
  });

  it("lists UNDELIVERED tickets that are not cancelled", () => {
    expect(undeliveredRows(rows).map((r) => r.ticketId)).toEqual([103]);
  });

  it("skips a malformed ticket", () => {
    expect(buildTicketRows([{ ticketId: "x" }, ticket({ ticketStatus: "BOGUS" })], [], [])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

const COUNTS = {
  statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 },
  validStatusFrames: 0, discards: 0,
};

function snapshot(tickets: Record<string, unknown>[], pours: Record<string, unknown>[] = []): SnapshotMessage {
  return {
    type: "snapshot", fleet: [], inventory: [], alerts: [], tickets, hydration: [], tonnageToday: [], pours, returnedConcrete: [],
    demurrage: DEMURRAGE, counts: COUNTS, volumeSummaryToday: { pouredTenths: 0 },
  };
}

function listProps(over: Partial<PanelSlotProps> & { snap?: SnapshotMessage | null } = {}): PanelSlotProps & { config: { status: "ready"; config: TicketConfig } } {
  const fleet = new FleetState({ now: () => T0 });
  if (over.snap !== null) fleet.applySnapshot(over.snap ?? snapshot(TICKETS, [pour]));
  const { snap: _snap, ...rest } = over;
  void _snap;
  return {
    panel: "tickets", client: new SyncClient({ fleet }), snapshot: fleet.getSnapshot(), status: "ready", offline: false,
    lastUpdateMs: T0, nowMs: T0,
    config: { status: "ready", config: { ...config, pour: { returnReasons: [{ code: 1, name: "CUSTOMER_REFUSED", label: "Customer refused" }] } } },
    ...rest,
  };
}

const list = (over?: Parameters<typeof listProps>[0]) => renderToStaticMarkup(createElement(TicketList, listProps(over)));

describe("TicketList markup (Req 31.12, 31.13, 43.6, 46.4, 46.9)", () => {
  const html = list();

  it("shows the Req 31 criterion 12 columns and the Pour Record columns", () => {
    for (const h of [
      "TICKET", "CALL SIGN", "CUSTOMER", "JOB SITE", "MIX", "VOLUME", "BATCH TIME", "REV", "STATUS", "DELIVERY", "ATTEMPTS", "LAST ATTEMPT",
      "ORDERED", "POURED", "RETURNED", "RETURN REASON", "ON-SITE WAIT", "POUR TIME", "SITE DEMURRAGE", "CORRECTED", "ACTIONS",
    ]) {
      expect(html, h).toMatch(new RegExp(`role="columnheader"[^>]*>(?:(?!</div>).)*>${h}<`, "s"));
    }
  });

  it("shows the Pour Record values in m³ to one decimal, the reason, waits, charge and the corrected indicator", () => {
    const t = text(html);
    expect(t).toContain("6.0 m³");
    expect(t).toContain("5.0 m³");
    expect(t).toContain("1.0 m³");
    expect(t).toContain("Customer refused");
    expect(t).toContain("40 min"); // On-Site Wait 2400 s
    expect(t).toContain("30 min 5 s"); // Pour Duration 1805 s
    expect(t).toContain("TTD 25.00");
    expect(t).toContain("CORRECTED");
    expect(html).toContain('d="'); // the corrected indicator carries an icon as well as the word
  });

  it("shows batch time and the latest attempt in 24-hour Port of Spain time", () => {
    const t = text(html);
    expect(t).toContain("2025-03-12 06:00"); // 10:00Z
    expect(t).toContain("INTERNET 05:01:05"); // 09:01:05Z
    expect(t).toContain("VHF 06:20:00");
    expect(t).not.toMatch(/\b(AM|PM)\b/);
  });

  it("orders the rows by batch time descending by default and marks the column sorted", () => {
    const ids = [...html.matchAll(/data-index="\d+"[^>]*>\s*<div role="gridcell"[^>]*><button[^>]*>(\d+)<\/button>/g)].map((m) => Number(m[1]));
    expect(ids).toEqual([103, 102, 101, 104, 105]);
    expect(html).toMatch(/aria-sort="descending"/);
  });

  it("right-aligns number columns and shows their unit", () => {
    expect(html).toMatch(/role="columnheader"[^>]*data-kind="number"/);
    expect(html).toMatch(/data-kind="number"[^>]*>(?:(?!<\/div>).)*6\.0(?:(?!<\/div>).)*m³/s);
  });

  it("shows the delivery state with its icon and label", () => {
    const t = text(html);
    expect(t).toContain("Undelivered");
    expect(t).toContain("Delivered");
    expect(t).toContain("Pending");
    expect(html).toContain("data-tone=\"delivery-undelivered\"");
  });

  it("shows the UNDELIVERED alert with its ticket, call sign and a resend control", () => {
    const t = text(html);
    expect(t).toContain("UNDELIVERED 103 MIX-01. Ticket 103 is undelivered after 5 attempts. Resend the ticket or call the driver.");
    expect(html).toContain('aria-label="Undelivered tickets"');
    expect(html).toContain('aria-label="Resend ticket 103"');
    expect(html).not.toContain('aria-label="Resend ticket 101"');
    expect(html).not.toContain('aria-label="Resend ticket 105"');
  });

  it("offers an actions menu only on rows that have a legal action", () => {
    for (const id of [101, 102, 103]) expect(html).toContain(`aria-label="Actions for ticket ${id}"`);
    for (const id of [104, 105]) expect(html).not.toContain(`aria-label="Actions for ticket ${id}"`);
  });

  it("has a NEW TICKET control that names its shortcut", () => {
    expect(html).toContain('aria-keyshortcuts="N"');
    expect(text(html)).toContain("NEW TICKET");
  });

  it("scrolls sideways inside its own frame", () => {
    expect(html).toContain('data-wide="tickets"');
  });

  it("renders the empty, loading, error and offline states through PanelState", () => {
    const states = (over: Parameters<typeof listProps>[0]) => text(list(over));
    expect(states({ snap: snapshot([]) })).toContain("TICKETS: no open tickets. Press N to create one.");
    expect(states({ snap: null, status: "loading", lastUpdateMs: null })).toContain("TICKETS: loading the ticket list.");
    expect(states({ snap: null, status: "error", lastUpdateMs: null })).toContain("TICKETS: the ticket list could not be read. Retry in 5 s.");
    expect(states({ snap: snapshot([]), offline: true })).toContain("TICKETS: no connection to the server. Showing data from 14:32:07.");
    // The new-ticket control stays available in every state, because `N` and the empty message both offer it.
    expect(list({ snap: snapshot([]) })).toContain("NEW TICKET");
  });
});

describe("TicketFormBody markup (Req 31.1)", () => {
  const api = createTicketApi(async () => ({ ok: true, status: 201, json: async () => ({}) }));
  const body = (over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(TicketFormBody, {
    editing: null, config: { status: "ready", config }, api, nowMs: T0, onSaved: () => undefined, onClose: () => undefined, ...over,
  } as never));

  it("has every Req 31.1 field, with units and the optional Batching Plant", () => {
    const t = text(body());
    for (const label of [
      "Ticket ID", "Call sign", "Customer", "Job site", "Site latitude", "Site longitude", "Mix design", "Volume", "Batch time",
      "Notes", "Batching plant",
    ]) expect(t, label).toContain(label);
    expect(t).toContain("Leave blank to assign the next ID.");
    expect(t).toContain("m³");
    expect(t).toContain("CREATE TICKET");
    expect(body()).toContain('value="2025-03-12 14:32"');
  });

  it("builds its fields on Field, TextInput, NumberInput and Select", () => {
    const html = body();
    expect(html).toContain('role="combobox"'); // Select (call sign and batching plant)
    expect((html.match(/role="combobox"/g) ?? []).length).toBe(2);
    expect(html).toContain('inputMode="decimal"'); // NumberInput
    expect((html.match(/<label/g) ?? []).length).toBe(11);
  });

  it("edits a stored ticket: the Ticket ID is fixed and the button saves", () => {
    const [row] = buildTicketRows([ticket({ ticketId: 7, revision: 3 })], [], []);
    const html = body({ editing: row });
    expect(html).toMatch(/name="ticketId"[^>]*disabled=""|disabled=""[^>]*name="ticketId"/);
    expect(html).toContain('value="7"');
    expect(text(html)).toContain("SAVE CHANGES");
  });

  it("shows the loading and error states of the configuration, with RETRY on error", () => {
    expect(text(body({ config: { status: "loading" } }))).toContain("Loading the call signs and ticket limits.");
    const err = body({ config: { status: "error" }, onRetryConfig: () => undefined });
    expect(text(err)).toContain("The call signs and ticket limits could not be read. Check the connection, then retry.");
    expect(err).toContain(">RETRY<");
    expect(err).toContain('role="alert"');
  });
});

describe("ticket REST calls (task 14.5 routes)", () => {
  function recorder() {
    const calls: { url: string; method?: string; body?: unknown }[] = [];
    const api = createTicketApi(async (url, init) => {
      calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(init.body) : undefined });
      return { ok: true, status: 200, json: async () => ({ ticketId: 5 }) };
    });
    return { api, calls };
  }

  it("uses the create, update, cancel, resend and status routes", async () => {
    const { api, calls } = recorder();
    const input: TicketInput = {
      callSign: "MIX-01", customer: "A", jobSite: "B", siteLat: 1, siteLon: 2, mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00.000Z",
    };
    await api.createTicket(input);
    await api.updateTicket(5, updateBody(input));
    await api.cancelTicket(5);
    await api.resendTicket(5);
    await api.setTicketStatus(5, "ARRIVED/POURING");
    await api.setTicketStatus(5, "COMPLETED");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST /api/tickets", "PUT /api/tickets/5", "POST /api/tickets/5/cancel", "POST /api/tickets/5/resend",
      "PATCH /api/tickets/5/status", "PATCH /api/tickets/5/status",
    ]);
    expect(calls[0].body).toMatchObject({ callSign: "MIX-01", volumeM3: 6 });
    expect(calls[1].body).not.toHaveProperty("ticketId");
    expect(calls[4].body).toEqual({ status: "ARRIVED/POURING" });
    expect(calls[5].body).toEqual({ status: "COMPLETED" });
  });

  it("returns the server message and field of a rejected ticket, and reports an unreachable server", async () => {
    const rejected = createTicketApi(async () => ({
      ok: false, status: 400, json: async () => ({ error: "Volume is not greater than 0.0 m³. Enter a volume in steps of 0.1 m³.", field: "volumeM3" }),
    }));
    expect(await rejected.createTicket({} as TicketInput)).toMatchObject({ ok: false, status: 400, field: "volumeM3" });
    const down = createTicketApi(async () => { throw new Error("offline"); });
    expect(await down.resendTicket(5)).toMatchObject({ ok: false, status: 0 });
  });
});

describe("new-ticket shortcut (Req 46.8, 49.2)", () => {
  const key = (over: Partial<Parameters<typeof isNewTicketShortcut>[0]> = {}) =>
    isNewTicketShortcut({ key: "n", ctrlKey: false, metaKey: false, altKey: false, ...over });

  it("opens on N and not while typing, with a modifier or with a dialog open", () => {
    expect(key()).toBe(true);
    expect(key({ key: "N" })).toBe(true);
    expect(key({ key: "m" })).toBe(false);
    for (const targetTag of ["INPUT", "SELECT", "TEXTAREA"]) expect(key({ targetTag }), targetTag).toBe(false);
    expect(key({ targetEditable: true })).toBe(false);
    expect(key({ ctrlKey: true })).toBe(false);
    expect(key({ metaKey: true })).toBe(false);
    expect(key({ altKey: true })).toBe(false);
    expect(key({ dialogOpen: true })).toBe(false);
  });

  it("exposes openTicketForm() for the global handler: false with no panel, otherwise it calls the panel", () => {
    expect(openTicketForm()).toBe(false);
    let opened = 0;
    const off = onOpenTicketForm(() => { opened++; });
    expect(openTicketForm()).toBe(true);
    expect(opened).toBe(1);
    off();
    expect(openTicketForm()).toBe(false);
  });
});

describe("ticket config (Req 13.13, 31.2)", () => {
  it("reads the parts tickets use and rejects a body without them", () => {
    expect(config.tickets.maxVolumeM3).toBe(serverCfg.tickets.maxVolumeM3);
    expect(config.pour.returnReasons.length).toBeGreaterThan(0);
    expect(parseTicketConfig({})).toBeNull();
    expect(parseTicketConfig({ callSigns: {}, vehicleClasses: {}, tickets: { maxVolumeM3: "12" } })).toBeNull();
  });
});
