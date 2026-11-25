import { describe, expect, it } from "vitest";
import { formatQuantity } from "../../src/copy/format";
import { pourMessages, pourValuesLine } from "../../src/copy/terms";
import { MAX_SIGNEE_LEN } from "../../src/protocol/constants";
import { StatusCode } from "../../src/protocol/types";
import { STORE } from "../../src/driver/outbox";
import type { DriverController } from "../../src/driver/ui/driver-controller";
import { setupDriver } from "./helpers/ready-mix-fixtures";

/**
 * Task 18.6: Driver App ready-mix flow, end to end through DriverController.
 *
 * Already covered elsewhere, not repeated here:
 *  - Button set per Vehicle Class (four versus seven): driver-controller.test.ts "dump truck: four buttons. ready-mix: seven",
 *    button-set.test.ts and button-set.property.test.ts (Req 5.1, 5.2, 5.11, 5.12).
 *  - Pour Complete Screen prefill (poured = ticket volume, returned 0.0, no reason) and one-tap confirm:
 *    driver-controller.test.ts "prefills the ticket volume..." and "a valid prefill completes with one confirm";
 *    pour-entry-screen.test.ts markup (Req 35.3, 35.9).
 *  - Override arithmetic of the displayed Volume Returned: pour-entry-screen.test.ts "Volume Returned follows the Volume
 *    Poured until overridden" and pour-default-returned.property.test.ts (Req 35.3).
 *  - Per-code messages and the values line at the validator: pour-entry-screen.test.ts, pour-validation.test.ts (Req 35.10).
 *  - Persisted entry prefill: driver-controller.test.ts "prefills a persisted entry on a later tap" (Req 35.14).
 *  - No-ticket notice and the ticket 0 frame: driver-controller.test.ts "with no ticket and no entry the notice opens".
 *  - Last Poured Ticket in the store: ticket-ref-store.test.ts and ticket-ref-frames.property.test.ts (Req 5.14).
 */

const nb = (s: string) => s.replace(/\u00A0/g, " ");
const m3 = (tenths: number) => formatQuantity(tenths, "m³");
const TICKET_TENTHS = 60;
const MAX_TOTAL_TENTHS = 65; // ticket volume plus the configured tolerance of 0.5 m³

type Entry = Parameters<DriverController["confirmPourEntry"]>[0];
const entry = (over: Partial<Entry> = {}): Entry => ({
  pouredTenths: TICKET_TENTHS,
  returnedTenths: 0,
  reasonCode: null,
  signee: "",
  ...over,
});

async function openPour() {
  const h = setupDriver("MIX-01");
  await h.start();
  await h.deliverTicket();
  expect(await h.c.tapStatus(StatusCode.POUR_COMPLETE)).toEqual({ kind: "open", screen: "pourEntry" });
  return h;
}

const pourFrames = (h: Awaited<ReturnType<typeof openPour>>) => h.frames().filter((f) => f.body.status === StatusCode.POUR_COMPLETE);

describe("override keeps the Volume Returned (Req 35.5, 35.6)", () => {
  it("sends the overridden Volume Returned, not ticket minus poured", async () => {
    const h = await openPour();
    // Poured 4.5 would default to 1.5 returned. The driver overrode it to 1.0.
    const r = await h.c.confirmPourEntry(entry({ pouredTenths: 45, returnedTenths: 10, reasonCode: 3 }));
    expect(r.kind).toBe("sent");
    expect(pourFrames(h)[0].body.payload).toMatchObject({ pouredTenths: 45, returnedTenths: 10, reasonCode: 3 });
  });

  it("accepts a returned volume that does not add up to the ticket while the total stays within the maximum", async () => {
    const h = await openPour();
    const r = await h.c.confirmPourEntry(entry({ pouredTenths: 60, returnedTenths: 5, reasonCode: 6 }));
    expect(r.kind).toBe("sent");
    expect(pourFrames(h)[0].body.payload).toMatchObject({ pouredTenths: 60, returnedTenths: 5 });
  });
});

describe("reason buttons are required above zero returned (Req 35.7, 35.8)", () => {
  it("blocks a Volume Returned above zero without a reason, with the REASON message, and sends nothing", async () => {
    const h = await openPour();
    for (const reasonCode of [null, 0]) {
      const r = await h.c.confirmPourEntry(entry({ pouredTenths: 50, returnedTenths: 10, reasonCode }));
      expect(r).toMatchObject({ kind: "invalid", error: "REASON", message: pourMessages.REASON(m3(10)) });
    }
    expect(pourFrames(h)).toHaveLength(0); // the Ticket ACK from delivery is the only frame sent
  });

  it("rejects a reason code that is not in the configured list", async () => {
    const h = await openPour();
    const r = await h.c.confirmPourEntry(entry({ pouredTenths: 50, returnedTenths: 10, reasonCode: 99 }));
    expect(r).toMatchObject({ kind: "invalid", error: "REASON" });
    expect(pourFrames(h)).toHaveLength(0); // the Ticket ACK from delivery is the only frame sent
  });

  it("accepts every configured reason once something was returned", async () => {
    const h = await openPour();
    const codes = h.c.pourEntryDefaults()!.reasons.map((x) => x.code);
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      expect((await h.c.confirmPourEntry(entry({ pouredTenths: 50, returnedTenths: 10, reasonCode: code }))).kind).toBe("sent");
      await h.c.tapStatus(StatusCode.POUR_COMPLETE); // reopens the persisted entry
    }
    expect(pourFrames(h).map((f) => (f.body.payload as { reasonCode: number }).reasonCode)).toEqual(codes);
  });
});

describe("invalid entry message and no transmission (Req 35.10)", () => {
  const cases: Array<[string, Partial<Entry>, () => string]> = [
    ["VOLUME", { pouredTenths: -1 }, () => pourMessages.VOLUME(m3(-1), m3(0))],
    ["TOTAL", { pouredTenths: 66 }, () => pourMessages.TOTAL()],
    ["REASON", { pouredTenths: 40, returnedTenths: 20 }, () => pourMessages.REASON(m3(20))],
    ["SIGNEE", { signee: "x".repeat(MAX_SIGNEE_LEN + 1) }, () => pourMessages.SIGNEE(MAX_SIGNEE_LEN + 1, MAX_SIGNEE_LEN)],
  ];

  for (const [error, over, message] of cases) {
    it(`${error}: message names only the failed rule, values line lists all four values, nothing is sent or stored`, async () => {
      const h = await openPour();
      const input = entry(over);
      const r = await h.c.confirmPourEntry(input);
      expect(r.kind).toBe("invalid");
      if (r.kind !== "invalid") return;
      expect(r.error).toBe(error);
      expect(nb(r.message)).toBe(nb(message()));
      expect(nb(r.valuesLine)).toBe(
        nb(pourValuesLine(m3(input.pouredTenths as number), m3(input.returnedTenths as number), m3(TICKET_TENTHS), m3(MAX_TOTAL_TENTHS))),
      );
      expect(r.message).not.toContain(r.valuesLine);

      expect(pourFrames(h)).toHaveLength(0); // the Ticket ACK from delivery is the only frame sent
      expect(await h.outboxStore.get(STORE.pourEntries, 10482)).toBeUndefined();
      expect(h.c.getSnapshot().activeTicket?.ticketId).toBe(10482);
      expect(h.c.pourEntryDefaults()).not.toBeNull(); // the screen stays open
    });
  }

  it("a corrected entry is then sent", async () => {
    const h = await openPour();
    expect((await h.c.confirmPourEntry(entry({ pouredTenths: 66 }))).kind).toBe("invalid");
    expect((await h.c.confirmPourEntry(entry({ pouredTenths: 65 }))).kind).toBe("sent");
    expect(pourFrames(h)).toHaveLength(1);
  });
});

describe("persisted entry re-sent with a new Sequence Number (Req 35.14)", () => {
  it("re-sends the stored entry unchanged under a higher Sequence Number and a different Frame ID", async () => {
    const h = await openPour();
    const stored = entry({ pouredTenths: 45, returnedTenths: 15, reasonCode: 4, signee: "A. Ali" });
    await h.c.confirmPourEntry(stored);
    expect(await h.outboxStore.get(STORE.pourEntries, 10482)).toBeDefined();

    expect(await h.c.tapStatus(StatusCode.POUR_COMPLETE)).toEqual({ kind: "open", screen: "pourEntry" });
    expect(h.c.pourEntryDefaults()?.prefill).toMatchObject({ ...stored, persisted: true });
    expect((await h.c.confirmPourEntry(stored)).kind).toBe("sent");

    const [first, second] = pourFrames(h);
    expect(second.header.seq).not.toBe(first.header.seq);
    expect(second.header.seq).toBeGreaterThan(first.header.seq);
    expect(second.body.payload).toEqual(first.body.payload);
  });
});

describe("no-ticket pour (Req 35.15)", () => {
  it("sends ticket 0, revision 0, 0.0 and 0.0 with reason NONE, and leaves RETURNED_TO_PLANT at 0/0", async () => {
    const h = setupDriver("MIX-01");
    await h.start();
    expect(await h.c.tapStatus(StatusCode.POUR_COMPLETE)).toEqual({ kind: "open", screen: "noTicketNotice" });
    expect(h.posts).toHaveLength(0);
    await h.c.confirmNoTicketPour();
    expect(pourFrames(h)).toHaveLength(1);
    expect(pourFrames(h)[0].body.payload).toEqual({
      ticketId: 0,
      revision: 0,
      pouredTenths: 0,
      returnedTenths: 0,
      reasonCode: 0,
      signee: "",
    });
    await h.c.tapStatus(StatusCode.RETURNED_TO_PLANT);
    expect(h.frames().at(-1)!.body.payload).toEqual({ ticketId: 0, revision: 0 });
  });
});

describe("Last Poured Ticket and RETURNED_TO_PLANT (Req 5.14)", () => {
  it("a confirmed pour makes RETURNED_TO_PLANT carry that ticket once, then 0/0, while a newer Active Ticket is untouched", async () => {
    const h = await openPour();
    await h.c.confirmPourEntry(entry());
    expect(h.c.getSnapshot().activeTicket).toBeNull();

    await h.deliverTicket({ ticketId: 10490, revision: 1 });
    expect(h.c.getSnapshot().activeTicket?.ticketId).toBe(10490);

    await h.c.tapStatus(StatusCode.RETURNED_TO_PLANT);
    expect(h.frames().at(-1)!.body.payload).toEqual({ ticketId: 10482, revision: 1 });
    await h.c.tapStatus(StatusCode.RETURNED_TO_PLANT);
    expect(h.frames().at(-1)!.body.payload).toEqual({ ticketId: 0, revision: 0 });
    expect(h.c.getSnapshot().activeTicket?.ticketId).toBe(10490);
  });

  it("RETURNED_TO_PLANT before any pour carries 0/0", async () => {
    const h = setupDriver("MIX-01");
    await h.start();
    await h.deliverTicket();
    await h.c.tapStatus(StatusCode.RETURNED_TO_PLANT);
    expect(h.frames().at(-1)!.body.payload).toEqual({ ticketId: 0, revision: 0 });
  });
});
