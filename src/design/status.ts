/**
 * Visual tables for load status, severity and delivery state (Req 6.3, 44.2, 44.3, 48.3).
 * Colours are referred to only by token name. Icon ids are registered in `src/ui/icons/registry.ts`.
 */
import type { ColorToken } from "./tokens";

export interface StatusVisual {
  /** Design token name without the `--color-` prefix. */
  colorToken: ColorToken;
  iconId: string;
  /** Key into `src/copy/terms.ts`. */
  labelKey: string;
  /** Default label, the configured operational term. */
  label: string;
}

export const LOAD_STATUSES = [
  "LOADED", "EN_ROUTE", "DUMPED_AT_HOPPER", "RETURNING",
  "ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE", "RETURNED_TO_PLANT",
] as const;
export type LoadStatusName = (typeof LOAD_STATUSES)[number];

export const LOAD_STATUS_VISUALS: Record<LoadStatusName, StatusVisual> = {
  LOADED: { colorToken: "status-loaded", iconId: "status-loaded", labelKey: "status.LOADED", label: "Loaded" },
  EN_ROUTE: { colorToken: "status-en-route", iconId: "status-en-route", labelKey: "status.EN_ROUTE", label: "En Route" },
  DUMPED_AT_HOPPER: { colorToken: "status-dumped", iconId: "status-dumped", labelKey: "status.DUMPED_AT_HOPPER", label: "Dumped at Hopper" },
  RETURNING: { colorToken: "status-returning", iconId: "status-returning", labelKey: "status.RETURNING", label: "Returning" },
  ARRIVED_ON_SITE: { colorToken: "status-arrived", iconId: "status-arrived", labelKey: "status.ARRIVED_ON_SITE", label: "Arrived on Site" },
  POUR_STARTED: { colorToken: "status-pour-started", iconId: "status-pour-started", labelKey: "status.POUR_STARTED", label: "Pour Started" },
  POUR_COMPLETE: { colorToken: "status-pour-complete", iconId: "status-pour-complete", labelKey: "status.POUR_COMPLETE", label: "Pour Complete" },
  RETURNED_TO_PLANT: { colorToken: "status-returned", iconId: "status-returned", labelKey: "status.RETURNED_TO_PLANT", label: "Returned to Plant" },
};

export const SEVERITIES = ["info", "warning", "critical"] as const;
export type SeverityName = (typeof SEVERITIES)[number];

/** Shapes: info circle, warning triangle, critical octagon. */
export const SEVERITY_VISUALS: Record<SeverityName, StatusVisual> = {
  info: { colorToken: "severity-info", iconId: "severity-info", labelKey: "severity.info", label: "INFO" },
  warning: { colorToken: "severity-warning", iconId: "severity-warning", labelKey: "severity.warning", label: "WARNING" },
  critical: { colorToken: "severity-critical", iconId: "severity-critical", labelKey: "severity.critical", label: "CRITICAL" },
};

export const DELIVERY_STATES = ["PENDING", "DELIVERED", "UNDELIVERED"] as const;
export type DeliveryStateName = (typeof DELIVERY_STATES)[number];

export const DELIVERY_VISUALS: Record<DeliveryStateName, StatusVisual> = {
  PENDING: { colorToken: "delivery-pending", iconId: "delivery-pending", labelKey: "delivery.PENDING", label: "Pending" },
  DELIVERED: { colorToken: "delivery-delivered", iconId: "delivery-delivered", labelKey: "delivery.DELIVERED", label: "Delivered" },
  UNDELIVERED: { colorToken: "delivery-undelivered", iconId: "delivery-undelivered", labelKey: "delivery.UNDELIVERED", label: "Undelivered" },
};

/** NO CONTACT is a dashed outline with the signal-off icon, not a colour (design.md). */
export const NO_CONTACT_VISUAL = { colorToken: "no-contact" as ColorToken, iconId: "signal-off", labelKey: "noContact", label: "NO CONTACT" };
