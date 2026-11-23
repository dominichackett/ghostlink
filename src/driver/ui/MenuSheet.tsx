"use client";
// Menu sheet of the Driver App on the shared `Dialog`: Directions, Theme, Vibration and Change Driver
// (design.md, Driver App layouts; Req 4.4, 15.1, 45.5, 45.12). Every row is a 48 px tap target.

import { useState } from "react";
import { directionsUnavailableMessage, driverLabels } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import { IconButton } from "../../ui/icons/IconButton";
import { Dialog } from "../../ui/primitives/Dialog";
import { Switch } from "../../ui/primitives/Switch";
import type { ThemeMode } from "../theme-resolver";
import type { DriverController, DriverViewModel } from "./driver-controller";
import { Notices } from "./Notices";
import styles from "./MenuSheet.module.css";

export interface MenuSheetProps {
  controller: DriverController;
  view: DriverViewModel;
  /** Message of the last status that could not be sent or opened. */
  notice?: string | null;
  /** Opens the Directions Screen of task 18.3. Undefined when that screen is not available in this build. */
  onDirections?: () => void;
}

const THEME_CHOICES: ReadonlyArray<{ mode: ThemeMode; label: string }> = [
  { mode: "auto", label: driverLabels.themeAuto },
  { mode: "day", label: driverLabels.themeDay },
  { mode: "night", label: driverLabels.themeNight },
];

export function MenuSheet({ controller, view, notice = null, onDirections }: MenuSheetProps) {
  const [open, setOpen] = useState(false);
  const directionsReason = onDirections ? null : directionsUnavailableMessage();

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={driverLabels.menuTitle}
      closeLabel={driverLabels.menuClose}
      trigger={<IconButton icon="menu" label={driverLabels.menu} />}
    >
      <div className={styles.sheet} data-screen="MenuSheet">
        <div className={styles.row}>
          <Button
            className={styles.wide}
            disabled={!onDirections}
            aria-describedby={directionsReason ? "menu-directions-reason" : undefined}
            onClick={() => {
              setOpen(false);
              onDirections?.();
            }}
          >
            <Icon id="navigation" size="md" />
            <span>{driverLabels.directions}</span>
          </Button>
          {directionsReason ? (
            <p id="menu-directions-reason" className={styles.reason}>{directionsReason}</p>
          ) : null}
        </div>

        <div className={styles.row} role="radiogroup" aria-label={driverLabels.theme}>
          <span className={styles.name}>{driverLabels.theme}</span>
          <div className={styles.choices}>
            {THEME_CHOICES.map((c) => {
              const selected = view.settings.themeMode === c.mode;
              return (
                <Button
                  key={c.mode}
                  role="radio"
                  aria-checked={selected}
                  data-pressed={selected ? "true" : undefined}
                  className={styles.choice}
                  onClick={() => controller.setThemeMode(c.mode)}
                >
                  {selected ? <Icon id="check" size="sm" /> : null}
                  <span>{c.label}</span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className={styles.row}>
          <span className={styles.name}>{driverLabels.vibration}</span>
          <Switch
            checked={view.settings.vibrationEnabled}
            onCheckedChange={(on) => controller.setVibration(on)}
            label={driverLabels.vibration}
          />
        </div>

        <section className={styles.row} aria-label={driverLabels.noticesTitle}>
          <span className={styles.name}>{driverLabels.noticesTitle}</span>
          <div className={styles.wide}>
            <Notices view={view} notice={notice} onEnableRx={() => void controller.enableRx()} mode="all" />
          </div>
        </section>

        <Button
          variant="danger"
          className={styles.wide}
          onClick={() => {
            setOpen(false);
            void controller.changeDriver();
          }}
        >
          {driverLabels.changeDriver}
        </Button>
      </div>
    </Dialog>
  );
}
