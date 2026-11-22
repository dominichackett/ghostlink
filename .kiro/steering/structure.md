# Project Structure

```
config/          System config (system-config.ts) and its schema/validation (config-schema.ts)
drizzle/         Generated SQL migrations and meta snapshots (do not hand-edit)
docs/ui-review/  UI review artifacts
assets/fonts/    Self-hosted fonts
src/
  app/           Next.js App Router: layout.tsx, dashboard/, driver/, api/ (e.g. api/health/route.ts)
  protocol/      Frame protocol v0x02: constants, types, crc16, frame-id, return-reasons. Single source of truth for encoder, decoder, ingest and tests
  modem/         AFSK Bell 202 modulator/demodulator and worklets
  driver/        Driver App logic (transport selector, outbox, ticket receiver, beacons)
  dashboard/     Dispatch Dashboard components and logic
  server/        Server modules; db/schema.ts (Drizzle), config-provider.ts
  geo/           Geographic helpers (distance, bearing, ETA)
  design/        Design tokens (one TypeScript token module generates all CSS variables)
  ui/            Shared UI: primitives/ (Radix wrappers), icons/
  copy/          UI text strings
tests/           Mirrors src/ by area: protocol, modem, server, driver, dashboard, geo, design, integration
.kiro/specs/radio-kiro/   requirements.md, design.md, tasks.md
server.ts        Custom Node entry (root, referenced by npm scripts). Not created yet (tasks.md task 1.4)
scripts/         Planned build and check scripts (build-tokens.ts, check-ui-review.ts)
```

Planned, not yet present: `src/server/container.ts` (service container on `globalThis.__ghostlink`), `src/design/tokens.ts`, `src/design/screens.ts`, `docs/ui-review-checklist.md`, `tests/e2e/`.

## Conventions

- Several `src/` folders contain only `.gitkeep`. They are planned and populated per `tasks.md`. Put new code in the folder that matches its role.
- Tests live in `tests/<area>/*.test.ts` and are named after the module (e.g. `primitives.test.ts`, `config.test.ts`). Import source with relative paths.
- Protocol logic belongs in `src/protocol/`. Do not duplicate frame parsing or CRC elsewhere.
- Pages in `src/app/` stay thin and delegate to `src/driver/` or `src/dashboard/`.
- Check `tasks.md` for the current task list before starting new features.
