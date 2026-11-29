import { describe, expect, it } from "vitest";
import {
  ALERT_TYPE_NAMES, AlertStore, alertAnnouncement, alertTypeLabel, formatAlertAge, hasOpenAction, orderAlerts, severityOf,
} from "../../src/ui/alerts/severity";
import { SHORTCUTS, shouldIgnoreShortcut } from "../../src/ui/alerts/shortcuts";

describe("severityOf (Req 46.6)", () => {
  it("maps the types of design.md", () => {
    for (const t of ["UNDELIVERED", "NO_CONTACT", "HYDRATION_EXPIRY"] as const) expect(severityOf(t)).toBe("critical");
    for (const t of ["HYDRATION_WARNING", "LOW_STOCK", "TONNAGE_REVIEW", "VOLUME_REVIEW", "NO_TX_STATION", "DUMP_UNROUTED"] as const) {
      expect(severityOf(t)).toBe("warning");
    }
    expect(ALERT_TYPE_NAMES).toHaveLength(9);
  });

  it("names the types Haul Review and Unrouted Dump on screen and keeps the other names (haul-cubic-yards Req 10.3, 12.5)", () => {
    expect(alertTypeLabel("TONNAGE_REVIEW")).toBe("HAUL REVIEW");
    expect(alertTypeLabel("DUMP_UNROUTED")).toBe("UNROUTED DUMP");
    expect(alertTypeLabel("VOLUME_REVIEW")).toBe("VOLUME REVIEW");
    expect(alertTypeLabel("NO_TX_STATION")).toBe("NO TX STATION");
  });

  it("offers OPEN only for Tonnage Review and Volume Review", () => {
    expect(ALERT_TYPE_NAMES.filter(hasOpenAction)).toEqual(["TONNAGE_REVIEW", "VOLUME_REVIEW"]);
  });
});

describe("orderAlerts and AlertStore (Req 46.6, 46.7)", () => {
  it("orders by severity then older first", () => {
    const out = orderAlerts([
      { id: "a", type: "LOW_STOCK", createdMs: 1 },
      { id: "b", type: "NO_CONTACT", createdMs: 9 },
      { id: "c", type: "UNDELIVERED", createdMs: 5 },
    ]);
    expect(out.map((x) => x.id)).toEqual(["c", "b", "a"]);
  });

  it("keeps an alert until it is acknowledged or resolved", () => {
    const s = new AlertStore();
    s.upsert({ id: "1", type: "LOW_STOCK", createdMs: 1, subject: "QUARRY_1", detail: "d" });
    s.upsert({ id: "2", type: "UNDELIVERED", createdMs: 2, subject: "Ticket 7", detail: "d" });
    s.upsert({ id: "1", type: "LOW_STOCK", createdMs: 1, subject: "QUARRY_1", detail: "d2" });
    expect(s.getSnapshot().active.map((a) => a.id)).toEqual(["2", "1"]);
    s.acknowledge("2", 100);
    expect(s.getSnapshot().active.map((a) => a.id)).toEqual(["1"]);
    expect(s.getSnapshot().acknowledged[0]).toMatchObject({ id: "2", acknowledgedMs: 100 });
    s.upsert({ id: "2", type: "UNDELIVERED", createdMs: 2, subject: "Ticket 7", detail: "again" });
    expect(s.getSnapshot().acknowledged).toHaveLength(1);
    s.resolve("1");
    s.resolve("2");
    expect(s.getSnapshot()).toEqual({ active: [], acknowledged: [] });
  });
});

describe("alert text and shortcuts", () => {
  it("formats age and announcement", () => {
    expect(formatAlertAge(0, 4 * 60_000 + 5)).toBe("4 min");
    expect(formatAlertAge(0, 65 * 60_000)).toBe("1 h 05 min");
    expect(alertAnnouncement({ type: "UNDELIVERED", subject: "10482", detail: "Ticket 10482 is undelivered after 5 attempts." }))
      .toMatch(/^Critical: UNDELIVERED 10482\./);
  });

  it("lists the shortcut table and ignores keys in fields and dialogs", () => {
    expect(SHORTCUTS.map((s) => s.keys)).toContain("?");
    expect(shouldIgnoreShortcut({ tagName: "INPUT" })).toBe(true);
    expect(shouldIgnoreShortcut({ tagName: "DIV", closest: () => ({}) })).toBe(true);
    expect(shouldIgnoreShortcut({ tagName: "DIV", closest: () => null })).toBe(false);
  });
});
