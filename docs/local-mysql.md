# Local MySQL

GhostLink reads its database settings from the environment. `npm run dev` and `npm start` also load `.env.local` if it exists (Node `--env-file-if-exists`). Variables already set in the environment win over the file. Without the file, behavior is unchanged.

## Setup

1. Copy `.env.example` to `.env.local` and set the values. `.env.local` is gitignored.
2. Start a MySQL 8 container with a named volume so data survives restarts:

```powershell
docker volume create ghostlink-data
docker run -d --name ghostlink-db --restart unless-stopped -v ghostlink-data:/var/lib/mysql -p 127.0.0.1:3306:3306 `
  -e MYSQL_ROOT_PASSWORD=<root-password> -e MYSQL_DATABASE=ghostlink -e MYSQL_USER=ghostlink -e MYSQL_PASSWORD=<app-password> mysql:8
```

3. Run `npm run dev`. The server runs migrations on first connect. Check `http://localhost:3000/api/health`.

## Where the configuration comes from

The database holds the System Configuration. `config/system-config.ts` (the Seed File) is only the starting point.

- **First connect to an empty database.** The server copies every part of the Seed File into the `cfg_*` tables, sets version 1 and marks the database as seeded. This happens once.
- **Every later start.** The server reads the configuration from the database. `/api/health` reports `"config": {"source": "DATABASE", "version": N}`.
- **MySQL unavailable at start.** The server still starts. It uses the last configuration it read from the database, saved in `.cache/config-snapshot.json` (git-ignored, path can be changed with `GHOSTLINK_CONFIG_SNAPSHOT`). With no snapshot it uses the Seed File. `source` is then `SNAPSHOT` or `SEED_FILE`. When MySQL connects, the database configuration replaces it.

### Editing `config/system-config.ts` after seeding

Editing the file no longer changes a running system. The file is not watched any more. After a restart it still has no effect, because the seeded database wins. The only exception is the `db` block (pool size and connection retries). The server reads it from the file at every start, so a change there applies after a restart.

For accounts, sessions, backups and the audit trail, see [config-in-database.md](config-in-database.md).

To change the configuration, use the Settings area of the Dispatch Dashboard (`/dashboard/settings`), which applies a change at once without a restart. Until Settings exists, a file edit only takes effect on a database that has not been seeded yet, for example a new, empty database.

The app uses the `ghostlink` user, never root. Keep the root password only for backups.

## Migrations

`npm run db:migrate` (drizzle-kit) needs `DATABASE_URL` and does not read `.env.local`. It is not needed for normal use because the server migrates itself.

## Integration tests

Use a separate throwaway container and set `MYSQL_TEST_URL` for the one command only:

```powershell
docker run -d --name ghostlink-test-db -p 127.0.0.1:3316:3306 -e MYSQL_ROOT_PASSWORD=<pw> mysql:8
$env:MYSQL_TEST_URL = "mysql://root:<pw>@127.0.0.1:3316/ghostlink_test"; npm test; Remove-Item Env:MYSQL_TEST_URL
docker rm -f ghostlink-test-db
```
