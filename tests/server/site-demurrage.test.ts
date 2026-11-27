import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { applySiteDemurrage } from "../../src/server/agent/site-demurrage";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const FREE = cfg.pour.siteFreeMinutes * 60;
const RATE = Math.round(cfg.pour.siteRatePerMinuteTTD * 100);
const T = new Date(1_700_000_000_000);

const ticket = (ticketId: number): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: "MIX-01", customer: "KAMAL", jobSite: "ARIMA", siteLat: 10.6,
  siteLon: -61.3, mixDesign: "C25", volumeTenths: 60, batchTime: T, batchingPlant: null, notes: "",
  ticketStatus: "SENT", deliveryState: "DELIVERED", createdAt: T,
});

const sites = async (repo: InMemoryRepo) => (await repo.listDemurrage()).filter((r) => r.kind === "SITE");

describe("applySiteDemurrage (Req 9.7, 9.8, 36.9)", () => {
  it("writes nothing when the wait is within the Site Free Time", async () => {
    const repo = new InMemoryRepo();
    const events: AgentEvent[] = [];
    expect(await applySiteDemurrage(repo, cfg, 1, "MIX-01", FREE, T, events)).toBe(false);
    expect(await sites(repo)).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("charges ceil'd excess minutes in integer cents with the job site name", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket(1));
    const events: AgentEvent[] = [];
    await applySiteDemurrage(repo, cfg, 1, "MIX-01", FREE + 61, T, events);
    const [row] = await sites(repo);
    expect(row).toMatchObject({
      ticketId: 1, callSign: "MIX-01", loadingSite: "ARIMA", freeMinutes: cfg.pour.siteFreeMinutes,
      waitSeconds: FREE + 61, excessMinutes: 2, chargeCents: 2 * RATE,
    });
    expect(events).toEqual([{
      type: "demurrage", ticketId: 1, callSign: "MIX-01", loadingSite: "ARIMA", freeMinutes: cfg.pour.siteFreeMinutes,
      waitSeconds: FREE + 61, excessMinutes: 2, chargeCents: 2 * RATE,
    }]);
  });

  it("uses UNKNOWN for an unknown ticket", async () => {
    const repo = new InMemoryRepo();
    await applySiteDemurrage(repo, cfg, 77, "MIX-01", FREE + 60, T, []);
    expect((await sites(repo))[0]?.loadingSite).toBe("UNKNOWN");
  });

  it("updates the same row and re-broadcasts when the wait changes, down to a zero charge", async () => {
    const repo = new InMemoryRepo();
    const events: AgentEvent[] = [];
    await applySiteDemurrage(repo, cfg, 1, "MIX-01", FREE + 600, T, events);
    await applySiteDemurrage(repo, cfg, 1, "MIX-01", FREE + 1200, T, events);
    expect(await sites(repo)).toHaveLength(1);
    expect((await sites(repo))[0]).toMatchObject({ excessMinutes: 20, chargeCents: 20 * RATE });
    await applySiteDemurrage(repo, cfg, 1, "MIX-01", FREE - 60, T, events);
    expect(await sites(repo)).toHaveLength(1);
    expect((await sites(repo))[0]).toMatchObject({ excessMinutes: 0, chargeCents: 0 });
    expect(events).toHaveLength(3);
  });

  it("ignores an unknown wait", async () => {
    const repo = new InMemoryRepo();
    expect(await applySiteDemurrage(repo, cfg, 1, "MIX-01", null, T, [])).toBe(false);
  });
});
