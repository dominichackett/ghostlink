"use client";
// Notices of the Driver App: the persistent "VHF ticket receipt is off" warning with its one-tap Enable control
// (Req 33.3), the message of a failed status, the no-GPS-fix indicator (Req 5.4), the Wake Lock warning (Req 24.6)
// and the background notice that is always shown (Req 24.7). Each notice carries an icon and text.
//
// Layout budget (design.md, Main screen): with 7 buttons and an Active Ticket only 52 px remain at 360x640. The Main
// screen therefore shows the single highest-priority notice (`mode="primary"`, short copy for the receipt warning, at
// most one 48 px row) and the menu sheet lists every notice in full (`mode="all"`).

import { driverLabels, vhfReceiptOffShortMessage } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import type { IconId } from "../../ui/icons/registry";
import type { DriverViewModel } from "./driver-controller";
import styles from "./Notices.module.css";

export interface NoticesProps {
  view: DriverViewModel;
  /** Message of the last status that could not be sent or opened. */
  notice: string | null;
  onEnableRx: () => void;
  /** `primary`: the highest-priority notice only, in short form. `all`: every notice in full. Default `all`. */
  mode?: "primary" | "all";
}

interface Item {
  key: string;
  tone: "bad" | "warn" | "info";
  icon: IconId;
  text: string;
  action?: { label: string; onClick: () => void };
}

/**
 * Notices in priority order: receipt off, failed status, no fix, Wake Lock, background. The Main screen shows the first
 * of receipt off and failed status only; no fix and Wake Lock are warnings in the indicator strip there, and the
 * background notice is in the menu sheet only.
 */
export function noticeItems(view: DriverViewModel, notice: string | null, onEnableRx: () => void, short: boolean): Item[] {
  const items: Item[] = [];
  if (view.rxOffBanner) {
    items.push({
      key: "rx-off",
      tone: "bad",
      icon: "signal-off",
      text: short ? vhfReceiptOffShortMessage() : view.rxOffBanner,
      action: { label: driverLabels.enable, onClick: onEnableRx },
    });
  }
  if (view.audioUnavailable) {
    items.push({ key: "audio-unavailable", tone: "warn", icon: "signal-off", text: view.audioUnavailable });
  }
  if (notice) items.push({ key: "notice", tone: "bad", icon: "severity-critical", text: notice });
  if (view.noGpsFixIndicator) items.push({ key: "no-fix", tone: "warn", icon: "satellite", text: view.noGpsFixIndicator });
  if (view.wakeLockWarning) items.push({ key: "wake-lock", tone: "warn", icon: "severity-warning", text: view.wakeLockWarning });
  items.push({ key: "background", tone: "info", icon: "severity-info", text: view.backgroundNotice });
  return items;
}

export function Notices({ view, notice, onEnableRx, mode = "all" }: NoticesProps) {
  const primary = mode === "primary";
  const all = noticeItems(view, notice, onEnableRx, primary);
  const items = primary ? all.filter((n) => n.key === "rx-off" || n.key === "notice").slice(0, 1) : all;

  return (
    <ul className={styles.list} data-part="notices" data-mode={mode}>
      {items.map((n) => (
        // The live-region role sits on an inner element: an `li` with its own role breaks the list semantics (axe `list`).
        // Politeness follows severity (Req 49.6): `bad` is assertive (`alert`), `warn` and `info` are polite (`status`).
        <li key={n.key} className={styles.item} data-key={n.key}>
          <div className={styles.notice} data-tone={n.tone} role={n.tone === "bad" ? "alert" : "status"}>
            <Icon id={n.icon} size="sm" className={styles.icon} />
            <span className={styles.text}>{n.text}</span>
            {n.action ? (
              <Button className={styles.action} onClick={n.action.onClick}>{n.action.label}</Button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
