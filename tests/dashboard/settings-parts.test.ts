import { describe, expect, it } from "vitest";
import { PART_COPY } from "../../src/copy/settings-parts";
import { fieldLabel, PART_IDS, PARTS, partLabel, partOf, rangeText, resolveUnit } from "../../src/dashboard/settings/parts";
import { unitSymbol } from "../../src/dashboard/settings/units";
import { ENTRY_IDS } from "../../src/dashboard/settings/SettingsArea";
import { CONFIG_PARTS, entityValue, type ConfigPart } from "../../src/server/config/config-changes";
import { testConfig } from "../fixtures/test-config";

// Descriptor registry of the Settings Area (ghostlink-admin-maps Req 7.6, 7.7, 7.10, 10.2, task 17.1).

describe("part descriptors", () => {
  it("name the same 15 parts as the Admin API", () => {
    expect(PARTS).toHaveLength(15);
    expect([...PART_IDS].sort()).toEqual([...CONFIG_PARTS].sort());
  });

  it("make Vehicle Classes, Call Signs, Sites and Return Reasons tables and the other 11 parts forms (Req 10.3, 10.4)", () => {
    expect(PARTS.filter((p) => p.kind === "table").map((p) => p.id)).toEqual(["vehicleClasses", "callSigns", "sites", "returnReasons"]);
    expect(PARTS.filter((p) => p.kind === "form")).toHaveLength(11);
    for (const p of PARTS) {
      expect(Boolean(p.identity), p.id).toBe(p.kind === "table");
      expect(Boolean(p.actions), p.id).toBe(p.kind === "table");
    }
  });

  it("list the fixed entities of the forms over several entities (Req 7.6, 7.8)", () => {
    expect(partOf("loadingSites")?.entityKeys).toEqual(["TAPANA_QTZ", "MARACAS_LMS"]);
    expect(partOf("lowStock")?.entityKeys).toHaveLength(12);
    expect(partOf("statusLabels")?.entityKeys).toHaveLength(8);
    expect(Object.keys(testConfig.ui.statusLabels).sort()).toEqual([...partOf("statusLabels")!.entityKeys!].sort());
    expect(partOf("hydration")?.entityKeys).toBeUndefined();
  });

  it("have a label and a summary for every part, and a label for every field", () => {
    for (const p of PARTS) {
      expect(PART_COPY[p.id].label.length, p.id).toBeGreaterThan(0);
      expect(PART_COPY[p.id].summary.length, p.id).toBeGreaterThan(0);
      expect(partLabel(p.id)).toBe(PART_COPY[p.id].label);
      for (const f of p.fields) expect(PART_COPY[p.id].fields[f.key]?.label, `${p.id}.${f.key}`).toBeTruthy();
      if (p.identity) expect(PART_COPY[p.id].identityLabel, p.id).toBeTruthy();
    }
    expect(fieldLabel("tickets", "notesMaxBytes")).toBe("Notes size");
    expect(fieldLabel("tickets", "nope")).toBe("nope");
  });

  it("cover every field that the Admin API stores for the part", () => {
    // The audit value of each entity lists the known fields. A field the server stores but no descriptor shows could not be edited.
    const sample: Record<string, string> = {
      vehicleClasses: Object.keys(testConfig.vehicleClasses)[0]!,
      callSigns: Object.keys(testConfig.callSigns)[0]!,
      sites: "TAPANA_QTZ",
      returnReasons: String(testConfig.pour.returnReasons[0]!.code),
      loadingSites: "TAPANA_QTZ",
      lowStock: "BLOCK_PLANT|QUARTZITE",
      statusLabels: "LOADED",
    };
    for (const p of PARTS) {
      const value = entityValue(testConfig, p.id as ConfigPart, sample[p.id] ?? "1") as Record<string, unknown> | null;
      expect(value, p.id).not.toBeNull();
      const described = new Set([...p.fields.map((f) => f.key), ...(p.identity ? [p.identity.key] : [])]);
      // `retired` is set by Retire and Restore only, and a table row's key is its identity.
      for (const key of Object.keys(value!)) if (key !== "retired") expect(described.has(key), `${p.id}.${key}`).toBe(true);
    }
  });

  it("agree with the server's validation range where one exists", () => {
    const tickets = partOf("tickets")!.fields;
    expect(tickets.find((f) => f.key === "fragmentSizeBytes")).toMatchObject({ min: 16, max: 248, unit: "bytes" });
    expect(tickets.find((f) => f.key === "notesMaxBytes")).toMatchObject({ min: 0, max: 255 });
    expect(partOf("sites")!.fields.find((f) => f.key === "lat")).toMatchObject({ min: -90, max: 90, unit: "deg" });
    expect(partOf("sites")!.fields.find((f) => f.key === "lon")).toMatchObject({ min: -180, max: 180 });
    expect(partOf("returnReasons")!.identity).toMatchObject({ min: 1, max: 255 });
    expect(partOf("callSigns")!.identity?.pattern?.test("MIX-01")).toBe(true);
    expect(partOf("callSigns")!.identity?.pattern?.test("mix-01")).toBe(false);
  });

  it("give the unit and the step of tonnage and money (Req 7.7)", () => {
    expect(partOf("vehicleClasses")!.fields.find((f) => f.key === "nominalTons")).toMatchObject({ unit: "t", step: 0.1 });
    expect(partOf("pour")!.fields.find((f) => f.key === "volumeToleranceM3")).toMatchObject({ unit: "m³", step: 0.1 });
    expect(partOf("pour")!.fields.find((f) => f.key === "siteRatePerMinuteTTD")).toMatchObject({ unit: "TTD/min", step: 0.01 });
  });

  it("show dump bounds and low-stock thresholds in yd³, and every ready-mix field in m³ (Req 8.7, 8.10)", () => {
    const unitOf = (part: string, key: string) => {
      const f = partOf(part as never)!.fields.find((x) => x.key === key)!;
      return (values: Record<string, unknown>) => resolveUnit(f, values).unit;
    };
    for (const key of ["nominalTons", "minTons", "maxTons"]) expect(unitOf("vehicleClasses", key)({ kind: "DUMP" })).toBe("t");
    expect(unitOf("vehicleClasses", "nominalTons")({ kind: "READY_MIX" })).toBe("m³");
    expect(unitOf("vehicleClasses", "nominalTons")({})).toBe("t");
    expect(unitOf("callSigns", "nominalTons")({})).toBe("t");
    expect(unitOf("lowStock", "tons")({})).toBe("t");
    for (const k of ["maxVolumeM3"]) expect(unitOf("tickets", k)({})).toBe("m³");
    for (const k of ["volumeToleranceM3"]) expect(unitOf("pour", k)({})).toBe("m³");
    // Every field that keeps the key `t` is drawn with the symbol yd³, and no other unit draws it.
    const symbols = PARTS.flatMap((p) => p.fields.filter((f) => f.unit === "t").map((f) => unitSymbol(f.unit!)));
    expect(symbols.length).toBeGreaterThan(0);
    expect(new Set(symbols)).toEqual(new Set(["yd³"]));
    expect(rangeText(resolveUnit(partOf("vehicleClasses")!.fields.find((f) => f.key === "nominalTons")!, { kind: "READY_MIX" }))).toBe("0 or more m³");
  });

  it("label the haul volume fields of the vehicle classes, call signs and thresholds (Req 8.7, 10.5)", () => {
    expect(fieldLabel("vehicleClasses", "nominalTons")).toBe("Nominal haul volume");
    expect(fieldLabel("vehicleClasses", "minTons")).toBe("Minimum haul volume");
    expect(fieldLabel("vehicleClasses", "maxTons")).toBe("Maximum haul volume");
    expect(PART_COPY.vehicleClasses.summary).toContain("haul volume limits");
    expect(PART_COPY.vehicleClasses.summary).not.toMatch(/tonnage/i);
  });

  it("are listed in the navigation after the tables, with Accounts and Audit last (Req 10.2)", () => {
    expect(ENTRY_IDS).toHaveLength(17);
    expect(ENTRY_IDS.slice(0, 4)).toEqual(["vehicleClasses", "callSigns", "sites", "returnReasons"]);
    expect(ENTRY_IDS.slice(-2)).toEqual(["accounts", "audit"]);
  });
});

describe("rangeText", () => {
  it("states the range in the unit of the field", () => {
    expect(rangeText({ key: "a", input: "number", unit: "bytes", min: 16, max: 248 })).toBe("16 to 248 bytes");
    expect(rangeText({ key: "a", input: "number", unit: "t", min: 0 })).toBe("0 or more yd³");
    expect(rangeText({ key: "a", input: "number", unit: "deg", max: 90 })).toBe("90 or less deg");
    expect(rangeText({ key: "a", input: "number", unit: "ms" })).toBeUndefined();
    expect(rangeText({ key: "a", input: "text" })).toBeUndefined();
  });
});
