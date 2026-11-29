import { describe, it, expect } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { Button } from "../../src/ui/Button";
import { Num } from "../../src/ui/Num";
import { Code, CallSign } from "../../src/ui/Code";
import { StatusLamp } from "../../src/ui/StatusLamp";
import { StatusBadge } from "../../src/ui/StatusBadge";
import { SeverityBadge } from "../../src/ui/SeverityBadge";
import { LOAD_STATUSES, SEVERITIES } from "../../src/design/status";

describe("core components (Req 41.3, 43.4, 43.5, 44.2, 44.3, 49.3, 49.4)", () => {
  it("Button renders each variant as a typed button", () => {
    for (const v of ["primary", "secondary", "danger"] as const) {
      const html = render(h(Button, { variant: v }, "Send"));
      expect(html).toContain(`data-variant="${v}"`);
      expect(html).toContain('type="button"');
    }
  });
  it("Num shows value and unit with a non-breaking space", () => {
    expect(render(h(Num, { value: "18.5", unit: "yd³" }))).toContain("18.5");
    expect(render(h(Num, { value: "18.5", unit: "yd³" }))).toContain("\u00A0yd³");
    expect(render(h(Num, { value: 7 }))).not.toContain("\u00A0");
  });
  it("CallSign and Code upper-case their text", () => {
    expect(render(h(CallSign, null, "dt-12"))).toContain("DT-12");
    expect(render(h(Code, null, "spoil"))).toContain("SPOIL");
  });
  it("StatusLamp always renders its label and hides the lamp from assistive tech", () => {
    const html = render(h(StatusLamp, { tone: "ok", label: "ONLINE" }));
    expect(html).toContain("ONLINE");
    expect(html).toContain('aria-hidden="true"');
  });
  it("StatusBadge renders icon and label for every load status and NO CONTACT", () => {
    for (const s of LOAD_STATUSES) {
      const html = render(h(StatusBadge, { status: s, size: "lg" }));
      expect(html).toContain("<svg");
      expect(html).toContain('data-size="lg"');
    }
    const nc = render(h(StatusBadge, { status: "NO_CONTACT" }));
    expect(nc).toContain("NO CONTACT");
    expect(nc).toContain('data-pattern="dashed"');
    expect(render(h(StatusBadge, { status: "LOADED", label: "Laden" }))).toContain("Laden");
  });
  it("SeverityBadge shows the upper-case label and an icon", () => {
    for (const s of SEVERITIES) {
      const html = render(h(SeverityBadge, { severity: s }));
      expect(html).toContain(s.toUpperCase());
      expect(html).toContain("<svg");
    }
  });
  it("only StatusLamp.module.css uses --radius-lamp", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = "src/ui";
    const users = readdirSync(dir).filter((f) => f.endsWith(".module.css") && readFileSync(`${dir}/${f}`, "utf8").includes("--radius-lamp"));
    expect(users).toEqual(["StatusLamp.module.css"]);
  });
});
