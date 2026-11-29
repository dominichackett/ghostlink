import { describe, it, expect } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { readFileSync } from "node:fs";
import { DataTable, type DataTableColumn } from "../../src/ui/DataTable";
import { Panel } from "../../src/ui/Panel";
import { PanelState } from "../../src/ui/PanelState";
import { ConnectionIndicator } from "../../src/ui/ConnectionIndicator";
import { PANEL_STATE_COPY, panelStateMessage, PANEL_STATE_KINDS, type PanelId } from "../../src/copy/panel-states";
import { formatLocalTime } from "../../src/copy/format";

interface Row { id: string; call: string; tons: number; seen: number }
const rows: Row[] = [
  { id: "a", call: "dt-02", tons: 185, seen: 1_700_000_000_000 },
  { id: "b", call: "dt-01", tons: 120, seen: 1_700_000_060_000 },
];
const columns: DataTableColumn<Row>[] = [
  { id: "call", header: "CALL SIGN", kind: "code", value: (r) => r.call },
  { id: "tons", header: "HAUL (yd³)", kind: "number", value: (r) => r.tons },
  { id: "seen", header: "SEEN", kind: "time", value: (r) => formatLocalTime(r.seen), sortable: false },
];

describe("DataTable (Req 43.6, 46.4, 49.2)", () => {
  const html = render(h(DataTable<Row>, { label: "Fleet", columns, rows, getRowId: (r) => r.id, selectedId: "b", initialSort: { id: "call" } }));

  it("is a keyboard grid with a roving tabindex", () => {
    expect(html).toContain('role="grid"');
    expect(html).toContain('aria-label="Fleet"');
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1);
    expect(html).toContain('tabindex="-1"');
  });
  it("marks sortable headers with aria-sort and leaves others without", () => {
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain('aria-sort="none"');
    expect((html.match(/aria-sort/g) ?? []).length).toBe(2);
  });
  it("sorts rows and upper-cases code cells", () => {
    expect(html.indexOf("DT-01")).toBeGreaterThan(-1);
    expect(html.indexOf("DT-01")).toBeLessThan(html.indexOf("DT-02"));
  });
  it("marks the selected row and exposes the column kind for alignment", () => {
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('data-kind="number"');
  });
  it("aligns number columns in CSS and offers no per-column alignment prop", () => {
    const css = readFileSync("src/ui/DataTable.module.css", "utf8");
    expect(css).toMatch(/\.head-cell\[data-kind="number"\],\s*\.cell\[data-kind="number"\]\s*\{[^}]*text-align: right/);
    const src = readFileSync("src/ui/DataTable.tsx", "utf8");
    expect(src).not.toMatch(/\balign\??:/);
  });
});

describe("Panel states (Req 46.9, 46.10, 46.11)", () => {
  const t = 1_700_000_000_000;
  it("names the panel and the condition in every state", () => {
    for (const panel of Object.keys(PANEL_STATE_COPY) as PanelId[]) {
      for (const state of PANEL_STATE_KINDS) {
        const msg = panelStateMessage(panel, state, { lastUpdateMs: t });
        expect(msg.startsWith(`${PANEL_STATE_COPY[panel].name}: `)).toBe(true);
        const html = render(h(PanelState, { panel, state, lastUpdateMs: t }));
        expect(html).toContain(`data-state="${state}"`);
      }
    }
  });
  it("matches the design.md messages", () => {
    expect(panelStateMessage("fleet", "offline", { lastUpdateMs: t })).toBe(
      `FLEET: no connection to the server. Showing data from ${formatLocalTime(t)}.`,
    );
    expect(panelStateMessage("tickets", "error")).toBe("TICKETS: the ticket list could not be read. Retry in 5 s.");
    expect(panelStateMessage("logs", "empty", { tab: "FRAMES" })).toBe("FRAMES: no frame has been received in this session.");
    expect(panelStateMessage("alerts", "empty")).toBe("ALERTS: no active alerts.");
  });
  it("loading renders a static placeholder plus text, and error is an alert", () => {
    const loading = render(h(PanelState, { panel: "fleet", state: "loading" }));
    expect(loading).toContain('data-part="skeleton"');
    expect(loading).toContain("FLEET: loading");
    expect(render(h(PanelState, { panel: "fleet", state: "error" }))).toContain('role="alert"');
  });
  it("Panel shows children when ready and keeps them under an offline line", () => {
    const body = h("p", null, "DATA-BODY");
    const ready = render(h(Panel, { panel: "fleet", status: "ready" }, body));
    expect(ready).toContain("DATA-BODY");
    expect(ready).toContain("FLEET");
    expect(ready).toContain("UPDATED --:--:--");
    const offline = render(h(Panel, { panel: "fleet", status: "ready", offline: true, lastUpdateMs: t }, body));
    expect(offline).toContain("DATA-BODY");
    expect(offline).toContain(`Showing data from ${formatLocalTime(t)}`);
    expect(offline).toContain(`LAST UPDATE ${formatLocalTime(t)}`);
    expect(offline.indexOf("no connection")).toBeLessThan(offline.indexOf("DATA-BODY"));
  });
  it("Panel replaces children with the state when not ready", () => {
    const html = render(h(Panel, { panel: "tickets", status: "empty" }, h("p", null, "DATA-BODY")));
    expect(html).not.toContain("DATA-BODY");
    expect(html).toContain("Press N to create one.");
  });
  it("ConnectionIndicator shows ONLINE or OFFLINE with the last update time", () => {
    const t0 = 1_700_000_000_000;
    expect(render(h(ConnectionIndicator, { online: true, lastUpdateMs: t0 }))).toContain(`ONLINE updated ${formatLocalTime(t0)}`);
    expect(render(h(ConnectionIndicator, { online: false, lastUpdateMs: t0 }))).toContain(`OFFLINE last update ${formatLocalTime(t0)}`);
  });
});
