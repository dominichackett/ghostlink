// Slot registry of the console shell (Req 46.2, 46.9, 46.11). Tasks 20.2 to 20.11 register their panel components
// here. Until a component is registered, the shell renders the slot's `Panel` as a `PanelState` loading placeholder.
//
// Contract:
// - `map`, `fleet`, `alerts`, `tickets`, `inventory`, `volumes`: the component renders its own `Panel` (header, states).
//   The shell wraps it in the grid cell that carries `data-panel`.
// - `logs:<TAB>`: the component renders only the tab content. The shell owns the logs `Panel` and its header, whose
//   title follows the active tab.
// - `counters`: the footer counters bar, rendered inside the 24 px footer.
import type { ComponentType } from "react";
import type { PanelId, PanelStateKind } from "../../copy/panel-states";
import type { PanelStatus } from "../../ui/Panel";
import type { FleetSnapshot } from "../fleet-state";
import type { SyncClient } from "../sync-client";
import type { LogTab } from "./layout";

export type PanelSlotKey = Exclude<PanelId, "logs"> | `logs:${LogTab}`;
export type SlotKey = PanelSlotKey | "counters";

export interface PanelSlotProps {
  panel: PanelId;
  /** Set for the `logs:<TAB>` slots. */
  tab?: LogTab;
  client: SyncClient;
  snapshot: FleetSnapshot;
  /** `loading`, `error` or `ready` from the load state of the panel. The component decides `empty` itself. */
  status: PanelStatus;
  /** True while the Sync Server connection is lost. */
  offline: boolean;
  lastUpdateMs: number | null;
  nowMs: number;
}

export interface CounterSlotProps {
  client: SyncClient;
  snapshot: FleetSnapshot;
  offline: boolean;
  nowMs: number;
}

export interface SlotComponents {
  panel: ComponentType<PanelSlotProps>;
  counters: ComponentType<CounterSlotProps>;
}

export type SlotComponentFor<K extends SlotKey> = K extends "counters" ? SlotComponents["counters"] : SlotComponents["panel"];

/** What the shell reads. A test can pass a plain object that implements `get`. */
export interface SlotLookup {
  get<K extends SlotKey>(key: K): SlotComponentFor<K> | undefined;
}

export class SlotRegistry implements SlotLookup {
  private readonly map = new Map<SlotKey, ComponentType<never>>();

  /** Registers a component and returns a function that removes it. A second registration replaces the first. */
  register<K extends SlotKey>(key: K, component: SlotComponentFor<K>): () => void {
    this.map.set(key, component as ComponentType<never>);
    return () => {
      if (this.map.get(key) === (component as ComponentType<never>)) this.map.delete(key);
    };
  }

  get<K extends SlotKey>(key: K): SlotComponentFor<K> | undefined {
    return this.map.get(key) as SlotComponentFor<K> | undefined;
  }

  has(key: SlotKey): boolean {
    return this.map.has(key);
  }

  keys(): SlotKey[] {
    return [...this.map.keys()];
  }
}

/** The registry the console uses by default. */
export const consoleSlots = new SlotRegistry();

export function registerSlot<K extends SlotKey>(key: K, component: SlotComponentFor<K>): () => void {
  return consoleSlots.register(key, component);
}

/** Slot key of a logs tab. */
export function logSlotKey(tab: LogTab): `logs:${LogTab}` {
  return `logs:${tab}`;
}

/**
 * Status of a slot's `Panel` from its load state. A slot without a registered component stays `loading`, so the
 * shell shows the designed placeholder, and shows `error` when the snapshot could not be read (Req 46.9, 46.10).
 */
export function placeholderStatus(load: "loading" | "ready" | "error"): PanelStatus {
  return load === "error" ? "error" : "loading";
}

/**
 * Designed state of a placeholder that is drawn without `Panel` (a logs tab). It follows the same precedence as
 * `Panel`: offline over error over loading (Req 46.9, 46.11).
 */
export function placeholderState(load: "loading" | "ready" | "error", offline: boolean): PanelStateKind {
  if (offline) return "offline";
  return load === "error" ? "error" : "loading";
}

/** Status passed to a registered component. */
export function componentStatus(load: "loading" | "ready" | "error"): PanelStatus {
  return load;
}
