import { describe, expect, it } from "vitest";
import { dumpUnroutedDetail, haulEntryMissingMessage, haulReviewDetail } from "../../src/copy/alert-text";
import { panelName, panelStateMessage } from "../../src/copy/panel-states";
import {
  haulAuditEmpty, haulLabels, haulVolumeDialogDescription, haulVolumeDialogHint, haulVolumeDialogLabels, haulVolumeMessages,
  haulVolumeOutOfRange, logTabLabels, terms,
} from "../../src/copy/terms";
import { validateScaleTicket } from "../../src/driver/haul-validation";
import { DestinationCode, SourceCode } from "../../src/protocol/types";

const NB = "\u00A0";

describe("haul volume terms (haul-cubic-yards Req 10.1, 10.4)", () => {
  it("defines the new terms and no tonnage or scale term", () => {
    expect(terms.haulVolume).toBe("haul volume");
    expect(terms.haulVolumePlural).toBe("haul volumes");
    expect(terms.haulReview).toBe("haul review");
    expect(terms.loadTicketNumber).toBe("load ticket number");
    expect(terms.stockpile).toBe("stockpile");
    expect(terms).not.toHaveProperty("netTonnage");
    expect(terms).not.toHaveProperty("scaleTicketNumber");
  });

  it("names the Haul Entry and HAULS tab labels with haul volume and load ticket", () => {
    expect(haulLabels.haulVolume).toBe("HAUL VOLUME");
    expect(haulLabels.loadTicket).toBe("Load ticket number");
    expect(haulLabels.loadTicketColumn).toBe("LOAD TICKET");
    expect(haulVolumeDialogLabels.title).toBe("CORRECT HAUL VOLUME");
  });

  it("shows the tab label HAULS for the internal tab id TONNAGE (Req 10.2)", () => {
    expect(logTabLabels.TONNAGE).toBe("HAULS");
    expect(panelName("logs", "TONNAGE")).toBe("HAULS");
    expect(panelName("logs", "FRAMES")).toBe("FRAMES");
    expect(panelStateMessage("logs", "empty", { tab: "TONNAGE" })).toBe("HAULS: no haul has been recorded in this session.");
  });

  it("carries yd³ and no tonne unit in any user-facing haul text (Req 10.6, 10.7)", () => {
    const texts = [
      haulVolumeMessages.notTenths("1.85"),
      haulVolumeMessages.notPositive("0.0"),
      haulVolumeMessages.notANumber(),
      haulVolumeMessages.aboveMax("31.0", "30.0"),
      haulVolumeMessages.belowMin("2.0", "5.0"),
      haulVolumeDialogHint("5.0", "30.0"),
      haulVolumeDialogHint(null, null),
      haulVolumeDialogDescription(7, "DUMP-01", "18.5"),
      haulVolumeOutOfRange("dump-01", "5.0", "30.0"),
      haulAuditEmpty(7),
    ];
    for (const t of texts) {
      expect(t, t).not.toMatch(/\bt\b|tonne|tonnage|scale/i);
    }
    expect(haulVolumeMessages.notTenths("1.85")).toBe(`Haul volume 1.85 has more than one decimal place. Enter it to 0.1${NB}yd³.`);
    expect(haulVolumeDialogHint("5.0", "30.0")).toBe(`5.0 to 30.0 in steps of 0.1${NB}yd³.`);
  });
});

describe("load ticket number validation messages", () => {
  it("names only the rule that failed (Req 10.6)", () => {
    const long = validateScaleTicket("a".repeat(17)).message ?? "";
    const bad = validateScaleTicket("AB 12").message ?? "";
    expect(long).toContain("Load ticket number");
    expect(long).toContain("longer than 16 characters");
    expect(long).not.toContain("other than a letter");
    expect(bad).toContain("has a character other than a letter, digit or hyphen");
    expect(bad).not.toContain("longer than");
    expect(`${long} ${bad}`).not.toMatch(/scale/i);
  });
});

describe("haulReviewDetail (Req 4.8)", () => {
  it("keeps the bounds text for an out-of-bounds volume", () => {
    expect(haulReviewDetail(410, 80, 240)).toBe(
      `Reported 41.0${NB}yd³ is outside the vehicle class bounds. Bounds are 8.0${NB}yd³ to 24.0${NB}yd³. Correct the haul entry.`,
    );
    expect(haulReviewDetail(null, null, null)).toBe("Reported haul volume is outside the bounds of the vehicle class. Correct the haul entry.");
  });

  it("names the frame and the cutover for a pre-cutover frame", () => {
    expect(haulReviewDetail(null, null, null, { frameId: 10482, callSign: "T-07" })).toBe(
      "Frame 10482 from T-07 was sent before the haul volume cutover and adds nothing to any stockpile. Book the load by hand if it was delivered.",
    );
  });

  it("still reads when the frame or call sign is unknown", () => {
    expect(haulReviewDetail(null, null, null, { frameId: 5, callSign: null })).toMatch(/^Frame 5 was sent before the haul volume cutover/);
    expect(haulReviewDetail(null, null, null, { frameId: null, callSign: "T-07" })).toMatch(/^A frame from T-07 was sent before/);
  });
});

describe("haulEntryMissingMessage", () => {
  it("says haul entry and not tonnage", () => {
    const m = haulEntryMissingMessage("TD-01");
    expect(m).toMatch(/^TD-01 has no haul entry yet\./);
    expect(m).not.toMatch(/tonnage/i);
  });
});

describe("dumpUnroutedDetail (Req 12.6)", () => {
  const ts = Date.parse("2026-03-02T18:32:00Z"); // 14:32 in America/Port_of_Spain (UTC-4)

  it("says the dump has no destination plant when the destination is not a plant", () => {
    expect(dumpUnroutedDetail("T-07", 10482, SourceCode.TAPANA_QTZ, 0, ts)).toBe(
      "Dump from T-07 at 14:32 has no destination plant. Call the driver and book the load by hand.",
    );
    expect(dumpUnroutedDetail("T-07", 10482, SourceCode.TAPANA_QTZ, DestinationCode.DOWNLINK, ts)).toContain("has no destination plant");
  });

  it("says the dump has no quarry source when the destination is a plant and the source is not a quarry", () => {
    expect(dumpUnroutedDetail("T-07", 10482, 0, DestinationCode.BLOCK_PLANT, ts)).toBe(
      "Dump from T-07 at 14:32 has no quarry source. Call the driver and book the load by hand.",
    );
  });

  it("falls back to the frame ID without a call sign and omits an unknown time", () => {
    expect(dumpUnroutedDetail(null, 10482, 0, 0, null)).toBe(
      "Dump in frame 10482 has no destination plant. Call the driver and book the load by hand.",
    );
  });
});
