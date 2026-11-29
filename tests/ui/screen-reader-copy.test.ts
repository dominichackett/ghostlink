import { describe, expect, it } from "vitest";
import { alertRowLabels, dashboardLabels, unitDescription } from "../../src/copy/terms";
import { unitSymbol } from "../../src/dashboard/settings/units";
import { newAnnouncements, type AlertItem } from "../../src/ui/alerts/severity";

// Screen-reader copy and batching of the Alert Area (UI-49.1; Req 46.7, 49.1).

const alert = (id: string, type: AlertItem["type"], subject: string): Pick<AlertItem, "id" | "type" | "subject" | "detail"> =>
  ({ id, type, subject, detail: `Detail of ${subject}.` });

describe("newAnnouncements", () => {
  it("returns every new alert of one render, split by politeness, and remembers them", () => {
    const seen = new Set<string>(["a"]);
    const out = newAnnouncements(
      [alert("a", "UNDELIVERED", "1"), alert("b", "UNDELIVERED", "2"), alert("c", "NO_CONTACT", "DUMP-05"), alert("d", "LOW_STOCK", "P1"), alert("e", "LOW_STOCK", "P2")],
      seen,
    );
    expect(out.critical).toEqual(["Critical: UNDELIVERED 2. Detail of 2.", "Critical: NO CONTACT DUMP-05. Detail of DUMP-05."]);
    expect(out.other).toEqual(["Warning: LOW STOCK P1. Detail of P1.", "Warning: LOW STOCK P2. Detail of P2."]);
    expect([...seen].sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(newAnnouncements([alert("b", "UNDELIVERED", "2")], seen)).toEqual({ critical: [], other: [] });
  });

  it("gives identical texts of different alerts one entry each", () => {
    const out = newAnnouncements([alert("x", "LOW_STOCK", "P1"), alert("y", "LOW_STOCK", "P1")], new Set());
    expect(out.other).toHaveLength(2);
    expect(out.other[0]).toBe(out.other[1]);
  });
});

describe("screen reader copy", () => {
  it("names each alert button after its alert and starts with the visible word (WCAG 2.5.3)", () => {
    expect(alertRowLabels.acknowledge("UNDELIVERED", "10482")).toBe("Acknowledge: Undelivered 10482");
    expect(alertRowLabels.open("VOLUME REVIEW", "MIX-01")).toBe("Open: Volume review MIX-01");
    expect(alertRowLabels.acknowledge("NO CONTACT", "DUMP-05").toLowerCase()).toContain("ack");
    expect(alertRowLabels.open("TONNAGE REVIEW", "DUMP-01").toLowerCase()).toContain("open");
  });

  it("speaks the units of the number inputs", () => {
    expect(unitDescription("yd³")).toBe("Unit: cubic yards");
    expect(unitDescription(unitSymbol("t"))).toBe("Unit: cubic yards");
    expect(unitDescription("t")).toBe("Unit: t"); // tonnes are no longer spoken: no dump quantity has the symbol t
    expect(unitDescription("m³")).toBe("Unit: cubic metres");
    expect(unitDescription("deg")).toBe("Unit: degrees");
    expect(unitDescription("min")).toBe("Unit: min");
  });

  it("has one message for a lost and a restored connection", () => {
    expect(dashboardLabels.connectionLost).toMatch(/lost/);
    expect(dashboardLabels.connectionRestored).toMatch(/restored/);
  });
});
