# GhostLink (RadioKiro)

Off-grid fleet and dispatch for a construction supply chain in Trinidad: quarries, block and concrete plants, and job sites.

Drivers' phones plug into the cab VHF radios. Delivery tickets, GPS beacons and status updates travel as 1200-baud Bell 202 AFSK audio frames, so the system works with no cellular signal or SIM. When the server is reachable, the same frame goes over HTTP instead, and the server drops duplicates by Frame ID.

## What's in it

- **Driver App** (`/driver`): the in-cab phone app. Large touch targets, day and night themes, status buttons, haul entry in yd³, pour entry in m³, and ticket display.
- **Dispatch Dashboard** (`/dashboard`): a dense console with the fleet, an offline map, alerts, inventory, billing, tickets and a Settings area for the system configuration.
- **Kiro Crew Agent**: deterministic rules (no LLM) for stockpile inventory and haul volume, demurrage billing, hydration timers, pour and returned-concrete tracking, and low-stock alerts.
- **Server**: a custom Node server (`server.ts`) that hosts Next.js, a WebSocket and SSE sync server, the agent and the schedulers. It runs on the LAN and contacts no outside host.

Dump trucks haul aggregate in cubic yards (yd³). Ready-mix trucks carry concrete in cubic metres (m³).

## Requirements

- Node.js 24 (developed on 24.22) and npm
- MySQL 8, for example in Docker
- Windows with PowerShell is the development setup. Commands below are PowerShell.

## Getting started

1. Install packages:

   ```powershell
   npm install
   ```

2. Start MySQL with a named volume so data survives restarts:

   ```powershell
   docker volume create ghostlink-data
   docker run -d --name ghostlink-db --restart unless-stopped -v ghostlink-data:/var/lib/mysql -p 127.0.0.1:3306:3306 `
     -e MYSQL_ROOT_PASSWORD=<root-password> -e MYSQL_DATABASE=ghostlink -e MYSQL_USER=ghostlink -e MYSQL_PASSWORD=<app-password> mysql:8
   ```

3. Copy `.env.example` to `.env.local` and fill in the MySQL settings. `.env.local` is gitignored. Never commit real passwords.

4. Start the dev server:

   ```powershell
   npm run dev
   ```

   The server applies the database migrations on its first connection and seeds the system configuration from `config/system-config.ts` once.

5. Check `http://localhost:3000/api/health`. It should report `"server":"ok"` and `"db":"ok"`.

6. Create the first administrator for the Dashboard Settings area:

   ```powershell
   npm run admin:create -- --username <name>
   ```

7. Build the map tiles (see [Map tiles](#map-tiles)). Without them the Dashboard map is empty.

8. Open `http://localhost:3000/dashboard` and `http://localhost:3000/driver`.

## Using a phone on the LAN

Put the phone on the same network and open `http://<PC LAN IP>:3000/driver`. Allow `node.exe` through Windows Firewall for private networks only.

Browsers only allow the microphone and audio processing on HTTPS or `localhost`. Over plain `http://<LAN IP>` the Driver App works, but it sends over HTTP only and the radio path is off. See [docs/lan-access.md](docs/lan-access.md).

## Map tiles

The Dashboard map reads a vector basemap of Trinidad from `public/tiles/trinidad.pmtiles`. The file is about 15 MB and is not in git, so a fresh clone shows an empty map until you build it. You need internet once, and the `pmtiles` command line tool from https://github.com/protomaps/go-pmtiles/releases.

Run these commands from the repository root. First make sure the `public\tiles` folder exists. `pmtiles extract` does not create it and fails if it is missing:

```powershell
New-Item -ItemType Directory -Force public\tiles | Out-Null
```

Then extract the map. This command reads the list of builds Protomaps currently keeps, picks the newest one and extracts Trinidad and Tobago from it:

```powershell
$build = (Invoke-RestMethod https://build-metadata.protomaps.dev/builds.json | Sort-Object uploaded | Select-Object -Last 1).key
pmtiles extract "https://build.protomaps.com/$build" public\tiles\trinidad.pmtiles --bbox=-61.95,10.03,-60.89,10.85 --maxzoom=15
pmtiles show public\tiles\trinidad.pmtiles
```

If you'd rather use a fixed build, run this instead, after creating the folder. This build stays available because it is the last build of basemap version 4.15.1:

```powershell
pmtiles extract https://build.protomaps.com/20260811.pmtiles public\tiles\trinidad.pmtiles --bbox=-61.95,10.03,-60.89,10.85 --maxzoom=15
```

Don't copy a date from an old guide. Protomaps deletes daily builds after one week, so an old date returns 404. The list of current builds is at https://maps.protomaps.com/builds.

- `--bbox` is `west,south,east,north` and covers Trinidad and Tobago.
- `--maxzoom=15` matches `MAP_MAX_ZOOM` in `src/design/map-style.ts`. Don't raise it on its own.
- Reload the Dashboard after the file is written. The server reads it from disk, so no restart is needed.

The extract downloads only the parts it needs, not the whole planet file. The Satellite and Hybrid map types need a second file, `public/tiles/trinidad-imagery.pmtiles`, built with `npm run map:imagery`. Without it those two map types show as not installed. See [docs/basemap.md](docs/basemap.md) for both files.

## Configuration

After the first start, the system configuration (call signs, sites, vehicle classes, rates, thresholds) lives in the database. Change it in the Dashboard at `/dashboard/settings`. Editing `config/system-config.ts` only affects a new, empty database. See [docs/config-in-database.md](docs/config-in-database.md).

## Commands

| Task | Command |
|---|---|
| Dev server | `npm run dev` |
| Production build and start | `npm run build`, then `npm start` |
| Unit and property tests | `npm test` |
| Type check | `npx tsc --noEmit` |
| Lint (ESLint and Stylelint) | `npm run lint` |
| Playwright e2e and accessibility tests | `npm run test:e2e` |
| All checks | `npm run verify` |
| Rebuild the AFSK audio worklets | `npm run worklets` |
| Regenerate design token CSS | `npm run tokens` |
| Generate a migration | `npm run db:generate` |
| Create an administrator | `npm run admin:create -- --username <name>` |
| Reset an administrator password | `npm run admin:reset-password` |

MySQL integration tests run only when `MYSQL_TEST_URL` is set. Point it at a throwaway container, never the real database. See [docs/local-mysql.md](docs/local-mysql.md).

## Project layout

```
config/       System configuration seed file and its schema
drizzle/      Generated SQL migrations (do not edit applied ones)
docs/         Operations guides and UI review records
scripts/      Build and admin scripts
server.ts     Custom Node server entry
src/
  app/        Next.js App Router pages and API routes
  protocol/   Frame protocol v0x02 (single source of truth)
  modem/      AFSK Bell 202 modulator, demodulator and worklets
  driver/     Driver App logic and UI
  dashboard/  Dispatch Dashboard logic and UI
  server/     Ingest, Crew Agent, database, sync and HTTP handlers
  design/     Design tokens
  ui/         Shared components and icons
  copy/       UI text
tests/        Vitest tests by area, plus Playwright specs in tests/e2e
```

## Documentation

- [docs/local-mysql.md](docs/local-mysql.md): database setup and integration tests
- [docs/lan-access.md](docs/lan-access.md): reaching the apps from a phone
- [docs/config-in-database.md](docs/config-in-database.md): configuration, accounts, sessions, audit trail and backups
- [docs/basemap.md](docs/basemap.md): the offline map tiles and satellite imagery
- [docs/deploying-haul-cubic-yards.md](docs/deploying-haul-cubic-yards.md): switching hauls and stockpiles to cubic yards
- [docs/screen-reader-pass.md](docs/screen-reader-pass.md): manual screen-reader checks
- `.kiro/specs/`: requirements, design and task lists for each feature

## License

GhostLink is released under the [MIT License](LICENSE).

Third-party material keeps its own licence:

- IBM Plex fonts in `assets/fonts/`: SIL Open Font License 1.1 (see the `OFL-*.txt` files there).
- Map data, when you build the tiles: OpenStreetMap contributors under the Open Database License (ODbL), built by Protomaps. Satellite imagery contains modified Copernicus Sentinel data. See [docs/basemap.md](docs/basemap.md).
