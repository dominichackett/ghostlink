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

## Behind an HTTPS proxy or tunnel

A proxy or tunnel that ends TLS hands GhostLink a plain HTTP connection, often with `Host` rewritten to `localhost:3000`, while the browser sends `Origin: https://<public host>`. Without help, Settings sign-in fails with "The request failed the cross-site check". The session cookie also lacks `Secure`, and the audit trail records the proxy's address.

Set `GHOSTLINK_TRUSTED_PROXIES` in `.env.local` to the proxy's address as the GhostLink server sees it, then restart the server (it is read once at startup):

```
GHOSTLINK_TRUSTED_PROXIES=loopback
```

- The value is a comma-separated list of IPv4 or IPv6 addresses, plus the keyword `loopback` (127.0.0.0/8 and `::1`). `::ffff:127.0.0.1` counts as `127.0.0.1`.
- An entry that cannot be parsed is logged at startup (`GHOSTLINK_TRUSTED_PROXIES: ignoring entry ...`) and skipped. The server keeps running.
- Only requests whose connection comes from a listed address use `X-Forwarded-Proto` (`http` or `https`), `X-Forwarded-Host` (or `Forwarded`) and `X-Forwarded-For`. The client address is the right-most `X-Forwarded-For` entry that is not itself a listed proxy. Every other connection ignores these headers.
- **List only proxies that overwrite these headers.** A proxy that passes a client's `X-Forwarded-*` values through lets that client choose its scheme, host and audit address.
- With the variable unset, nothing changes.

The proxy must send the original host (keep `Host`, or set `X-Forwarded-Host`) and `X-Forwarded-Proto`. WebSocket (`/ws`) must be proxied too.

**Caddy** (runs on the same PC, so `loopback`). It sends `X-Forwarded-*` and keeps the original `Host` by default:

```
ops.example.com {
    reverse_proxy localhost:3000
}
```

**nginx** (same PC, `loopback`):

```
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
}
```

`$connection_upgrade` needs a `map $http_upgrade $connection_upgrade { default upgrade; '' close; }` in the `http` block. Using `$remote_addr` (not `$proxy_add_x_forwarded_for`) discards any client-supplied chain.

**cloudflared** (same PC, `loopback`). Point the tunnel at `http://localhost:3000`. It sends `X-Forwarded-Proto` and `X-Forwarded-For`, and the original `Host` unless `originRequest.httpHostHeader` is set. Leave that setting unset.

**ngrok** (same PC, `loopback`): `ngrok http 3000`. It sends `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For`. The browser then uses the `https://<name>.ngrok-free.app` address, which becomes the origin that is accepted.
