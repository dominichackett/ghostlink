import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { ALERT_TYPE_NAMES, AlertStore, orderAlerts, severityOf } from "../../src/ui/alerts/severity";

// Feature: radio-kiro, Property 62: Alerts are ordered by severity and persist until resolved or acknowledged
// **Validates: Requirements 46.6, 46.7**

const RANK = { critical: 0, warning: 1, info: 2 } as const;
const typeArb = fc.constantFrom(...ALERT_TYPE_NAMES);

describe("Property 62: alert ordering and persistence", () => {
  it("severityOf returns exactly one known severity and orderAlerts sorts by severity then age", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ type: typeArb, createdMs: fc.integer({ min: 0, max: 1_000_000 }) }), { maxLength: 40 }),
        (raw) => {
          const alerts = raw.map((a, i) => ({ id: `a${i}`, ...a }));
          for (const a of alerts) expect(["info", "warning", "critical"]).toContain(severityOf(a.type));
          const out = orderAlerts(alerts);
          expect(out).toHaveLength(alerts.length);
          expect(new Set(out.map((a) => a.id))).toEqual(new Set(alerts.map((a) => a.id)));
          for (let i = 1; i < out.length; i++) {
            const p = out[i - 1], c = out[i];
            const rp = RANK[severityOf(p.type)], rc = RANK[severityOf(c.type)];
            expect(rp).toBeLessThanOrEqual(rc);
            if (rp === rc) expect(p.createdMs).toBeLessThanOrEqual(c.createdMs);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("the active list holds an alert iff it was added and neither resolved nor acknowledged", () => {
    const opArb = fc.oneof(
      fc.record({ op: fc.constant("add" as const), id: fc.integer({ min: 0, max: 7 }), type: typeArb, createdMs: fc.integer({ min: 0, max: 1000 }) }),
      fc.record({ op: fc.constant("resolve" as const), id: fc.integer({ min: 0, max: 7 }) }),
      fc.record({ op: fc.constant("ack" as const), id: fc.integer({ min: 0, max: 7 }) }),
    );
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 60 }), (ops) => {
        const store = new AlertStore();
        const model = new Map<string, "ACTIVE" | "ACKNOWLEDGED">();
        let now = 0;
        for (const o of ops) {
          const id = `x${o.id}`;
          now += 1;
          if (o.op === "add") {
            store.upsert({ id, type: o.type, createdMs: o.createdMs, subject: id, detail: "d" });
            if (!model.has(id)) model.set(id, "ACTIVE");
          } else if (o.op === "resolve") {
            store.resolve(id);
            model.delete(id);
          } else {
            store.acknowledge(id, now);
            if (model.get(id) === "ACTIVE") model.set(id, "ACKNOWLEDGED");
          }
          const snap = store.getSnapshot();
          const active = snap.active.map((a) => a.id).sort();
          const expected = [...model].filter(([, s]) => s === "ACTIVE").map(([k]) => k).sort();
          expect(active).toEqual(expected);
          const ackIds = snap.acknowledged.map((a) => a.id).sort();
          expect(ackIds).toEqual([...model].filter(([, s]) => s === "ACKNOWLEDGED").map(([k]) => k).sort());
          const ordered = orderAlerts(snap.active);
          expect(snap.active.map((a) => a.id)).toEqual(ordered.map((a) => a.id));
        }
      }),
      { numRuns: 200 },
    );
  });
});
