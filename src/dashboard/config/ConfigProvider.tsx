"use client";
// React context over the Config Client store (ghostlink-admin-maps Req 13.5, 13.13, 13.14). Panels that need the
// configuration call `usePanelConfig`, which keeps them in their loading or error state until a configuration is held.
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { PublicConfig } from "../../../config/public-config";
import { configStateLabels } from "../../copy/terms";
import { Button } from "../../ui/Button";
import type { SlotStatus } from "../panels/panel-view";
import { ConfigStore, INITIAL_CONFIG_STATE, type ConfigState } from "./config-store";

const ConfigContext = createContext<ConfigStore | null>(null);

export interface ConfigProviderProps {
  /** Store to use. The provider creates one when it is not given. */
  store?: ConfigStore;
  /** Load at mount. Tests that drive the store themselves turn it off. Default true. */
  autoLoad?: boolean;
  children?: ReactNode;
}

export function ConfigProvider({ store: given, autoLoad = true, children }: ConfigProviderProps) {
  const [created] = useState(() => (given ? null : new ConfigStore()));
  const store = given ?? (created as ConfigStore);
  useEffect(() => {
    if (!autoLoad) return;
    void store.load();
    // A store the provider created is stopped with it. A store that was passed in belongs to its owner.
    return () => {
      if (!given) store.stop();
    };
  }, [store, autoLoad, given]);
  return <ConfigContext.Provider value={store}>{children}</ConfigContext.Provider>;
}

const noopSubscribe = () => () => undefined;
const initial = () => INITIAL_CONFIG_STATE;

/** The store, or null outside a provider. */
export function useConfigStore(): ConfigStore | null {
  return useContext(ConfigContext);
}

/**
 * State of the Config Client. Outside a provider it is the `loading` state, so a panel renders its loading state and
 * does not crash.
 */
export function useConfigState(): ConfigState {
  const store = useContext(ConfigContext);
  return useSyncExternalStore(store ? store.subscribe : noopSubscribe, store ? store.getSnapshot : initial, store ? store.getSnapshot : initial);
}

/** The configuration held, or null while none is loaded. It changes identity once per swap. */
export function useConfig(): PublicConfig | null {
  return useConfigState().config;
}

export interface PanelConfig {
  /** The configuration, or null while the panel must show `status` instead of data. */
  config: PublicConfig | null;
  /** The status for `Panel`. `loading` or `error` while no configuration is held, else the status passed in. */
  status: SlotStatus;
  /** Retry button for the error state, else undefined. */
  stateAction: ReactNode;
}

/**
 * Configuration for a panel that cannot draw without it. While none is held the panel is `loading`, or `error` with a
 * retry action when the first load failed, and no default values are used (Req 13.13, 13.14). A held configuration
 * stays in use while a refresh fails.
 */
export function usePanelConfig(status: SlotStatus): PanelConfig {
  const store = useConfigStore();
  const state = useConfigState();
  if (state.config) return { config: state.config, status, stateAction: undefined };
  if (state.status === "error") {
    return {
      config: null,
      status: "error",
      stateAction: store ? (
        <Button variant="primary" onClick={() => void store.load()}>{configStateLabels.retry}</Button>
      ) : undefined,
    };
  }
  return { config: null, status: "loading", stateAction: undefined };
}
