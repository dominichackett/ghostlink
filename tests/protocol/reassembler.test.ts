import { describe, expect, it } from "vitest";
import { fragment } from "../../src/protocol/fragment";
import { Reassembler } from "../../src/protocol/reassembler";
import { encodeTicketBody } from "../../src/protocol/ticket-body";
import { decodeTicketDownlinkPayload, encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import type { TicketBody, TicketDownlinkPayload } from "../../src/protocol/types";

const ticket: TicketBody = {
  action: 0,
  batchTime: 1_700_000_000,
  siteLat: 10.5,
  siteLon: -61.25,
  volumeTenths: 60,
  mixDesign: "C25",
  customer: "Trinidad Builders Ltd",
  jobSite: "Chaguanas Site 4",
  notes: "Call the foreman on arrival at the north gate.",
};

function frames(ticketId: number, revision: number, size = 16): TicketDownlinkPayload[] {
  const parts = fragment(encodeTicketBody(ticket), size);
  return parts.map((fragment, fragIndex) => {
    const bytes = encodeTicketDownlinkPayload({ ticketId, revision, fragIndex, fragCount: parts.length, fragment });
    return decodeTicketDownlinkPayload(bytes)!;
  });
}

describe("Reassembler", () => {
  it("completes from fragments in any order and parses the body (Req 3.23)", () => {
    const r = new Reassembler();
    const fs = frames(10482, 1);
    expect(fs.length).toBeGreaterThan(2);
    const shuffled = [...fs].reverse();
    let last;
    for (const f of shuffled.slice(0, -1)) expect(r.receive(f).kind).toBe("pending");
    last = r.receive(shuffled[shuffled.length - 1]);
    expect(last.kind).toBe("complete");
    if (last.kind === "complete") expect(last.ticket).toEqual(ticket);
    expect(r.size).toBe(0);
  });

  it("ignores repeated indexes", () => {
    const r = new Reassembler();
    const fs = frames(1, 1);
    for (let i = 0; i < 5; i++) expect(r.receive(fs[0]).kind).toBe("pending");
    for (const f of fs.slice(1, -1)) r.receive(f);
    expect(r.receive(fs[fs.length - 1]).kind).toBe("complete");
  });

  it("discards held fragments and the new fragment on a differing count (Req 33.8)", () => {
    const r = new Reassembler();
    const fs = frames(1, 1);
    r.receive(fs[0]);
    expect(r.receive({ ...fs[1], fragCount: fs.length + 1 })).toEqual({ kind: "discarded", reason: "count_mismatch" });
    expect(r.size).toBe(0);
  });

  it("discards the partial when a higher revision arrives and drops lower revisions (Req 33.9, 33.11)", () => {
    const r = new Reassembler();
    const v1 = frames(7, 1);
    const v2 = frames(7, 2);
    r.receive(v1[0]);
    expect(r.receive(v2[0]).kind).toBe("pending");
    expect(r.size).toBe(1);
    expect(r.receive(v1[1])).toEqual({ kind: "discarded", reason: "lower_revision" });
    for (const f of v2.slice(1, -1)) r.receive(f);
    expect(r.receive(v2[v2.length - 1]).kind).toBe("complete");
  });

  it("keeps partials of different Ticket IDs separate", () => {
    const r = new Reassembler();
    r.receive(frames(1, 1)[0]);
    r.receive(frames(2, 1)[0]);
    expect(r.size).toBe(2);
  });

  it("discards a partial held longer than the timeout using the injected clock (Req 33.9)", () => {
    let t = 0;
    const r = new Reassembler({ timeoutMs: 600_000, now: () => t });
    const fs = frames(3, 1);
    r.receive(fs[0]);
    t = 600_000;
    expect(r.sweep()).toBe(0);
    t = 600_001;
    expect(r.sweep()).toBe(1);

    t = 0;
    r.receive(fs[0]);
    t = 700_000;
    for (const f of fs.slice(1)) r.receive(f);
    // Fragment 0 expired, so the remaining fragments never complete the body.
    expect(r.receive(fs[1]).kind).toBe("pending");
  });

  it("honours a revision noted from another path", () => {
    const r = new Reassembler();
    r.noteRevision(5, 3);
    expect(r.receive(frames(5, 2)[0])).toEqual({ kind: "discarded", reason: "lower_revision" });
  });

  it("discards a complete body that does not parse", () => {
    const r = new Reassembler();
    const bad = { ticketId: 9, revision: 1, fragIndex: 0, fragCount: 1, fragment: new Uint8Array([1, 2, 3]) };
    expect(r.receive(bad)).toEqual({ kind: "discarded", reason: "invalid_body" });
  });
});
