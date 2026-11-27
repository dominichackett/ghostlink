// The Fixture Configuration as the public configuration the Dashboard and the Driver App receive, and helpers that
// render a Dashboard component with a loaded Config Client (ghostlink-admin-maps Req 14.1, 14.6). Does not import the Seed File.
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toPublicConfig, type PublicConfig } from "../../config/public-config";
import { ConfigProvider } from "../../src/dashboard/config/ConfigProvider";
import { ConfigStore } from "../../src/dashboard/config/config-store";
import { testConfig } from "./test-config";

export const testPublicConfig: PublicConfig = Object.freeze(toPublicConfig(testConfig, { version: 1, source: "DATABASE" }));

/** A Config Client that already holds `config`. */
export const readyConfigStore = (config: PublicConfig = testPublicConfig): ConfigStore => new ConfigStore(undefined, config);

/** Static markup of `component` inside a Config Client provider that holds `store` (loaded fixture by default). */
export function renderWithConfig(component: ComponentType<never>, props: object, store: ConfigStore = readyConfigStore()): string {
  return renderToStaticMarkup(
    createElement(ConfigProvider, { store, autoLoad: false }, createElement(component as ComponentType<object>, props)),
  );
}
