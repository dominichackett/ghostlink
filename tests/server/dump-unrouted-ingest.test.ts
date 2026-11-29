import { describe, expect, it } from "vitest";
import { FleetState } from "../../src/dashboard/fleet-state";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";
import { VolumeReportService } from "../../src/server/reports/volume-report";
import type { ServerMessage } from "../../src/server/sync/messages";
import { SyncHub, type SyncClient } from "../../src/server/sync/sync-hub";
import { severityOf } from "../../src/ui/alerts/severity";
import { baseConfig, frameIdOf, haulFrame } from "./haul-ingest-helpers";

// The user's problem, end to end: a driver taps Dumped at Hopper with no destination plant stored, so the frame names
// destination 0. The dump used to vanish. It must now raise one alert that the Dashboard shows, and book nothing
// (haul-cubic-yards Req 12.1-12.6, 12.8).

const DUMP_TS = Date.UTC(2025, 2, 12, 18, 32, 7) / 1000; // 14:32:07 in America/Port_of_Spain
const OFFSET = -240;

function system() {
  const repo = new InMemoryRepo();
  const listeners = new Set<(e: AgentEvent) => void>();
  const hub = new SyncHub({
    repo, volumeReport: new VolumeReportService(repo, () => OFFSET),
    subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)),
    getOffsetMinutes: () => OFFSET, now: () => new Date(DUMP_TS * 1000),
  });
  const messages: ServerMessage[] = [];
  const client: SyncClient = { send: (m) => { if (m.type !== "hello") messages.push(m); }, close: () => {} };
  const svc = new IngestService({
    repo, config: { get: () => baseConfig },
    publish: async (events) => {
      for (const e of events) for (const l of [...listeners]) l(e);
      await hub.flush();
    },
  });
  return { repo, hub, svc, client, messages };
}

const dumpWithNoRoute = () =>
  haulFrame({
    callSign: "TD-01", status: StatusCode.DUMPED_AT_HOPPER, ts: DUMP_TS, seq: 7,
    source: SourceCode.TAPANA_QTZ, dest: DestinationCode.DOWNLINK,
  });

describe("a dump with no destination plant", () => {
  it("is stored, raises exactly one Unrouted Dump Alert, and changes no stockpile (Req 12.1, 12.2, 12.8)", async () => {
    const { repo, svc } = system();
    const r = await svc.ingest(dumpWithNoRoute(), "RADIO", new Date((DUMP_TS + 2) * 1000));
    expect(r).toMatchObject({ ok: true, status: 200, outcome: "accepted" });

    const id = frameIdOf("TD-01", 7, DUMP_TS);
    expect(await repo.getFrameByFrameId(id)).toMatchObject({ status: StatusCode.DUMPED_AT_HOPPER, destCode: 0 });
    expect(await repo.getTruck("TD-01")).toMatchObject({ lastStatus: StatusCode.DUMPED_AT_HOPPER });

    expect(await repo.listTonnageLog(new Date(0), new Date(DUMP_TS * 2000))).toEqual([]);
    expect(await repo.listInventory()).toEqual([]);

    const alerts = await repo.findAlerts({ type: "DUMP_UNROUTED" });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      callSign: "TD-01", frameId: id, status: "ACTIVE", createdAt: new Date(DUMP_TS * 1000),
      detail: { sourceCode: SourceCode.TAPANA_QTZ, destCode: 0 },
    });
  });

  it("reaches the Dashboard as an alert with the text of Req 12.6, through the live message and the snapshot", async () => {
    const { hub, svc, client, messages } = system();
    await hub.attach(client);
    await svc.ingest(dumpWithNoRoute(), "RADIO", new Date((DUMP_TS + 2) * 1000));

    const live = messages.filter((m) => m.type === "alert");
    expect(live).toHaveLength(1); // published once, after commit
    const text = "Dump from TD-01 at 14:32 has no destination plant. Call the driver and book the load by hand.";

    const fromLive = new FleetState({ now: () => DUMP_TS * 1000 });
    fromLive.applyMessage(live[0]!);
    const a = fromLive.alerts.getSnapshot().active;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ type: "DUMP_UNROUTED", subject: "TD-01", detail: text, status: "ACTIVE" });
    expect(severityOf(a[0]!.type)).toBe("warning"); // the same level as a Haul Review Alert (Req 12.5)

    const fromSnapshot = new FleetState({ now: () => DUMP_TS * 1000 });
    expect(fromSnapshot.applySnapshot(await hub.snapshot())).toBe(true);
    expect(fromSnapshot.alerts.getSnapshot().active.map((x) => x.detail)).toEqual([text]);
  });

  it("raises one alert and one broadcast when the same dump arrives over both channels (Req 12.3, 12.4)", async () => {
    const { repo, hub, svc, client, messages } = system();
    await hub.attach(client);
    const bytes = dumpWithNoRoute();
    await svc.ingest(bytes, "INTERNET", new Date((DUMP_TS + 2) * 1000));
    const second = await svc.ingest(bytes, "RADIO", new Date((DUMP_TS + 9) * 1000));
    expect(second).toMatchObject({ ok: true, outcome: "duplicate" });
    expect(await repo.findAlerts({ type: "DUMP_UNROUTED" })).toHaveLength(1);
    expect(messages.filter((m) => m.type === "alert")).toHaveLength(1);
  });

  it("publishes nothing and stores no alert when the transaction rolls back (Req 12.1, tech.md)", async () => {
    const { repo, hub, svc, client, messages } = system();
    await hub.attach(client);
    repo.setFailureHook((op) => { if (op === "insertAlert") throw new Error("disk full"); });
    const r = await svc.ingest(dumpWithNoRoute(), "RADIO", new Date((DUMP_TS + 2) * 1000));
    expect(r).toMatchObject({ ok: false, status: 500 });
    expect(messages.filter((m) => m.type === "alert" || m.type === "frame")).toEqual([]);
    expect(await repo.getFrameByFrameId(frameIdOf("TD-01", 7, DUMP_TS))).toBeUndefined();
  });

  it("books the same dump normally once a plant is named", async () => {
    const { repo, svc } = system();
    await svc.ingest(
      haulFrame({ callSign: "TD-01", status: StatusCode.DUMPED_AT_HOPPER, ts: DUMP_TS, seq: 7, dest: DestinationCode.CONCRETE_PLANT_1 }),
      "RADIO", new Date((DUMP_TS + 2) * 1000),
    );
    expect(await repo.findAlerts({ type: "DUMP_UNROUTED" })).toEqual([]);
    expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBe(160);
  });
});
