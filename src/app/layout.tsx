import type { ReactNode } from "react";
import type { Viewport } from "next";
import { plexMono, plexSans } from "../design/fonts";
import { themeScriptForRequest } from "../server/theme-script-source";
import "../design/tokens.css";
import "../design/global.css";

/** The theme script carries the sunrise and sunset times of the active configuration at the time of each request (Req 13.9). */
export const dynamic = "force-dynamic";

export const metadata = { title: "GhostLink" };

/** Pinch zoom stays allowed: no maximumScale and no userScalable=no (Req 49). */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};


/** `data-theme` is set before first paint by the inline script from `theme-script.ts` (Req 45.5). */
export default function RootLayout({ children }: { children: ReactNode }) {
  const themeScript = themeScriptForRequest();
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
