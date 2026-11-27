import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { boundsMessage, DEFAULT_MAP_BOUNDS } from "../../config/map-bounds";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { parseTicketConfig } from "../../src/dashboard/panels/ticket-config";
import { validateTicketForm, type TicketFormValues } from "../../src/dashboard/panels/ticket-form-model";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { TicketService } from "../../src/server/tickets/ticket-service";
import { validateTicketInput, type TicketInput } from "../../src/server/tickets/ticket-validation";

const resolved = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!resolved.valid) throw new Error("default config invalid");
const cfg = resolved.config;
const B = DEFAULT_MAP_BOUNDS;
const NOW = new Date("2025-01-01T10:00:00.000Z");

const input = (o: Partial<TicketInput> = {}): TicketInput => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B", ...o,
});
const values = (o: Partial<TicketFormValues> = {}): TicketFormValues => ({
  ticketId: "", callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: "10.5", siteLon: "-61.4",
  mixDesign: "M25", volume: "6.0", batchTime: "2025-01-01 04:30", notes: "Gate B", batchingPlant: "", ...o,
});
const formConfig = parseTicketConfig(JSON.parse(JSON.stringify({
  callSigns: cfg.callSigns, vehicleClasses: cfg.vehicleClasses, tickets: cfg.tickets, pour: cfg.pour, map: cfg.map,
})))!;

describe("Map Bounds messages on ticket coordinates (Req 20.1, 20.3)", () => {
  it("rejects a latitude outside the bounds with the field, the range in degrees and the action", () => {
    const r = validateTicketInput(input({ siteLat: 11 }), cfg);
    expect(r).toMatchObject({ ok: false, status: 400, field: "siteLat" });
    expect(!r.ok && r.message).toBe("Latitude is outside the map bounds. Enter a latitude from 10.03 to 10.85 degrees.");
    expect(!r.ok && r.message).toBe(boundsMessage("latitude", B));
  });

  it("rejects a longitude outside the bounds on siteLon", () => {
    const r = validateTicketInput(input({ siteLon: -62 }), cfg);
    expect(r).toMatchObject({ ok: false, field: "siteLon" });
    expect(!r.ok && r.message).toBe("Longitude is outside the map bounds. Enter a longitude from -61.95 to -60.89 degrees.");
  });

  it("names only the failed rule: a swapped pair reports the latitude alone", () => {
    const r = validateTicketInput(input({ siteLat: -61.4, siteLon: 10.5 }), cfg);
    expect(r).toMatchObject({ ok: false, field: "siteLat" });
    expect(!r.ok && r.message).not.toMatch(/longitude/i);
  });

  it("applies the -90/90 and -180/180 range checks first, with their own messages", () => {
    const lat = validateTicketInput(input({ siteLat: 95 }), cfg);
    expect(!lat.ok && lat.message).toBe("Site latitude is outside -90 to 90. Enter a latitude in degrees.");
    const lon = validateTicketInput(input({ siteLon: 190 }), cfg);
    expect(!lon.ok && lon.message).toBe("Site longitude is outside -180 to 180. Enter a longitude in degrees.");
  });

  it("accepts the exact edges of the bounds", () => {
    expect(validateTicketInput(input({ siteLat: B.south, siteLon: B.west }), cfg).ok).toBe(true);
    expect(validateTicketInput(input({ siteLat: B.north, siteLon: B.east }), cfg).ok).toBe(true);
  });

  it("states the active bounds, not the defaults", () => {
    const wide = { ...cfg, map: { bounds: { west: -62, south: 9, east: -60, north: 11 } } };
    expect(validateTicketInput(input({ siteLat: 9.5 }), wide).ok).toBe(true);
    const r = validateTicketInput(input({ siteLat: 12 }), wide);
    expect(!r.ok && r.message).toContain("from 9 to 11 degrees");
  });
});

describe("Ticket form uses the same rule (Req 20.3, 20.4)", () => {
  it("gives the server's message and field for a coordinate outside the bounds", () => {
    const server = validateTicketInput(input({ siteLat: 11 }), cfg);
    const form = validateTicketForm(values({ siteLat: "11" }), formConfig);
    expect(form.ok).toBe(false);
    expect(server.ok).toBe(false);
    if (form.ok || server.ok) return;
    expect(form.field).toBe("siteLat");
    expect(form.message).toBe(server.message);
  });

  it("reports the latitude first, so the first invalid field takes focus, when both coordinates fail", () => {
    const form = validateTicketForm(values({ siteLat: "12", siteLon: "-70" }), formConfig);
    expect(!form.ok && form.field).toBe("siteLat");
  });

  it("accepts 6 decimal places in both coordinate fields", () => {
    const form = validateTicketForm(values({ siteLat: "10.123456", siteLon: "-61.123456" }), formConfig);
    expect(form.ok && form.input).toMatchObject({ siteLat: 10.123456, siteLon: -61.123456 });
  });

  it("skips the bounds check on an edit that keeps the stored coordinates, and checks it once one changes", () => {
    const stored = { siteLat: 12, siteLon: -70 };
    const same = validateTicketForm(values({ siteLat: "12", siteLon: "-70", customer: "New" }), formConfig, true, stored);
    expect(same.ok).toBe(true);
    const moved = validateTicketForm(values({ siteLat: "12.5", siteLon: "-70" }), formConfig, true, stored);
    expect(!moved.ok && moved.field).toBe("siteLat");
    const created = validateTicketForm(values({ siteLat: "12", siteLon: "-70" }), formConfig, false, stored);
    expect(created.ok).toBe(false);
  });

  it("rejects a config body without Map Bounds", () => {
    expect(parseTicketConfig({ callSigns: {}, vehicleClasses: {}, tickets: { maxVolumeM3: 12, notesMaxBytes: 120, fragmentSizeBytes: 100 } })).toBeNull();
  });
});

describe("Map Bounds change leaves stored tickets unchanged (Req 20.2, 20.5)", () => {
  it("keeps the stored ticket after the bounds shrink, and still edits it without moving the site", async () => {
    let active = cfg;
    const svc = new TicketService({ repo: new InMemoryRepo(), config: { get: () => active }, now: () => NOW });
    const created = await svc.create(input());
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const before = await svc.list();

    active = { ...cfg, map: { bounds: { west: -61.0, south: 10.6, east: -60.9, north: 10.7 } } };
    expect(await svc.list()).toEqual(before);

    const edited = await svc.update(created.value.ticketId, input({ customer: "Renamed" }));
    expect(edited.ok).toBe(true);
    const moved = await svc.update(created.value.ticketId, input({ siteLat: 10.55 }));
    expect(moved).toMatchObject({ ok: false, status: 400, field: "siteLat" });
    const newTicket = await svc.create(input());
    expect(newTicket).toMatchObject({ ok: false, status: 400, field: "siteLat" });
  });
});
