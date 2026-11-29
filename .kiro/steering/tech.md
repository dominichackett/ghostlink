# Tech Stack

- **Language:** TypeScript throughout (`strict`, ES2022, ESM, `moduleResolution: bundler`). Path alias `@/*` maps to `src/*`.
- **Frontend:** Next.js 16 (App Router), React 19, Radix UI primitives, CSS Modules, TanStack Table and Virtual, lucide-react, MapLibre GL with a self-hosted PMTiles tileset (works offline on the LAN).
- **Backend:** custom Node server `server.ts` run with `tsx`. It hosts Next.js, a `ws` WebSocket and SSE sync server, the Kiro Crew Agent and schedulers. Next.js route handlers cannot host WebSocket upgrades, so do not switch to `next start`.
- **Database:** MySQL 8.x through Drizzle ORM and `mysql2`. Schema is in `src/server/db/schema.ts`. Migrations are generated into `drizzle/`.
- **Testing:** Vitest (node environment) and fast-check for property-based tests. Playwright with axe-core is for e2e and accessibility (`tests/e2e/`, excluded from Vitest).
- **Linting:** ESLint and Stylelint (`stylelint-config-standard`).

## Commands

| Task | Command |
|---|---|
| Dev server | `npm run dev` |
| Production | `npm start` |
| Tests (single run) | `npm test` |
| Generate migration | `npm run db:generate` |
| Apply migrations | `npm run db:migrate` |

`vitest` picks up `tests/**/*.test.ts` and `src/**/*.test.ts`.

Planned scripts from `tasks.md` that are not in `package.json` yet: `tokens` (generate `tokens.css`), `lint`, `check:ui-review` and `verify` (tokens check, lint, tests, build, Playwright). Check `package.json` before running any of them.

See `testing.md` for test rules and `ui.md` for styling and accessibility rules.

## Conventions

- No secrets in code. MySQL host, port, user and password and `DATABASE_URL` come from environment variables only.
- System configuration (call signs, sites, vehicle classes, demurrage rates) lives in `config/system-config.ts`, validated by `config/config-schema.ts` and hot-reloaded by `src/server/config-provider.ts`.
- Haul volume (cubic yards) and inventory are stored as integer tenths to avoid floating-point drift.
- Rejected radio frames cannot be resent. Accept out-of-range but structurally valid data, flag it with an alert, and return 400 only for structural errors.
- Agent rules run inside the ingest transaction. Collect broadcast events during it and publish after commit.
- Never edit applied migrations in `drizzle/`. Generate a new one.
- Styling must use the design token module (see `ui.md`).
- DSP (AFSK modulator and demodulator) is plain classes testable in Node. AudioWorklets are thin wrappers.
- Protocol changes need matching tests, including round-trip property tests.
- Shell is PowerShell on Windows. Chain commands with `;`.
