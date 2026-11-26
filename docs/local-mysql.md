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
