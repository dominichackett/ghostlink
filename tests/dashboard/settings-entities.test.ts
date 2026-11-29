import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  accountsCopy, auditCopy, confirmCopy, conflictCopy, entityDialogCopy, formLabels, sourceBanner, stateCopy, tempPasswordCopy,
} from "../../src/copy/settings-forms";
import { adminMessages } from "../../src/copy/terms";
import { confirmFor, CreateFormView, lockoutText } from "../../src/dashboard/settings/AccountsView";
import {
  describeFailure, type AccountRow, type AdminError, type ConfigView,
} from "../../src/dashboard/settings/admin-api";
import { AuditFilters } from "../../src/dashboard/settings/AuditView";
import {
  dayEndIso, dayStartIso, describeAuditValue, EMPTY_FILTER, parseDateText, queryOf, validateFilter,
} from "../../src/dashboard/settings/audit-model";
import { ConfirmBody } from "../../src/dashboard/settings/ConfirmDialog";
import {
  blankDraft, cellText, changedEntities, classifyOutcome, classKindsOf, countLines, draftOf, formEntities, isRemovable, keyFromText, mapChangeErrors,
  rowActions, rowsOf, sameDraft, valueFromDraft,
} from "../../src/dashboard/settings/entity-model";
import { EntityFormView } from "../../src/dashboard/settings/EntityDialog";
import { EntityFields } from "../../src/dashboard/settings/EntityFields";
import { MonoTimes } from "../../src/dashboard/settings/MonoTimes";
import { ConflictNotice } from "../../src/dashboard/settings/Notices";
import { PARTS, partOf } from "../../src/dashboard/settings/parts";
import { firstErrorField, SingletonFormView } from "../../src/dashboard/settings/SingletonForm";
import { TempPasswordBody, TempPasswordDialog } from "../../src/dashboard/settings/TempPasswordDialog";
import { SCREENS } from "../../src/design/screens";
import { testConfig } from "../fixtures/test-config";

// Settings tables, forms, dialogs, Accounts and audit view (ghostlink-admin-maps tasks 17.6-17.10).

const NOW = Date.parse("2025-03-12T18:32:07Z");
const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function view(over: Partial<ConfigView> = {}): ConfigView {
  return {
    version: 7,
    source: "DATABASE",
    bootstrap: {},
    config: structuredClone(testConfig) as unknown as Record<string, unknown>,
    references: {
      callSigns: {
        "TD-01": { total: { frames: 12, tickets: 3, trucks: 1 }, open: { open_tickets: 2, active_hydration_timers: 1, open_loads: 0 } },
        "TD-02": { total: { frames: 0, tickets: 0 }, open: { open_tickets: 0, active_hydration_timers: 0, open_loads: 0 } },
      },
      vehicleClasses: { DUMP_TRUCK: { total: { cfg_call_signs: 2, trucks: 2 } }, READY_MIX: { total: { cfg_call_signs: 0, trucks: 0 } } },
      returnReasons: { "1": { total: { pour_records: 4, returned_concrete: 0, volume_audit: 0 } }, "2": { total: { pour_records: 0 } } },
    },
    ...over,
  };
}

const part = (id: string) => partOf(id)!;

describe("rows and actions of the tables (task 17.6)", () => {
  it("lists the eight Protocol Sites, then the Saved Pour Sites, with their types (Req 6.1)", () => {
    const rows = rowsOf("sites", view());
    expect(rows.filter((r) => r.protocol)).toHaveLength(8);
    expect(rows.find((r) => r.key === "TAPANA_QTZ")?.values.kind).toBe("QUARRY");
    expect(rows.find((r) => r.key === "BLOCK_PLANT")?.values.kind).toBe("PLANT");
    expect(rows.find((r) => r.key === "P_FIXTURE_POUR")).toMatchObject({ protocol: false, values: { kind: "POUR_SITE", name: "Fixture Pour Site" } });
  });

  it("offers a Protocol Site Edit only, and a Saved Pour Site Edit and Remove (Req 6.2, 6.3, 6.6)", () => {
    const sites = part("sites");
    expect(sites.actions).toEqual(["add", "edit", "remove"]);
    const rows = rowsOf("sites", view());
    expect(rowActions(sites, rows.find((r) => r.key === "TAPANA_QTZ")!)).toEqual(["edit"]);
    expect(rowActions(sites, rows.find((r) => r.key === "P_FIXTURE_POUR")!)).toEqual(["edit", "remove"]);
  });

  it("offers Remove on a call sign only when nothing refers to it, and Retire or Restore otherwise (Req 5.7, 5.9, 5.11)", () => {
    const rows = rowsOf("callSigns", view());
    const used = rows.find((r) => r.key === "TD-01")!;
    const free = rows.find((r) => r.key === "TD-02")!;
    expect(isRemovable("callSigns", used)).toBe(false);
    expect(isRemovable("callSigns", free)).toBe(true);
    expect(rowActions(part("callSigns"), used)).toEqual(["edit", "retire"]);
    expect(rowActions(part("callSigns"), free)).toEqual(["edit", "retire", "remove"]);
    expect(rowActions(part("callSigns"), { ...used, retired: true })).toEqual(["edit", "restore"]);
  });

  it("offers Retire and Restore for return reasons but not for vehicle classes (Req 7.3)", () => {
    expect(part("vehicleClasses").actions).not.toContain("retire");
    expect(part("returnReasons").actions).toContain("retire");
    const classes = rowsOf("vehicleClasses", view());
    expect(rowActions(part("vehicleClasses"), classes.find((r) => r.key === "DUMP_TRUCK")!)).toEqual(["edit"]);
    expect(rowActions(part("vehicleClasses"), classes.find((r) => r.key === "READY_MIX")!)).toEqual(["edit", "remove"]);
  });

  it("counts references per table and leaves zero counts out", () => {
    const used = rowsOf("callSigns", view()).find((r) => r.key === "TD-01")!;
    expect(countLines(used.refs).map((l) => [l.label, l.count])).toEqual([["frames", 12], ["tickets", 3], ["trucks", 1]]);
    expect(countLines(used.open).map((l) => [l.label, l.count])).toEqual([["open tickets", 2], ["active hydration timers", 1]]);
    expect(countLines(used.open, true)).toHaveLength(3);
  });
});

describe("keys and values of a table entry (Req 5.1, 5.3, 6.4, 7.3)", () => {
  it("converts a call sign and a site code to upper case and checks the pattern", () => {
    expect(keyFromText("callSigns", " td-09 ", "Call sign")).toEqual({ key: "TD-09" });
    expect(keyFromText("callSigns", "toolongcallsign", "Call sign")).toHaveProperty("error");
    expect(keyFromText("callSigns", "A B", "Call sign")).toHaveProperty("error");
    expect(keyFromText("callSigns", "", "Call sign")).toEqual({ error: entityDialogCopy.keyEmpty("Call sign") });
    expect(keyFromText("sites", "yard_9", "Site code")).toEqual({ key: "YARD_9" });
    expect(keyFromText("sites", "yard-9", "Site code")).toHaveProperty("error");
  });

  it("accepts a return reason code from 1 to 255 only", () => {
    expect(keyFromText("returnReasons", "255", "Code")).toEqual({ key: "255" });
    expect(keyFromText("returnReasons", "0", "Code")).toHaveProperty("error");
    expect(keyFromText("returnReasons", "256", "Code")).toHaveProperty("error");
    expect(keyFromText("returnReasons", "0x10", "Code")).toHaveProperty("error");
  });

  it("turns typed text into the API number in the unit of the field, and leaves an optional field out (Req 7.7)", () => {
    const fields = part("vehicleClasses").fields;
    const r = valueFromDraft("vehicleClasses", fields, { kind: "DUMP", nominalTons: "18.5", minTons: "", maxTons: "30" });
    expect(r.errors).toEqual({});
    expect(r.value).toEqual({ kind: "DUMP", nominalTons: 18.5, maxTons: 30 });
  });

  it("names each field it cannot read, with its unit", () => {
    const fields = part("vehicleClasses").fields;
    const r = valueFromDraft("vehicleClasses", fields, { kind: "", nominalTons: "18,5", minTons: "-1", maxTons: "x" });
    expect(Object.keys(r.errors).sort()).toEqual(["kind", "maxTons", "minTons", "nominalTons"]);
    expect(r.errors.nominalTons).toContain("Nominal haul volume is not a number in yd³");
    expect(r.errors.minTons).toContain("outside the range");
    expect(r.errors.kind).toContain("not chosen");
    const empty = valueFromDraft("vehicleClasses", fields, blankDraft(fields));
    expect(empty.errors.nominalTons).toBe(entityDialogCopy.fieldEmpty("Nominal haul volume", "yd³"));
  });

  it("shows the READY_MIX class nominal field in m³ and keeps its stored value, and a DUMP class in yd³ (Req 8.10)", () => {
    const fields = part("vehicleClasses").fields;
    const nominal = fields.find((f) => f.key === "nominalTons")!;
    const mix = valueFromDraft("vehicleClasses", fields, { kind: "READY_MIX", nominalTons: "6.5", minTons: "", maxTons: "" });
    expect(mix.errors).toEqual({});
    expect(mix.value).toEqual({ kind: "READY_MIX", nominalTons: 6.5 });
    expect(valueFromDraft("vehicleClasses", fields, { kind: "READY_MIX", nominalTons: "x", minTons: "", maxTons: "" }).errors.nominalTons)
      .toContain("Nominal haul volume is not a number in m³");
    expect(draftOf(fields, { kind: "READY_MIX", nominalTons: 6.5 }).nominalTons).toBe("6.5");
    expect(cellText(nominal, 6.5, { kind: "READY_MIX" })).toBe("6.5\u00A0m³");
    expect(cellText(nominal, 16, { kind: "DUMP" })).toBe("16.0\u00A0yd³");
    expect(cellText(nominal, 16)).toBe("16.0\u00A0yd³");
    const mixForm = renderToStaticMarkup(createElement(EntityFields, {
      part: "vehicleClasses", fields, draft: { kind: "READY_MIX", nominalTons: "6.5", minTons: "", maxTons: "" }, onChange: () => undefined,
    }));
    expect(mixForm).toContain("Unit: cubic metres");
    const dumpForm = renderToStaticMarkup(createElement(EntityFields, {
      part: "vehicleClasses", fields, draft: { kind: "DUMP", nominalTons: "16.0", minTons: "8.0", maxTons: "24.0" }, onChange: () => undefined,
    }));
    expect(dumpForm).toContain("Unit: cubic yards");
    expect(dumpForm).not.toContain("Unit: cubic metres");
  });

  it("shows a call sign nominal field in the unit of its vehicle class, in the form, the table, the errors and the audit (Req 8.9, 8.10)", () => {
    const fields = part("callSigns").fields;
    const nominal = fields.find((f) => f.key === "nominalTons")!;
    const kinds = classKindsOf({ vehicleClasses: { DUMP_TRUCK: { kind: "DUMP", nominalTons: 16 }, MIXER: { kind: "READY_MIX", nominalTons: 6 } } });
    expect(kinds).toEqual({ DUMP_TRUCK: "DUMP", MIXER: "READY_MIX" });

    const form = (vehicleClass: string, classKinds?: typeof kinds) => renderToStaticMarkup(createElement(EntityFields, {
      part: "callSigns", fields, draft: { vehicleClass, nominalTons: "6.0" }, onChange: () => undefined, classKinds,
      selectOptions: { vehicleClass: ["DUMP_TRUCK", "MIXER"] },
    }));
    expect(form("MIXER", kinds)).toContain("Unit: cubic metres");
    expect(form("DUMP_TRUCK", kinds)).toContain("Unit: cubic yards");
    expect(form("MIXER")).toContain("Unit: cubic yards"); // no class kinds known: the dump unit

    expect(cellText(nominal, 6, { vehicleClass: "MIXER" }, kinds)).toBe("6.0\u00A0m³");
    expect(cellText(nominal, 16, { vehicleClass: "DUMP_TRUCK" }, kinds)).toBe("16.0\u00A0yd³");
    expect(describeAuditValue("callSigns", { vehicleClass: "MIXER", nominalTons: 6 }, kinds)).toBe("Vehicle class MIXER, Nominal haul volume 6.0\u00A0m³");
    expect(describeAuditValue("callSigns", { vehicleClass: "DUMP_TRUCK", nominalTons: 16 }, kinds)).toBe("Vehicle class DUMP_TRUCK, Nominal haul volume 16.0\u00A0yd³");

    const bad = valueFromDraft("callSigns", fields, { vehicleClass: "MIXER", nominalTons: "x" }, kinds);
    expect(bad.errors.nominalTons).toContain("not a number in m³");
    expect(valueFromDraft("callSigns", fields, { vehicleClass: "DUMP_TRUCK", nominalTons: "x" }, kinds).errors.nominalTons).toContain("not a number in yd³");
    // The stored number is the same in both units.
    expect(valueFromDraft("callSigns", fields, { vehicleClass: "MIXER", nominalTons: "6.5" }, kinds).value).toEqual({ vehicleClass: "MIXER", nominalTons: 6.5 });
  });

  it("round-trips the loaded value of every form part through its draft (Req 7.6, 7.7)", () => {
    const v = view();
    for (const p of PARTS.filter((x) => x.kind === "form")) {
      const entities = formEntities(p, v);
      expect(entities, p.id).not.toBeNull();
      for (const [key, values] of Object.entries(entities!)) {
        const draft = draftOf(p.fields, values);
        const back = valueFromDraft(p.id, p.fields, draft);
        expect(back.errors, `${p.id} ${key}`).toEqual({});
        for (const f of p.fields) expect(back.value[f.key], `${p.id} ${key} ${f.key}`).toEqual(values[f.key]);
      }
    }
  });

  it("finds the entities of a form that differ from the loaded values", () => {
    const p = part("loadingSites");
    const entities = formEntities(p, view())!;
    const original = Object.fromEntries(Object.entries(entities).map(([k, e]) => [k, draftOf(p.fields, e)]));
    const edited = structuredClone(original);
    expect(changedEntities(original, edited, p.entityKeys!)).toEqual([]);
    edited.MARACAS_LMS!.freeMinutes = "45";
    expect(changedEntities(original, edited, p.entityKeys!)).toEqual(["MARACAS_LMS"]);
    expect(sameDraft({ a: "1" }, { a: "1" })).toBe(true);
  });

  it("lists 12 low stock thresholds and 8 status labels as one entity each (Req 7.6, 7.8)", () => {
    expect(Object.keys(formEntities(part("lowStock"), view())!)).toHaveLength(12);
    expect(Object.keys(formEntities(part("statusLabels"), view())!)).toHaveLength(8);
    expect(formEntities(part("map"), view())!["1"]).toMatchObject({ west: expect.any(Number), north: expect.any(Number) });
    expect(formEntities(part("hydration"), view({ config: {} }))).toBeNull();
  });
});

describe("answers of a change (Req 10.6, 10.7, 5.10)", () => {
  const call = (status: number, body: unknown) => ({ ok: false as const, error: describeFailure(status, body, null, "other", NOW) });

  it("puts a 422 message on the field it names and the rest on the form", () => {
    const o = classifyOutcome(call(422, {
      error: "Change is invalid", code: "INVALID", errors: [
        { part: "callSigns", entity: "TD-01", field: "callSigns.TD-01.nominalTons", message: "callSigns.TD-01.nominalTons is below the class minTons" },
        { part: "callSigns", entity: "TD-01", field: "callSigns.TD-01", message: "callSigns.TD-01 references unknown vehicle class X" },
        { part: "callSigns", entity: "TD-01", field: "map.bounds", message: "map.bounds must lie within latitude -90 to 90" },
      ],
    }), { part: part("callSigns"), entity: "TD-01" });
    expect(o.kind).toBe("invalid");
    if (o.kind !== "invalid") return;
    expect(Object.keys(o.errors.fields).sort()).toEqual(["nominalTons", "vehicleClass"]);
    expect(o.errors.form).toHaveLength(1);
  });

  it("puts a position outside the map bounds on the latitude field (Req 6.9)", () => {
    const e = mapChangeErrors(part("sites"), "P1", [{ part: "sites", entity: "P1", field: "savedSites.P1", message: "savedSites.P1 is outside map.bounds" }]);
    expect(e.fields.lat).toContain("outside map.bounds");
  });

  it("puts a message about the only field of a fixed entity on that field", () => {
    const e = mapChangeErrors(part("lowStock"), "BLOCK_PLANT|QUARTZITE", [
      { part: "lowStock", entity: "BLOCK_PLANT|QUARTZITE", field: "lowStockTons.BLOCK_PLANT.QUARTZITE", message: "lowStockTons.BLOCK_PLANT.QUARTZITE must be a multiple of 0.1" },
    ]);
    expect(Object.keys(e.fields)).toEqual(["tons"]);
  });

  it("reports a version conflict with the actor and time and offers the reload; it never says saved (Req 10.7)", () => {
    const o = classifyOutcome(call(409, { error: "x", code: "CONFLICT", currentVersion: 9, lastActor: "ann", lastAt: "2025-03-12T18:00:00Z" }), { part: part("map") });
    expect(o).toMatchObject({ kind: "conflict", currentVersion: 9, lastActor: "ann" });
    if (o.kind !== "conflict") return;
    expect(o.message).toContain("by ann");
    expect(o.message).toContain("14:00:00 AST (UTC-4)");
    const html = renderToStaticMarkup(createElement(ConflictNotice, { message: o.message, onReload: noop }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-part="reload"');
    expect(text(html)).toContain(conflictCopy.reload);
    expect(text(html)).toContain(conflictCopy.reloadNote);
    // The time of the latest change is set in the monospace face.
    expect(html).toMatch(/data-part="time"[^>]*>14:00:00 AST \(UTC-4\)</);
  });

  it("asks for a confirmation on CONFIRM_REQUIRED and keeps the other 409 as a refusal with counts", () => {
    expect(classifyOutcome(call(409, { error: "Call sign TD-01 has open work.", code: "CONFIRM_REQUIRED" }), { part: part("callSigns") }))
      .toEqual({ kind: "confirm", message: "Call sign TD-01 has open work." });
    const refused = classifyOutcome(call(409, { error: "Call sign TD-01 is referenced.", code: "CALL_SIGN_REFERENCED", counts: { frames: 3, trucks: 0 } }), { part: part("callSigns") });
    expect(refused).toMatchObject({ kind: "failed", code: "CALL_SIGN_REFERENCED", counts: { frames: 3, trucks: 0 } });
  });

  it("maps a taken site code and name onto their fields, a lost connection to offline and a 401 to the session", () => {
    expect(classifyOutcome(call(409, { error: "Site code X exists.", code: "SITE_CODE_TAKEN" }), { part: part("sites") }))
      .toMatchObject({ kind: "invalid", errors: { fields: { code: "Site code X exists." } } });
    expect(classifyOutcome(call(422, { error: "Name taken.", code: "SITE_NAME_TAKEN" }), { part: part("sites") }))
      .toMatchObject({ kind: "invalid", errors: { fields: { name: "Name taken." } } });
    expect(classifyOutcome({ ok: false, error: { status: 0, kind: "network", message: adminMessages.network } }, { part: part("map") }).kind).toBe("offline");
    expect(classifyOutcome(call(401, {}), { part: part("map") }).kind).toBe("session");
    expect(classifyOutcome({ ok: true, data: { version: 8, changed: true } }, { part: part("map") })).toEqual({ kind: "saved", version: 8, changed: true });
  });
});

describe("entity dialog and singleton form markup (task 17.6, Req 10.6)", () => {
  const base = {
    part: part("callSigns"), mode: "add" as const, entityKey: "", protocol: false, keyText: "", onKeyChange: noop, draft: blankDraft(part("callSigns").fields),
    onChange: noop, selectOptions: { vehicleClass: ["DUMP_TRUCK", "READY_MIX"] }, busy: false, conflict: null, error: null, onSubmit: noop, onCancel: noop,
  };

  it("asks for the key of a new entry and shows the key of an existing entry read-only, with no rename (Req 5.6)", () => {
    const add = renderToStaticMarkup(createElement(EntityFormView, { ...base, errors: { fields: {}, form: [] } }));
    expect(add).toContain('name="callSign"');
    expect(add).not.toMatch(/readonly/i);
    const edit = renderToStaticMarkup(createElement(EntityFormView, {
      ...base, mode: "edit", entityKey: "TD-01", draft: { vehicleClass: "DUMP_TRUCK", nominalTons: "" }, errors: { fields: {}, form: [] },
    }));
    expect(edit).toMatch(/<input[^>]*readOnly=""[^>]*name="callSign"/);
    expect(edit).toContain('value="TD-01"');
    expect(text(edit)).toContain(formLabels.permanentKey);
  });

  it("marks the fields in error, reads only the later ones as alerts, and keeps the first in tab order (Req 10.6)", () => {
    const errors = { key: "Call sign is empty. Enter a call sign.", fields: { vehicleClass: "Vehicle class is not chosen. Choose one.", nominalTons: "Nominal haul volume is not a number in yd³. Enter a whole number." }, form: [] };
    const html = renderToStaticMarkup(createElement(EntityFormView, { ...base, errors }));
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(3);
    // The key field takes focus, so its message is its description. The two later messages are live alerts.
    expect(html.match(/role="alert"/g)).toHaveLength(2);
    expect(html.indexOf('name="callSign"')).toBeLessThan(html.indexOf('data-part="fields"'));
    expect(text(html)).toContain(errors.key);
  });

  it("states that a Protocol Site's code and type are fixed (Req 6.2)", () => {
    const html = renderToStaticMarkup(createElement(EntityFormView, {
      ...base, part: part("sites"), mode: "edit", entityKey: "TAPANA_QTZ", protocol: true,
      draft: { kind: "QUARRY", name: "Tapana", lat: "10.6", lon: "-61.3" }, errors: { fields: {}, form: [] },
    }));
    expect(text(html)).toContain("Protocol Site");
    expect(html).toMatch(/<input[^>]*readOnly=""[^>]*name="kind"/);
  });

  it("finds the first field in error of a form over several entities by entity and field order", () => {
    const p = part("loadingSites");
    const order = p.entityKeys!;
    expect(firstErrorField(p, order, { MARACAS_LMS: { freeMinutes: "x" }, TAPANA_QTZ: { ratePerMinuteTTD: "y" } }))
      .toEqual({ entity: "TAPANA_QTZ", field: "ratePerMinuteTTD" });
    expect(firstErrorField(p, order, {})).toBeUndefined();
  });

  it("shows the unit and range of a value, Save and Revert, and whether changes are unsaved (Req 7.7, 7.10, 10.4)", () => {
    const p = part("tickets");
    const draft = { "1": draftOf(p.fields, formEntities(p, view())!["1"]!) };
    const html = renderToStaticMarkup(createElement(SingletonFormView, {
      part: p, order: ["1"], draft, errors: {}, formErrors: [], onChange: noop, onSubmit: noop, onRevert: noop, dirty: true, busy: false,
      conflict: null, error: null, status: null,
    }));
    expect(text(html)).toContain("Allowed: 16 to 248 bytes.");
    expect(html).toContain("bytes</span>");
    expect(text(html)).toContain(formLabels.save);
    expect(text(html)).toContain(formLabels.revert);
    expect(text(html)).toContain(formLabels.unsavedChanges);
    expect(html).toContain('data-dirty="true"');
  });

  it("keeps focus on Save while it saves and shows a version conflict with the reload", () => {
    const p = part("map");
    const html = renderToStaticMarkup(createElement(SingletonFormView, {
      part: p, order: ["1"], draft: { "1": draftOf(p.fields, formEntities(p, view())!["1"]!) }, errors: {}, formErrors: [], onChange: noop,
      onSubmit: noop, onRevert: noop, dirty: true, busy: true, conflict: { message: "The configuration changed by ann.", onReload: noop }, error: null, status: null,
    }));
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-part="save"/);
    expect(html).not.toMatch(/<button[^>]*\sdisabled=/);
    expect(html).toContain('data-part="conflict"');
  });
});

describe("confirmation dialog (task 17.6, Req 5.10, 10.8, 10.14, 25.10)", () => {
  const body = (over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(ConfirmBody, {
    message: "Call sign TD-01 leaves the lists.", confirmLabel: "RETIRE", onConfirm: noop, onCancel: noop, ...over,
  }));

  it("shows the reference counts the server read and the confirm and cancel buttons (Req 10.8)", () => {
    const used = rowsOf("callSigns", view()).find((r) => r.key === "TD-01")!;
    const html = body({ references: countLines(used.refs) });
    expect(html).toContain('data-screen="SettingsConfirm"');
    expect(text(html)).toContain(confirmCopy.referencesHeading);
    expect(html).toMatch(/data-count="frames"[^>]*><span>frames<\/span><span[^>]*>12</);
    expect(html).toMatch(/data-count="tickets"[^>]*><span>tickets<\/span><span[^>]*>3</);
    expect(html).toContain('data-part="confirm"');
    expect(html).toContain('data-part="cancel"');
  });

  it("lists the open tickets and active timers of a call sign that is retired (Req 5.10)", () => {
    const used = rowsOf("callSigns", view()).find((r) => r.key === "TD-01")!;
    const html = body({ openWork: countLines(used.open), note: confirmCopy.requiredNote, confirmLabel: confirmCopy.confirmAnyway });
    expect(text(html)).toContain(confirmCopy.openWorkHeading);
    expect(html).toMatch(/data-count="open_tickets"[^>]*><span>open tickets<\/span><span[^>]*>2</);
    expect(html).toMatch(/data-count="active_hydration_timers"[^>]*><span>active hydration timers<\/span><span[^>]*>1</);
    expect(text(html)).toContain(confirmCopy.requiredNote);
    expect(text(html)).toContain("RETIRE ANYWAY");
  });

  it("says that nothing refers to an entry that has no references", () => {
    expect(text(body({ references: [] }))).toContain(confirmCopy.noReferences);
  });

  it("offers the discard of unsaved changes with Keep editing as the cancel (Req 10.14)", () => {
    const html = body({ message: confirmCopy.discardMessage("Beacon"), confirmLabel: confirmCopy.discardConfirm, cancelLabel: confirmCopy.discardCancel });
    expect(text(html)).toContain("Beacon has changes that are not saved. Leaving discards them.");
    expect(text(html)).toContain("DISCARD CHANGES");
    expect(text(html)).toContain("KEEP EDITING");
  });

  it("shows a refusal on the dialog and keeps focus on the button while working", () => {
    const err = body({ error: "At least one enabled administrator must remain.", busy: true });
    expect(err).toContain('role="alert"');
    expect(err).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-part="confirm"/);
    expect(text(err)).toContain("At least one enabled administrator must remain.");
  });

  it("is registered as screen SettingsConfirm with its module", () => {
    const entry = SCREENS.find((s) => s.id === "SettingsConfirm");
    expect(entry).toEqual({ id: "SettingsConfirm", app: "dashboard", module: "src/dashboard/settings/ConfirmDialog.tsx" });
    expect(existsSync(entry!.module)).toBe(true);
    expect(existsSync("docs/ui-review/SettingsConfirm.md")).toBe(true);
  });
});

describe("Accounts (task 17.7, Req 25.1, 25.4, 25.10)", () => {
  it("shows the Temporary Password once with a copy action and says it cannot be shown again (Req 25.4)", () => {
    const html = renderToStaticMarkup(createElement(TempPasswordBody, {
      username: "bob", password: "K7mQ2xVd9PaRt4Wz", copy: "idle", onCopy: noop, onClose: noop,
    }));
    expect(html).toContain("K7mQ2xVd9PaRt4Wz");
    expect(html).toMatch(/<code[^>]*data-part="temp-password"/);
    expect(text(html)).toContain(tempPasswordCopy.once);
    expect(text(html)).toContain("cannot be shown again");
    expect(html).toContain('data-part="copy"');
    expect(text(html)).toContain(tempPasswordCopy.copy);
  });

  it("renders nothing of the password when the dialog is closed", () => {
    const html = renderToStaticMarkup(createElement(TempPasswordDialog, { secret: null, onClose: noop }));
    expect(html).not.toContain("temp-password");
    expect(html).toBe("");
  });

  it("keeps the Temporary Password out of storage and logs (Req 25.4)", () => {
    for (const file of ["TempPasswordDialog.tsx", "AccountsView.tsx"]) {
      const src = readFileSync(`src/dashboard/settings/${file}`, "utf8");
      expect(src, file).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|console\.|history\.(push|replace)State|location\.(hash|search)/);
    }
    // The password is a prop of the dialog, not state of it.
    const dialog = readFileSync("src/dashboard/settings/TempPasswordDialog.tsx", "utf8");
    expect(dialog).not.toMatch(/useState<[^>]*[Pp]assword/);
    expect(dialog).not.toMatch(/useRef/);
  });

  it("names the sign-out in the confirmation of the own account and not in another account's (Req 25.10)", () => {
    const own = confirmFor("disable", "ann", true);
    expect(own.message).toContain("signs you out");
    expect(own.label).toBe(accountsCopy.confirmOwnDisable);
    expect(confirmFor("delete", "ann", true).message).toContain("signs you out");
    expect(confirmFor("delete", "ann", true).label).toBe("DELETE AND SIGN OUT");
    expect(confirmFor("disable", "bob", false).message).not.toContain("signs you out");
    expect(confirmFor("enable", "bob", false).danger).toBe(false);
    expect(confirmFor("reset", "bob", false).message).toContain("Temporary Password");
  });

  it("shows the Lockout end only while it lies ahead, in 24-hour time", () => {
    const row = (lockedUntil?: string): AccountRow => ({ username: "bob", enabled: true, mustChangePassword: false, createdBy: "ann", ...(lockedUntil ? { lockedUntil } : {}) });
    expect(lockoutText(row("2025-03-12T22:05:09Z"), NOW)).toBe("2025-03-12 18:05:09");
    expect(lockoutText(row("2025-03-12T18:00:00Z"), NOW)).toBe(accountsCopy.notLocked);
    expect(lockoutText(row(), NOW)).toBe(accountsCopy.notLocked);
  });

  it("asks for an Admin Username and shows its message under the field", () => {
    const html = renderToStaticMarkup(createElement(CreateFormView, {
      username: "", onUsernameChange: noop, error: accountsCopy.usernameEmpty, busy: false, onSubmit: noop, onCancel: noop,
    }));
    expect(html).toContain('name="username"');
    expect(html).toContain('aria-invalid="true"');
    expect(text(html)).toContain(accountsCopy.usernameEmpty);
    expect(text(html)).toContain(accountsCopy.create);
  });

  it("shows the refusal to remove the last enabled administrator from the server's message", () => {
    const e: AdminError = describeFailure(409, { error: "At least one enabled administrator must remain. Enable another account first.", code: "LAST_ENABLED_ADMIN" }, null, "other", NOW);
    expect(e).toMatchObject({ kind: "other", status: 409, code: "LAST_ENABLED_ADMIN" });
    const html = renderToStaticMarkup(createElement(ConfirmBody, { message: "m", confirmLabel: "DISABLE", error: e.message, onConfirm: noop, onCancel: noop }));
    expect(text(html)).toContain("At least one enabled administrator must remain");
  });
});

describe("audit view (task 17.8, Req 11.5-11.7)", () => {
  it("turns a date of Port of Spain into UTC bounds of the whole day", () => {
    expect(dayStartIso("2025-03-12")).toBe("2025-03-12T04:00:00Z");
    expect(dayEndIso("2025-03-12")).toBe("2025-03-13T03:59:59Z");
    expect(parseDateText("2025-02-30")).toBeNull();
    expect(parseDateText("12/03/2025")).toBeNull();
    expect(queryOf({ ...EMPTY_FILTER, part: "map", actor: " ann ", from: "2025-03-12" })).toEqual({ part: "map", actor: "ann", from: "2025-03-12T04:00:00Z" });
  });

  it("refuses a bad date and a range that ends before it starts", () => {
    expect(validateFilter({ ...EMPTY_FILTER, from: "tomorrow" }).from).toBe(auditCopy.filters.dateInvalid("From date"));
    expect(validateFilter({ ...EMPTY_FILTER, from: "2025-03-12", to: "2025-03-11" }).from).toBe(auditCopy.filters.dateOrder);
    expect(validateFilter({ ...EMPTY_FILTER, from: "2025-03-12", to: "2025-03-12" })).toEqual({});
  });

  it("shows old and new values with the labels and units of the Settings forms (Req 11.7)", () => {
    expect(describeAuditValue("vehicleClasses", { kind: "DUMP", nominalTons: 20, minTons: 5, maxTons: 30 }))
      .toBe("Kind DUMP, Nominal haul volume 20.0\u00A0yd³, Minimum haul volume 5.0\u00A0yd³, Maximum haul volume 30.0\u00A0yd³");
    // A ready-mix class shows its nominal value in m³ with the stored number unchanged (haul-cubic-yards Req 8.10).
    expect(describeAuditValue("vehicleClasses", { kind: "READY_MIX", nominalTons: 6 })).toBe("Kind READY_MIX, Nominal haul volume 6.0\u00A0m³");
    expect(describeAuditValue("loadingSites", { freeMinutes: 60, ratePerMinuteTTD: 12.5 })).toBe("Free time 60\u00A0min, Demurrage rate 12.50\u00A0TTD/min");
    expect(describeAuditValue("callSigns", { vehicleClass: "DUMP_TRUCK", retired: true })).toBe("Vehicle class DUMP_TRUCK, retired yes");
    expect(describeAuditValue("ACCOUNT", { enabled: false, username: "bob" })).toBe("enabled no, username bob");
    expect(describeAuditValue("map", null)).toBe(auditCopy.noValue);
  });

  it("states the time zone and has the four filters", () => {
    expect(auditCopy.zoneHeader).toContain("24-hour");
    expect(auditCopy.zoneHeader).toContain("America/Port_of_Spain");
    const html = renderToStaticMarkup(createElement(AuditFilters, { filter: EMPTY_FILTER, errors: {}, onChange: noop, onApply: noop, onClear: noop }));
    for (const l of ["Part", "Entity key", "Actor", "From date", "To date"]) expect(text(html)).toContain(l);
    expect(text(html)).toContain(auditCopy.filters.apply);
    const bad = renderToStaticMarkup(createElement(AuditFilters, { filter: EMPTY_FILTER, errors: { from: "From date is not a date." }, onChange: noop, onApply: noop, onClear: noop }));
    expect(bad).toContain('aria-invalid="true"');
  });
});

describe("states and times in the text (task 17.9, UI-43.4)", () => {
  it("names the form and the condition in every state (Req 10.13)", () => {
    expect(stateCopy.loading("Beacon")).toContain("Beacon");
    expect(stateCopy.loading("Beacon")).toContain("loading");
    expect(stateCopy.error("Beacon", "x")).toContain("could not be read");
    expect(stateCopy.offline("Beacon")).toContain("no connection");
    expect(stateCopy.emptyTable("Call signs", "callSigns")).toBe("Call signs: no call signs are stored. Add a call sign.");
    expect(stateCopy.emptyForm("Beacon")).toContain("no values");
    expect(stateCopy.saveOffline("Beacon")).toContain("nothing was saved");
  });

  it("names the Config Source in its banner (Req 10.12)", () => {
    expect(sourceBanner.heading("SNAPSHOT")).toBe("CONFIG SOURCE SNAPSHOT");
    expect(sourceBanner.SNAPSHOT).toContain("Last Known Configuration Snapshot");
    expect(sourceBanner.SEED_FILE).toContain("Seed File");
  });

  it("sets every time of a message in the monospace face", () => {
    const html = renderToStaticMarkup(createElement(MonoTimes, { text: "Try again at 18:05:09 AST (UTC-4), or reset. Changed 2025-03-12 14:05." }));
    expect(html.match(/data-part="time"/g)).toHaveLength(2);
    expect(html).toContain(">18:05:09 AST (UTC-4)<");
    expect(html).toContain(">2025-03-12 14:05<");
    // The words are unchanged: only the times get their own span.
    expect(html.replace(/<[^>]+>/g, "")).toBe("Try again at 18:05:09 AST (UTC-4), or reset. Changed 2025-03-12 14:05.");
  });
});
