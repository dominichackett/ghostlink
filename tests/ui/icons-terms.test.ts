import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CUSTOM_ICON_IDS, ICON_GRID, ICON_IDS, ICON_STROKE_WIDTH, ICON_LINECAP, ICON_LINEJOIN, isIconId,
} from "../../src/ui/icons/registry";
import { Icon } from "../../src/ui/icons/Icon";
import { IconButton } from "../../src/ui/icons/IconButton";
import { statusLabel, statusLabels, statusLabelDisplay } from "../../src/copy/terms";
import { TICKET_STATUS_LABEL_KEYS } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";

describe("icon registry (Req 42.9, 48.1, 48.2)", () => {
  it("has no AI-flavoured icon names", () => {
    const banned = /spark|magic|wand|bot|brain|stars|\bai\b/i;
    for (const id of ICON_IDS) expect(banned.test(id), id).toBe(false);
  });

  it("has unique ids and recognises them", () => {
    expect(new Set(ICON_IDS).size).toBe(ICON_IDS.length);
    for (const id of ICON_IDS) expect(isIconId(id)).toBe(true);
    expect(isIconId("sparkles")).toBe(false);
  });

  it("renders every custom icon on the shared grid and stroke", () => {
    expect(ICON_GRID).toBe(24);
    for (const id of CUSTOM_ICON_IDS) {
      const html = renderToStaticMarkup(createElement(Icon, { id }));
      expect(html, id).toContain('viewBox="0 0 24 24"');
      expect(html, id).toContain(`stroke-width="${ICON_STROKE_WIDTH}"`);
      expect(html, id).toContain(`stroke-linecap="${ICON_LINECAP}"`);
      expect(html, id).toContain(`stroke-linejoin="${ICON_LINEJOIN}"`);
      expect(html, id).toContain('aria-hidden="true"');
    }
  });
});

describe("IconButton (Req 48.2)", () => {
  it("sets the label as aria-label", () => {
    const html = renderToStaticMarkup(createElement(IconButton, { icon: "x", label: "Close panel" }));
    expect(html).toContain('aria-label="Close panel"');
  });

  it("requires a label at the type level", () => {
    // @ts-expect-error label is required
    const props: Parameters<typeof IconButton>[0] = { icon: "x" };
    expect(props.icon).toBe("x");
  });
});

describe("status labels (Req 48.3, 49.4)", () => {
  it("equals the configured terms for every key", () => {
    expect(statusLabels(systemConfig.ui)).toEqual(systemConfig.ui.statusLabels);
    for (const key of TICKET_STATUS_LABEL_KEYS) {
      expect(statusLabel(key, systemConfig.ui)).toBe(systemConfig.ui.statusLabels[key]);
      expect(statusLabelDisplay(key, systemConfig.ui)).toBe(systemConfig.ui.statusLabels[key].toUpperCase());
    }
  });

  it("follows an overridden configuration", () => {
    const labels = { ...systemConfig.ui.statusLabels, LOADED: "Ready" };
    expect(statusLabel("LOADED", { statusLabels: labels })).toBe("Ready");
  });
});
