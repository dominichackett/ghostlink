import type { ReactNode } from "react";
import type { Viewport } from "next";
import { plexMono, plexSans } from "../design/fonts";
import { buildThemeScript } from "../design/theme-script";
import systemConfig from "../../config/system-config";
import "../design/tokens.css";
import "../design/global.css";

export const metadata = { title: "GhostLink" };

/** Pinch zoom stays allowed: no maximumScale and no userScalable=no (Req 49). */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

const THEME_SCRIPT = buildThemeScript({
  sunriseLocal: systemConfig.ui.sunriseLocal,
  sunsetLocal: systemConfig.ui.sunsetLocal,
});

/** `data-theme` is set before first paint by the inline script from `theme-script.ts` (Req 45.5). */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
