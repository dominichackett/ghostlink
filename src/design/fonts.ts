import localFont from "next/font/local";

/**
 * Self-hosted IBM Plex (SIL OFL, see assets/fonts/OFL-*.txt). No third-party font host is used,
 * so the apps work offline on the LAN (Req 42.11, 43.1, 43.2, 43.4).
 * `display: "block"` avoids a fallback-font flash on the first paint.
 */
export const plexSans = localFont({
  src: [
    { path: "../../assets/fonts/IBMPlexSans-400.woff2", weight: "400", style: "normal" },
    { path: "../../assets/fonts/IBMPlexSans-500.woff2", weight: "500", style: "normal" },
    { path: "../../assets/fonts/IBMPlexSans-600.woff2", weight: "600", style: "normal" },
    { path: "../../assets/fonts/IBMPlexSans-700.woff2", weight: "700", style: "normal" },
  ],
  display: "block",
  variable: "--ff-plex-sans",
});

export const plexMono = localFont({
  src: [
    { path: "../../assets/fonts/IBMPlexMono-400.woff2", weight: "400", style: "normal" },
    { path: "../../assets/fonts/IBMPlexMono-500.woff2", weight: "500", style: "normal" },
    { path: "../../assets/fonts/IBMPlexMono-700.woff2", weight: "700", style: "normal" },
  ],
  display: "block",
  variable: "--ff-plex-mono",
});
