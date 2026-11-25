"use client";
// Announces a Driver screen change (Req 49.1). After each render it reads which screen `<main data-screen>` is shown.
// When that changes it sets the page title (`Haul entry, GhostLink`) and moves focus to the screen's `<h1>` (tabIndex -1),
// which a screen reader then speaks. Focus does not move on the first screen shown, nor when the startup screen is
// replaced, so the app does not take focus on load. A screen replaced by a user action or by a cancellation notice is
// announced. Render it once inside the shell.

import { useEffect, useRef } from "react";
import { driverDocumentTitle, driverScreenNames } from "../../copy/terms";

export function ScreenFocus() {
  const last = useRef<string | null>(null);
  useEffect(() => {
    const main = document.querySelector<HTMLElement>("main[data-screen]");
    const id = main?.dataset.screen ?? null;
    if (!main || !id || id === last.current) return;
    const previous = last.current;
    last.current = id;
    document.title = driverDocumentTitle((driverScreenNames as Record<string, string>)[id] ?? id);
    if (previous === null || previous === "Startup") return;
    main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  });
  return null;
}
