import { describe, expect, it } from "vitest";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { VolumeReportService } from "../../src/server/reports/volume-report";
import type { ServerMessage } from "../../src/server/sync/messages";
import { SyncHub, type SyncClient } from "../../src/server/sync/sync-hub";

// The ticket list shows the Transport and time of the latest delivery attempt (Req 31.12), so the sync snapshot and the
// ticket broadcast carry `lastAttempt` with each ticket.
const T = new Date("2024-03-10T15:00:00Z");

const ticket = (ticketId: number): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: "MIX-01", customer: "Acme", jobSite: "Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeTenths: 60, batchTime: T, notes: "", ticketStatus: "SENT", deliveryState: "PENDING", createdAt: T,
});

function setup() {
  const repo = new InMemoryRepo();
  const listeners = new Set<(e: AgentEvent) => void>();
  const hub = new SyncHub({
    repo,
    volumeReport: new VolumeReportService(repo, () => -240),
    subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)),
    getOffsetMinutes: () => -240,
    listTickets: () => repo.listTicketsLatest(),
    now: () => T,
  });
  const messages: ServerMessage[] = [];
  const client: SyncClient = { send: (m) => { if (m.type !== "hello") messages.push(m); } };
  return { repo, hub, messages, client, listeners };
}

const attempt = (ticketId: number, attemptNo: number, transport: "INTERNET" | "VHF", startedAt: Date) => ({
  ticketId, revision: 1, attemptNo, transport, startedAt, endedAt: null, result: "PUSHED" as const,
});

describe("latest delivery attempt on the ticket wire (Req 31.12)", () => {
  it("repo lists the latest attempt of each ticket", async () => {
    const { repo } = setup();
    await repo.insertDeliveryAttempt(attempt(1, 1, "INTERNET", new Date(T.getTime() + 1000)));
    await repo.insertDeliveryAttempt(attempt(1, 2, "VHF", new Date(T.getTime() + 61_000)));
    await repo.insertDeliveryAttempt(attempt(2, 1, "INTERNET", new Date(T.getTime() + 2000)));
    const latest = await repo.listLatestDeliveryAttempts();
    expect(latest.map((a) => [a.ticketId, a.attemptNo, a.transport])).toEqual([[1, 2, "VHF"], [2, 1, "INTERNET"]]);
  });

  it("puts lastAttempt in the snapshot, null before the first attempt", async () => {
    const { repo, hub, messages, client } = setup();
    await repo.insertTicket(ticket(1));
    await repo.insertTicket(ticket(2));
    await repo.insertDeliveryAttempt(attempt(1, 1, "VHF", new Date(T.getTime() + 5000)));
    await hub.attach(client);
    const s = messages[0] as Extract<ServerMessage, { type: "snapshot" }>;
    const byId = Object.fromEntries(s.tickets.map((t) => [t.ticketId as number, t]));
    expect(byId[1].lastAttempt).toEqual({ transport: "VHF", startedAt: new Date(T.getTime() + 5000).toISOString(), result: "PUSHED" });
    expect(byId[2].lastAttempt).toBeNull();
  });

  it("puts lastAttempt in the ticket broadcast", async () => {
    const { repo, hub, messages, client, listeners } = setup();
    await repo.insertTicket(ticket(1));
    await hub.attach(client);
    await repo.insertDeliveryAttempt(attempt(1, 1, "INTERNET", new Date(T.getTime() + 9000)));
    for (const l of [...listeners]) l({ type: "ticket", ticketId: 1, ticketStatus: "SENT" });
    await hub.flush();
    const m = messages.find((x) => x.type === "ticket") as Extract<ServerMessage, { type: "ticket" }>;
    expect(m.ticket).toMatchObject({ ticketId: 1, lastAttempt: { transport: "INTERNET", startedAt: new Date(T.getTime() + 9000).toISOString() } });
  });
});
