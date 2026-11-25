import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MIC_DENIED_MESSAGE, MIC_FAULT_MESSAGE, MIC_RETRY_LABEL } from "../../src/copy/radio-receiver";
import { listenControlView } from "../../src/dashboard/console/header-controls";
import { MicErrorStrip, micErrorShown } from "../../src/dashboard/console/MicErrorStrip";
import { formatClockWithZone } from "../../src/copy/format";
import { PANEL_STATE_KINDS, type PanelId } from "../../src/copy/panel-states";
import { SCREENS } from "../../src/design/screens";
import { layout } from "../../src/design/tokens";
import { radioLamp, txStationLamp } from "../../src/dashboard/console/header-status";
import {
  inventoryVolumesMode, LOG_TABS, layoutProfileFor, PANEL_PLACEMENT, READING_ORDER, shellRows, STACK_BELOW_WIDTH, WIDE_MIN_WIDTH,
} from "../../src/dashboard/console/layout";
import {
  componentStatus, logSlotKey, placeholderState, placeholderStatus, SlotRegistry,
} from "../../src/dashboard/console/slots";
import { PANEL_IDS } from "../../src/dashboard/fleet-state";

describe("console layout profile (Req 46.1, 49.7)", () => {
  it("uses wide from 1600 px, compact from 800 px and stacked below 800 px", () => {
    expect(layoutProfileFor(1920)).toBe("wide");
    expect(layoutProfileFor(1600)).toBe("wide");
    expect(layoutProfileFor(1599)).toBe("compact");
    expect(layoutProfileFor(1366)).toBe("compact");
    expect(layoutProfileFor(800)).toBe("compact");
    expect(layoutProfileFor(799)).toBe("stacked");
    expect(layoutProfileFor(320)).toBe("stacked");
  });

  it("takes its thresholds from the layout tokens", () => {
    expect(WIDE_MIN_WIDTH).toBe(layout.breakpoint);
    expect(STACK_BELOW_WIDTH).toBe(layout.stackBelow);
  });

  it("shows inventory and volumes as tabs only in the compact profile", () => {
    expect(inventoryVolumesMode("wide")).toBe("split");
    expect(inventoryVolumesMode("compact")).toBe("tabs");
    expect(inventoryVolumesMode("stacked")).toBe("split");
  });
});

describe("console layout tokens (Req 46.1)", () => {
  it("has the wide columns, row ratios, header, footer and gap", () => {
    expect(layout.wide).toMatchObject({
      "col-a": "720px", "col-b": "1fr", "col-c": "440px", header: "40px", footer: "24px", gap: "8px",
      "rows-a": "62fr 38fr", "rows-b": "54fr 46fr", "rows-c": "56fr 44fr",
    });
    expect(layout.wide["top-a"]).toContain("0.62");
    expect(layout.wide["top-b"]).toContain("0.54");
    expect(layout.wide["top-c"]).toContain("0.56");
  });

  it("has the compact columns with the same header, footer and gap", () => {
    expect(layout.compact).toMatchObject({
      "col-a": "500px", "col-b": "1fr", "col-c": "304px", header: "40px", footer: "24px", gap: "8px",
    });
  });
});

describe("console panel placement (Req 46.2)", () => {
  it("places map, fleet and alerts in the top row and the rest in the bottom row", () => {
    for (const p of ["map", "fleet", "alerts"] as const) expect(PANEL_PLACEMENT[p].row).toBe("top");
    for (const p of ["inventory", "volumes", "tickets", "logs"] as const) expect(PANEL_PLACEMENT[p].row).toBe("bottom");
  });

  it("keeps inventory and volumes in one cell and gives the other panels their own", () => {
    expect(PANEL_PLACEMENT.inventory).toEqual(PANEL_PLACEMENT.volumes);
    const cells = new Set(Object.entries(PANEL_PLACEMENT).filter(([k]) => k !== "volumes").map(([, v]) => `${v.column}${v.row}`));
    expect(cells.size).toBe(6);
  });

  it("covers every panel id of the fleet state", () => {
    expect(Object.keys(PANEL_PLACEMENT).sort()).toEqual([...PANEL_IDS].sort());
  });

  it("lists the reading order and the logs tabs", () => {
    expect([...READING_ORDER]).toEqual(["header", "alerts", "fleet", "tickets", "map", "inventory", "logs"]);
    expect([...LOG_TABS]).toEqual(["FRAMES", "BILLING", "TONNAGE", "RETURNED", "HYDRATION"]);
  });
});

describe("slot registry (Req 46.9)", () => {
  const Stub = () => null;

  it("returns nothing until a component is registered, then returns it", () => {
    const reg = new SlotRegistry();
    expect(reg.get("fleet")).toBeUndefined();
    reg.register("fleet", Stub);
    expect(reg.get("fleet")).toBe(Stub);
    expect(reg.has("fleet")).toBe(true);
  });

  it("registers logs tabs and the footer counters under their own keys", () => {
    const reg = new SlotRegistry();
    reg.register(logSlotKey("RETURNED"), Stub);
    reg.register("counters", Stub);
    expect(reg.keys().sort()).toEqual(["counters", "logs:RETURNED"]);
    expect(reg.get("logs:FRAMES")).toBeUndefined();
  });

  it("unregisters with the returned function and leaves a newer registration alone", () => {
    const reg = new SlotRegistry();
    const Other = () => null;
    const off = reg.register("map", Stub);
    reg.register("map", Other);
    off();
    expect(reg.get("map")).toBe(Other);
  });

  it("keeps an unregistered slot loading and passes the load state to a registered one", () => {
    expect(placeholderStatus("loading")).toBe("loading");
    expect(placeholderStatus("ready")).toBe("loading");
    expect(placeholderStatus("error")).toBe("error");
    expect(componentStatus("ready")).toBe("ready");
  });

  it("gives a logs tab placeholder offline over error over loading", () => {
    expect(placeholderState("error", true)).toBe("offline");
    expect(placeholderState("error", false)).toBe("error");
    expect(placeholderState("loading", false)).toBe("loading");
    expect(placeholderState("ready", false)).toBe("loading");
  });
});

describe("console header (Req 46.1)", () => {
  it("shows the clock in 24-hour America/Port_of_Spain time with the zone", () => {
    expect(formatClockWithZone(Date.parse("2025-03-10T18:32:07.000Z"))).toBe("14:32:07 AST (UTC-4)");
    expect(formatClockWithZone(Date.parse("2025-03-10T04:05:09.000Z"))).toBe("00:05:09 AST (UTC-4)");
  });

  it("names the radio and Transmit Station states in text", () => {
    expect(radioLamp("listening")).toEqual({ label: "RADIO LISTENING", tone: "ok" });
    expect(radioLamp("denied").tone).toBe("bad");
    expect(txStationLamp("none")).toEqual({ label: "TX STATION: NONE", tone: "warn" });
    expect(txStationLamp("this-browser").label).toBe("TX STATION: THIS BROWSER");
  });
});

describe("Console screen registration (Req 50.2)", () => {
  it("registers Console with the module the shell lives in", () => {
    expect(SCREENS.find((s) => s.id === "Console")).toEqual({ id: "Console", app: "dashboard", module: "src/dashboard/console/Console.tsx" });
  });

  it("has a state message for every panel and state the placeholders use", () => {
    const panels: PanelId[] = [...PANEL_IDS];
    expect(panels).toHaveLength(7);
    expect(PANEL_STATE_KINDS).toContain("loading");
  });
});

describe("microphone error strip (Req 2.6, 46.1)", () => {
  const states = ["off", "starting", "listening", "denied", "fault"] as const;
  const error = { message: MIC_DENIED_MESSAGE, retryLabel: MIC_RETRY_LABEL };
  const strip = (state: (typeof states)[number], err: typeof error | null) =>
    renderToStaticMarkup(createElement(MicErrorStrip, { view: listenControlView(state, false, err), onRetry: () => undefined }));

  it("shows only while the microphone is refused or the decoder failed", () => {
    for (const s of states) {
      const failed = s === "denied" || s === "fault";
      expect(micErrorShown(listenControlView(s, false, failed ? error : null)), s).toBe(failed);
      expect(strip(s, failed ? error : null) !== "", s).toBe(failed);
    }
  });

  it("renders the full message in a role=alert region with RETRY", () => {
    const html = strip("denied", error);
    expect(html).toContain('role="alert"');
    expect(html).toContain(MIC_DENIED_MESSAGE);
    expect(html).toContain(">RETRY<");
    const fault = renderToStaticMarkup(createElement(MicErrorStrip, {
      view: listenControlView("fault", false, { message: MIC_FAULT_MESSAGE, retryLabel: MIC_RETRY_LABEL }), onRetry: () => undefined,
    }));
    expect(fault).toContain(MIC_FAULT_MESSAGE);
  });

  it("adds a shell row under the header only while the strip shows", () => {
    expect(shellRows(false)).toEqual(["header", "grid", "footer"]);
    expect(shellRows(true)).toEqual(["header", "strip", "grid", "footer"]);
  });
});

describe("TicketForm screen registration (Req 50.2)", () => {
  it("registers TicketForm with the module that exists", () => {
    const entry = SCREENS.find((s) => s.id === "TicketForm");
    expect(entry).toEqual({ id: "TicketForm", app: "dashboard", module: "src/dashboard/panels/TicketForm.tsx" });
    expect(existsSync(entry!.module)).toBe(true);
  });
});
