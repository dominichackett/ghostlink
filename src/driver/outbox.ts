// Driver App Outbox and pending beacon slot (Req 18.1, 18.6, 18.9, 26.1-26.3, 26.7, 33.22, 35.13).
// The Outbox logic is pure and talks to a small async key-value `OutboxStorage`. `IndexedDbStorage` backs it in the
// browser and `MemoryStorage` backs it in tests. The Transport Selector (task 16.3) calls the operations below.

import type { AssembledFrame } from "./frame-assembler";

/** IndexedDB database name. */
export const OUTBOX_DB_NAME = "ghostlink";
export const OUTBOX_DB_VERSION = 1;

/** Object store names (design.md, Driver App modules `Outbox`, `PourEntryStore`, `TicketRefStore`). */
export const STORE = {
  /** Keyed by Frame ID. */
  outbox: "outbox",
  /** Single record under `BEACON_SLOT_KEY`. */
  beaconSlot: "beaconSlot",
  tickets: "tickets",
  partials: "partials",
  /** Keyed by Ticket ID (Req 35.13). */
  pourEntries: "pourEntries",
  /** Single record `{ticketId, revision}` under `LAST_POURED_KEY`. */
  lastPoured: "ghostlink_last_poured",
} as const;
export type StoreName = (typeof STORE)[keyof typeof STORE];
export const ALL_STORES: readonly StoreName[] = Object.values(STORE);

export const BEACON_SLOT_KEY = "pending";
export const LAST_POURED_KEY = "current";

export type StoreKey = string | number;

export interface OutboxStorage {
  put(store: StoreName, key: StoreKey, value: unknown): Promise<void>;
  get<T>(store: StoreName, key: StoreKey): Promise<T | undefined>;
  getAll<T>(store: StoreName): Promise<T[]>;
  delete(store: StoreName, key: StoreKey): Promise<void>;
  clear(store: StoreName): Promise<void>;
}

/** In-memory adapter. Values are cloned on the way in and out, like IndexedDB. */
export class MemoryStorage implements OutboxStorage {
  private readonly stores = new Map<StoreName, Map<StoreKey, unknown>>();

  private store(name: StoreName): Map<StoreKey, unknown> {
    let s = this.stores.get(name);
    if (!s) this.stores.set(name, (s = new Map()));
    return s;
  }
  async put(store: StoreName, key: StoreKey, value: unknown): Promise<void> {
    this.store(store).set(key, structuredClone(value));
  }
  async get<T>(store: StoreName, key: StoreKey): Promise<T | undefined> {
    const v = this.store(store).get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async getAll<T>(store: StoreName): Promise<T[]> {
    return [...this.store(store).values()].map((v) => structuredClone(v) as T);
  }
  async delete(store: StoreName, key: StoreKey): Promise<void> {
    this.store(store).delete(key);
  }
  async clear(store: StoreName): Promise<void> {
    this.store(store).clear();
  }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** IndexedDB adapter. Stores use out-of-line keys so contents survive reloads and restarts (Req 18.6). */
export class IndexedDbStorage implements OutboxStorage {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(factory: IDBFactory = indexedDB, name: string = OUTBOX_DB_NAME): Promise<IndexedDbStorage> {
    const req = factory.open(name, OUTBOX_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ALL_STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    return new IndexedDbStorage(await request(req));
  }

  close(): void {
    this.db.close();
  }

  private async run<T>(store: StoreName, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const tx = this.db.transaction(store, mode);
    const done = transactionDone(tx);
    const result = await request(op(tx.objectStore(store)));
    await done;
    return result;
  }
  async put(store: StoreName, key: StoreKey, value: unknown): Promise<void> {
    await this.run(store, "readwrite", (s) => s.put(value, key));
  }
  async get<T>(store: StoreName, key: StoreKey): Promise<T | undefined> {
    return (await this.run(store, "readonly", (s) => s.get(key))) as T | undefined;
  }
  async getAll<T>(store: StoreName): Promise<T[]> {
    return (await this.run(store, "readonly", (s) => s.getAll())) as T[];
  }
  async delete(store: StoreName, key: StoreKey): Promise<void> {
    await this.run(store, "readwrite", (s) => s.delete(key));
  }
  async clear(store: StoreName): Promise<void> {
    await this.run(store, "readwrite", (s) => s.clear());
  }
}

/** Persisted form of an `AssembledFrame` (the same bytes go over HTTP and VHF, Req 3.34). */
export type StoredFrame = Pick<
  AssembledFrame,
  "bytes" | "frameId" | "callSign" | "seq" | "timestamp" | "status" | "lat" | "lon" | "noFix" | "isBeacon"
>;

/** What the server (or the transport) said about a send. */
export type SendOutcome =
  /** HTTP 200, accepted or duplicate (Req 18.2, 18.7). */
  | "delivered"
  /** HTTP 400: permanent rejection, no VHF fallback. */
  | "rejected"
  /** 5xx including 503, network error, timeout, failed reachability check. The frame is retained (Req 18.3, 18.8). */
  | "failed";

export interface OutboxDeps {
  storage: OutboxStorage;
  /** Clock in ms since the epoch. */
  now: () => number;
  /** Stale Beacon Age in seconds from the public config `beacon.staleAgeSec` (Req 13.18, 26.3). Read on every call. */
  staleBeaconAgeSec: () => number;
}

export interface LastPouredTicket {
  ticketId: number;
  revision: number;
}

function toStored(f: AssembledFrame | StoredFrame): StoredFrame {
  return {
    bytes: f.bytes,
    frameId: f.frameId,
    callSign: f.callSign,
    seq: f.seq,
    timestamp: f.timestamp,
    status: f.status,
    lat: f.lat,
    lon: f.lon,
    noFix: f.noFix,
    isBeacon: f.isBeacon,
  };
}

/** Ascending timestamp order, ties broken by Sequence Number then Frame ID (Req 18.4). */
export function compareOutbox(a: StoredFrame, b: StoredFrame): number {
  return a.timestamp - b.timestamp || a.seq - b.seq || (a.frameId < b.frameId ? -1 : a.frameId > b.frameId ? 1 : 0);
}

export class Outbox {
  constructor(private readonly deps: OutboxDeps) {}

  /**
   * Stores a frame before transmission. A beacon replaces the single pending slot (Req 26.1, 26.2). Every other
   * frame goes to the Outbox keyed by Frame ID, so a repeated submit does not create a second record (Req 18.1, 18.9).
   * Beacons never enter the Outbox (Req 26.7).
   */
  async put(frame: AssembledFrame): Promise<void> {
    const rec = toStored(frame);
    if (frame.isBeacon) await this.deps.storage.put(STORE.beaconSlot, BEACON_SLOT_KEY, rec);
    else await this.deps.storage.put(STORE.outbox, frame.frameId, rec);
  }

  /** Outbox frames in ascending timestamp order (Req 18.4). Never includes the beacon. */
  async list(): Promise<StoredFrame[]> {
    return (await this.deps.storage.getAll<StoredFrame>(STORE.outbox)).sort(compareOutbox);
  }

  async has(frameId: string): Promise<boolean> {
    return (await this.deps.storage.get(STORE.outbox, frameId)) !== undefined;
  }

  /** Removes a frame from the Outbox (Req 18.2, 18.7). */
  async remove(frameId: string): Promise<void> {
    await this.deps.storage.delete(STORE.outbox, frameId);
  }

  /** True when the beacon is older than the Stale Beacon Age (Req 26.3, 26.6). */
  isStale(frame: Pick<StoredFrame, "timestamp">): boolean {
    return this.deps.now() - frame.timestamp * 1000 > this.deps.staleBeaconAgeSec() * 1000;
  }

  /** The pending beacon, or null. A beacon older than the Stale Beacon Age is discarded and null is returned (Req 26.3). */
  async pendingBeacon(): Promise<StoredFrame | null> {
    const rec = await this.deps.storage.get<StoredFrame>(STORE.beaconSlot, BEACON_SLOT_KEY);
    if (!rec) return null;
    if (this.isStale(rec)) {
      await this.discardBeacon();
      return null;
    }
    return rec;
  }

  /** Empties the pending slot (pause, logout, stale: Req 25.2, 25.8, 26.3). */
  async discardBeacon(): Promise<void> {
    await this.deps.storage.delete(STORE.beaconSlot, BEACON_SLOT_KEY);
  }

  /**
   * Clears the slot when a beacon was delivered by HTTP 200 or finished a VHF transmission (Req 26.4, 26.5).
   * A newer beacon that replaced it in the meantime stays.
   */
  async completeBeacon(frameId: string): Promise<void> {
    const rec = await this.deps.storage.get<StoredFrame>(STORE.beaconSlot, BEACON_SLOT_KEY);
    if (rec && rec.frameId === frameId) await this.discardBeacon();
  }

  /**
   * Applies the result of an internet send. `delivered` and `rejected` remove the frame (HTTP 200 or 400); `failed`
   * keeps it (Req 18.3, 18.8). A beacon uses the same rule against the slot: it stays pending after a failure until
   * it is stale or replaced.
   */
  async resolve(frame: Pick<StoredFrame, "frameId" | "isBeacon">, outcome: SendOutcome): Promise<void> {
    if (outcome === "failed") return;
    if (frame.isBeacon) await this.completeBeacon(frame.frameId);
    else await this.remove(frame.frameId);
  }

  /**
   * Frames to re-send when `autoResend` applies: Outbox frames in ascending timestamp order, then the pending beacon if
   * it is not stale (Req 18.4, 26.6). A stale beacon is dropped instead.
   */
  async resendQueue(): Promise<StoredFrame[]> {
    const frames = await this.list();
    const beacon = await this.pendingBeacon();
    return beacon ? [...frames, beacon] : frames;
  }

  // Tickets, partial ticket bodies, pour entries and the Last Poured Ticket (Req 33.22, 35.13).

  putTicket(key: StoreKey, ticket: unknown): Promise<void> {
    return this.deps.storage.put(STORE.tickets, key, ticket);
  }
  getTicket<T>(key: StoreKey): Promise<T | undefined> {
    return this.deps.storage.get<T>(STORE.tickets, key);
  }
  allTickets<T>(): Promise<T[]> {
    return this.deps.storage.getAll<T>(STORE.tickets);
  }
  deleteTicket(key: StoreKey): Promise<void> {
    return this.deps.storage.delete(STORE.tickets, key);
  }

  putPartial(key: StoreKey, partial: unknown): Promise<void> {
    return this.deps.storage.put(STORE.partials, key, partial);
  }
  getPartial<T>(key: StoreKey): Promise<T | undefined> {
    return this.deps.storage.get<T>(STORE.partials, key);
  }
  allPartials<T>(): Promise<T[]> {
    return this.deps.storage.getAll<T>(STORE.partials);
  }
  deletePartial(key: StoreKey): Promise<void> {
    return this.deps.storage.delete(STORE.partials, key);
  }

  /** Keyed by Ticket ID (Req 35.13). */
  putPourEntry(ticketId: number, entry: unknown): Promise<void> {
    return this.deps.storage.put(STORE.pourEntries, ticketId, entry);
  }
  getPourEntry<T>(ticketId: number): Promise<T | undefined> {
    return this.deps.storage.get<T>(STORE.pourEntries, ticketId);
  }

  setLastPoured(ref: LastPouredTicket): Promise<void> {
    return this.deps.storage.put(STORE.lastPoured, LAST_POURED_KEY, ref);
  }
  getLastPoured(): Promise<LastPouredTicket | null> {
    return this.deps.storage.get<LastPouredTicket>(STORE.lastPoured, LAST_POURED_KEY).then((v) => v ?? null);
  }
  clearLastPoured(): Promise<void> {
    return this.deps.storage.delete(STORE.lastPoured, LAST_POURED_KEY);
  }

  /**
   * Change Driver: deletes stored tickets, partial bodies, pour entries and the Last Poured Ticket, and discards the
   * pending beacon (Req 25.8, 33.23). The Outbox keeps undelivered frames.
   */
  async clearDriverData(): Promise<void> {
    const s = this.deps.storage;
    await Promise.all([
      s.clear(STORE.tickets),
      s.clear(STORE.partials),
      s.clear(STORE.pourEntries),
      s.clear(STORE.lastPoured),
      s.delete(STORE.beaconSlot, BEACON_SLOT_KEY),
    ]);
  }
}
