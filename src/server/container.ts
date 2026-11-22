import { ConfigProvider, type ConfigProviderOptions } from "./config-provider";
import type { Scheduler } from "./scheduler";
import type { Pool } from "mysql2/promise";
import type { AgentEvent } from "./agent/crew-agent";
import type { AgentRepo, AgentRepoTransactions } from "./db/agent-repo";
import { IngestService, type IngestServiceOptions } from "./ingest/ingest-service";
import { RadioFrameBuffer } from "./ingest/radio-buffer";
import { VolumeReportService } from "./reports/volume-report";
import { TicketService } from "./tickets/ticket-service";
import { hubStationChannel, TicketDownlinkSender } from "./tickets/downlink-sender";
import { TicketPushQueue } from "./tickets/presence";
import { SyncHub, type SyncHubOptions } from "./sync/sync-hub";

/**
 * Service container (Req 7.1, 7.2, 14.15, 14.17).
 * Built once and stored on `globalThis.__ghostlink` so the custom server and
 * Next.js route handlers (separate module graphs) share one instance.
 */

export type FirstConnectHook = () => void | Promise<void>;

export interface Services {
  config: ConfigProvider;
  /** Registers a hook that runs once when the MySQL pool first connects (migrations, Req 14.17). */
  onFirstConnect(hook: FirstConnectHook): void;
  /** Called by the pool (task 7.2) on each successful connect. Hooks fire on the first call only. */
  notifyPoolConnected(): Promise<void>;
  /** Scheduler registered with `registerScheduler`, if any. */
  scheduler?: Scheduler;
  /** Registers the Scheduler. It starts after the first successful connection and stops on shutdown (Req 14.17). */
  registerScheduler(scheduler: Scheduler): void;
  /** Stops watchers and other resources. */
  shutdown(): void;

  /** Pool used by `/api/health` to probe MySQL (Req 14.19, 14.20). */
  pool?: Pick<Pool, "query">;
  registerPool(pool: Pick<Pool, "query">): void;
  /** Repo and ingest pipeline, set by `registerIngest`. */
  repo?: AgentRepo & AgentRepoTransactions;
  ingest?: IngestService;
  /** Holds RADIO frames while MySQL is down (Req 14.17). */
  radioBuffer?: RadioFrameBuffer;
  /** Read-side pour, returned concrete and volume queries over `repo`, set by `registerIngest` (Req 40). */
  volumeReport?: VolumeReportService;
  /** Ticket CRUD and transitions over `repo`, set by `registerIngest` (Req 31). */
  tickets?: TicketService;
  /** Ticket Downlink Sender, set by `registerTicketDelivery` (Req 32). */
  downlink?: TicketDownlinkSender;
  /** Internet delivery queue the ticket SSE and pending-poll routes read (task 14.5). */
  ticketPush?: TicketPushQueue;
  /** Builds the sender over the tickets, scheduler and sync hub. Call after `registerIngest`, `registerScheduler` and `registerSync`. */
  registerTicketDelivery(): void;
  /**
   * Builds the `IngestService` and Radio Frame Buffer over `repo`. The service publishes through
   * `publishEvents` after commit, so SyncHub only needs to call `subscribeEvents`.
   */
  registerIngest(opts: RegisterIngestOptions): void;
  /** Real-time sync hub, set by `registerSync` (Req 7). */
  sync?: SyncHub;
  /** Builds the `SyncHub` over the registered repo and subscribes it to published events. Call after `registerIngest`. */
  registerSync(opts?: RegisterSyncOptions): void;
  /** Subscribes to agent events published after commit. Returns an unsubscribe function. */
  subscribeEvents(listener: (event: AgentEvent) => void): () => void;
  /** Delivers events to every subscriber. A failing subscriber affects neither the others nor the ingest result. */
  publishEvents(events: readonly AgentEvent[]): void;
}

export interface RegisterIngestOptions {
  repo: AgentRepo & AgentRepoTransactions;
  /** Runs `SELECT 1` for the buffer's flush loop. Defaults to the registered pool. */
  probe?: () => Promise<void>;
  log?: (message: string, error?: unknown) => void;
  /** Passed through to `IngestService` (backoff, sleep, rules). */
  ingestOptions?: Partial<Pick<IngestServiceOptions, "backoff" | "sleep" | "rules" | "isConnectionError">>;
}

export interface RegisterSyncOptions {
  /** Latest ticket revisions for the snapshot. Defaults to `services.tickets.list()` (Req 31.12). */
  listTickets?: SyncHubOptions["listTickets"];
  log?: (message: string, error?: unknown) => void;
}

declare global {
  // eslint-disable-next-line no-var
  var __ghostlink: Services | undefined;
}

export interface InitOptions {
  configOptions?: ConfigProviderOptions;
  /** Runs once on first pool connect, in order: migrations, then scheduler start. */
  runMigrations?: FirstConnectHook;
  startSchedulers?: FirstConnectHook;
}

function build(opts: InitOptions): Services {
  const config = new ConfigProvider(opts.configOptions);
  const hooks: FirstConnectHook[] = [];
  if (opts.runMigrations) hooks.push(opts.runMigrations);
  if (opts.startSchedulers) hooks.push(opts.startSchedulers);
  let fired = false;
  let offAck: (() => void) | undefined;
  const listeners = new Set<(event: AgentEvent) => void>();

  const services: Services = {
    config,
    onFirstConnect(hook) {
      hooks.push(hook);
    },
    registerScheduler(scheduler) {
      services.scheduler = scheduler;
      hooks.push(() => scheduler.start()); // after migrations, once the pool has connected
    },
    registerPool(pool) {
      services.pool = pool;
    },
    registerIngest(o) {
      const log = o.log ?? ((m, e) => console.error(m, e ?? ""));
      const ingest = new IngestService({
        repo: o.repo, config, log, publish: (events) => services.publishEvents(events), ...o.ingestOptions,
      });
      services.repo = o.repo;
      services.ingest = ingest;
      services.tickets = new TicketService({ repo: o.repo, config, publish: (events) => services.publishEvents(events) });
      services.volumeReport = new VolumeReportService(o.repo, () => config.get().server.operationalDayOffsetMinutes);
      services.radioBuffer?.stop();
      services.radioBuffer = new RadioFrameBuffer({
        ingest: ingest.radioIngest(),
        probe: o.probe ?? (async () => {
          if (!services.pool) throw new Error("No database pool is registered.");
          await services.pool.query("SELECT 1");
        }),
        maxFrames: config.get().server.radioBufferMaxFrames,
        log: (m) => log(m),
      });
    },
    registerSync(o = {}) {
      if (!services.repo || !services.volumeReport) throw new Error("registerSync requires registerIngest first.");
      services.sync?.close();
      services.sync = new SyncHub({
        repo: services.repo,
        volumeReport: services.volumeReport,
        subscribe: (l) => services.subscribeEvents(l),
        getOffsetMinutes: () => config.get().server.operationalDayOffsetMinutes,
        getPollIntervalSec: () => config.get().tickets.pollIntervalSec,
        listTickets: o.listTickets ?? (() => services.tickets!.list()),
        log: o.log ?? ((m, e) => console.error(m, e ?? "")),
      });
    },
    registerTicketDelivery() {
      const { repo, tickets, scheduler, sync } = services;
      if (!repo || !tickets || !scheduler || !sync) {
        throw new Error("registerTicketDelivery requires registerIngest, registerScheduler and registerSync first.");
      }
      services.downlink?.dispose();
      offAck?.();
      const push = services.ticketPush ?? new TicketPushQueue();
      services.ticketPush = push;
      const sender = new TicketDownlinkSender({
        repo, config, scheduler, internet: push,
        presence: { hasPresence: (cs, at) => services.sync?.hasPresence(cs, at) ?? false },
        station: hubStationChannel(sync),
        publish: (events) => services.publishEvents(events),
        log: (m, e) => console.error(m, e ?? ""),
      });
      sender.attach(tickets); // first attempt through setImmediate after commit (Req 32.1)
      services.downlink = sender;
      // A delivering ACK stops the retry timer at once, after commit (Req 32.13). A late timer would no-op anyway.
      offAck = services.subscribeEvents((e) => {
        if (e.type === "ticket" && e.delivered) void sender.clearTicketRetries(e.ticketId).catch((err) => console.error("Clearing ticket retries failed", err));
      });
    },
    subscribeEvents(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    publishEvents(events) {
      for (const event of events) {
        for (const l of [...listeners]) {
          try {
            l(event);
          } catch {
            // Broadcast is best effort. The write is already committed.
          }
        }
      }
    },
    async notifyPoolConnected() {
      if (fired) return;
      fired = true;
      for (const hook of hooks) await hook();
    },
    shutdown() {
      offAck?.();
      services.downlink?.dispose();
      services.scheduler?.stop();
      services.radioBuffer?.stop();
      services.sync?.close();
      config.stop();
    },
  };
  return services;
}

/**
 * Builds the container once. Later calls return the existing instance.
 * Does not touch MySQL, so the server can listen while the database is down (Req 14.15).
 */
export async function initServices(opts: InitOptions = {}): Promise<Services> {
  if (globalThis.__ghostlink) return globalThis.__ghostlink;
  const services = build(opts);
  await services.config.start();
  globalThis.__ghostlink = services;
  return services;
}

/** For route handlers. Throws until `initServices` has completed. */
export function getServices(): Services {
  const services = globalThis.__ghostlink;
  if (!services) throw new Error("Services not initialised");
  return services;
}

/** Test helper: stops and clears the container. */
export function resetServices(): void {
  globalThis.__ghostlink?.shutdown();
  globalThis.__ghostlink = undefined;
}
