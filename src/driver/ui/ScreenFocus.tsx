"use client";
// Announces a Driver screen change (Req 49.1). After each render it reads which screen `<main data-screen>` is shown.
// When that changes it sets the page title (`Haul entry, GhostLink`) and moves focus to the screen's `<h1>` (tabIndex -1),
// which a screen reader then speaks. Focus does not move on the first screen shown, nor when the startup screen is
// replaced, so the app does not take focus on load. A screen replaced by a user action or by a cancellation notice is
// announced. Render it once inside the shell.
//
// The Plant Picker is the exception on the way back: it was opened by the DUMPED AT HOPPER button, so closing it returns
// focus to that button (haul-cubic-yards Req 11.7). The button is disabled while the frame is being handed over, and a
// disabled button cannot take focus, so the return is retried on each render until the button is enabled. It is dropped
// when the driver presses a key or touches the screen first, or when Main is left.

import { useEffect, useRef } from "react";
import { driverDocumentTitle, driverScreenNames } from "../../copy/terms";

/** `data-status` of the button the Plant Picker returns focus to. */
const PLANT_PICKER_OPENER = "DUMPED_AT_HOPPER";

export function ScreenFocus() {
  const last = useRef<string | null>(null);
  const returnTo = useRef<string | null>(null);
  useEffect(() => {
    const main = document.querySelector<HTMLElement>("main[data-screen]");
    const id = main?.dataset.screen ?? null;
    if (!main || !id) return;
    if (id !== last.current) {
      const previous = last.current;
      last.current = id;
      document.title = driverDocumentTitle((driverScreenNames as Record<string, string>)[id] ?? id);
      returnTo.current = previous === "PlantPicker" && id === "Main" ? PLANT_PICKER_OPENER : null;
      if (previous === null || previous === "Startup") return;
      if (returnTo.current === null) {
        main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
        return;
      }
    }
    if (returnTo.current !== null) {
      const button = main.querySelector<HTMLButtonElement>(`button[data-status="${returnTo.current}"]`);
      if (button && !button.disabled) {
        button.focus({ preventScroll: true });
        returnTo.current = null;
      } else if (id === "Main" && !button) {
        // The button is not on this screen (a vehicle without it): fall back to the heading.
        main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
        returnTo.current = null;
      }
    }
  });
  useEffect(() => {
    const drop = () => {
      returnTo.current = null;
    };
    document.addEventListener("keydown", drop, true);
    document.addEventListener("pointerdown", drop, true);
    return () => {
      document.removeEventListener("keydown", drop, true);
      document.removeEventListener("pointerdown", drop, true);
    };
  }, []);
  return null;
}
