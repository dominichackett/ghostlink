# Reaching GhostLink from a phone on the LAN

1. Find the PC's IPv4 address on the Wi-Fi or Ethernet adapter with `ipconfig`. Ignore `vEthernet`, WSL and Hyper-V adapters (172.17.x and similar).
2. Put the phone on the same network and open `http://<PC LAN IP>:3000/driver` (Driver App) or `/dashboard`.
3. Windows Defender Firewall asks whether `node.exe` may accept connections the first time. Allow **Private networks** only. Do not tick Public networks.

## Dev server (`npm run dev`)

Next.js dev mode blocks requests to `/_next/*` and the HMR socket from any origin it does not know. Without a match the page shows the start screen and never hydrates. `next.config.ts` sets `allowedDevOrigins` to the private IPv4 ranges (`10.*.*.*`, `192.168.*.*`, `172.16-31.*.*`) and `*.local`. Hostnames or public-range addresses go in `GHOSTLINK_DEV_ORIGINS` in `.env.local` (comma-separated, no port, added to the defaults). A change to `next.config.ts` or `.env.local` needs a dev server restart.

## Production (`npm run build; npm start`)

Production mode does not check dev origins, so the phone works with no extra setting. Use it for field tests where HMR is not needed.

## Radio audio needs HTTPS or localhost

Browsers expose `AudioWorklet` and the microphone only on secure origins (HTTPS or `localhost`). Over plain `http://<LAN IP>` the Driver App still starts. It shows "Radio audio is off because this page is not secure" in the menu notices and sends statuses, beacons and tickets over the internet path only. VHF transmit and receive need the app served over HTTPS (for example behind a reverse proxy with a certificate the phone trusts) or opened on the same device through `localhost`.
