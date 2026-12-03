# Configuration in the database: operations guide

This guide is for the person who runs GhostLink on a Windows PC with MySQL in Docker (see [local-mysql.md](local-mysql.md) for that setup). It covers where the configuration lives, how administrator accounts work, and what to do when something goes wrong. Commands are PowerShell, run in the project folder (`c:\projects\ghostlink`).

Spec: `.kiro/specs/ghostlink-admin-maps/requirements.md`, Requirements 1 to 3, 8, 9, 11 and 24 to 25.

## 1. What changed from radio-kiro (Requirement 24)

Previously the system configuration was only the file `config/system-config.ts`. It now lives in MySQL and an administrator edits it in the browser. The table lists each radio-kiro requirement that this changes. Everything else in radio-kiro is unchanged.

| radio-kiro requirement | Status | What applies now |
|---|---|---|
| Req 13.5: configuration is a TypeScript file | Superseded for storage | Values are stored in MySQL (`cfg_*` tables). The types and validation stay TypeScript in `config/config-schema.ts`. |
| Req 13.6: apply an updated configuration without a restart | Narrowed | The trigger is a committed change in Settings. Editing `config/system-config.ts` after seeding triggers nothing. |
| Req 13.8 and Req 14.11: pool size and retry settings come from the configuration | Superseded as to the source | These form the `db` bootstrap block. They stay in `config/system-config.ts` and are read from the file at every start. |
| Req 31.2: range of site latitude and longitude | Narrowed | Site coordinates must also lie inside the map bounds that are part of the configuration (west, south, east, north). |
| Req 47.1: self-hosted map, no third-party tile service | Continues | The satellite tileset is a second self-hosted source. |
| Req 47.3 and 47.4: truck and site markers | Continues | They apply on every map type. |
| Req 7.3: the state snapshot sent to Dashboard clients | Extended | The snapshot now includes the Configuration Version. |

Other changes you will notice:

- A new admin area at `/dashboard/settings`, protected by individual administrator accounts.
- A map type switch (vector or satellite) and a pin picker on the ticket form. These do not need operator action.
- The shared PIN and the typed operator name from earlier designs do not exist. Every change is attributed to a named account.

## 2. Where the configuration lives

### Tables

All configuration is stored in MySQL, in the same `ghostlink` database as the operational data:

- `cfg_meta` holds the Configuration Version and the "seeded" marker.
- `cfg_vehicle_classes`, `cfg_call_signs`, `cfg_sites`, `cfg_loading_sites`, `cfg_low_stock`, `cfg_return_reasons`, `cfg_status_labels` hold lists.
- `cfg_hydration`, `cfg_transport`, `cfg_beacon`, `cfg_tickets`, `cfg_pour`, `cfg_theme`, `cfg_server`, `cfg_map` each hold one row.
- `cfg_audit` holds the audit trail (section 6).
- `admin_accounts` and `admin_sessions` hold administrator accounts and sign-ins (sections 3 and 4).

The server creates these tables itself with its migrations the first time it connects.

### Seeding, once

On the first start against an empty database, the server copies the whole `config/system-config.ts` into the `cfg_*` tables, sets the version to 1, writes one audit entry with the actor `system`, and marks the database as seeded. This happens once. If the seeding fails, nothing is kept and the next start tries again.

### After seeding, the file changes nothing

- Editing `config/system-config.ts` has no effect on a running server and no effect after a restart. The database wins.
- The one exception is the `db` block (pool size and connection retry settings). It is read from the file at every start, so a change there applies after you restart the server.
- MySQL host, port, user and password are never in the file. They come from `.env.local` (see `local-mysql.md`).

To change anything else, sign in to Settings at `http://localhost:3000/dashboard/settings` and edit it there. A saved change applies at once, with no restart, and is recorded in the audit trail.

To start over from the file (for example on a new, empty database), the file is used again only because the database is not seeded. Do not empty the `cfg_*` tables on a live system to force this.

### Checking what is active

```powershell
Invoke-RestMethod http://localhost:3000/api/health | ConvertTo-Json -Depth 4
```

The `config` field shows `source` (`DATABASE`, `SNAPSHOT` or `SEED_FILE`) and `version`. Normal operation is `DATABASE`.

## 3. Administrator accounts

Settings needs an account. Every enabled administrator has the same rights: change every configuration part and manage every account. There are no roles. There is no email, so no password is ever sent to anyone.

### Create the first administrator

Run this on the server PC. MySQL must be running and `.env.local` must hold the `MYSQL_*` values.

```powershell
npm run admin:create -- --username alice
```

The `--` is required. Without it npm swallows `--username`. The command then asks for the password twice and does not show what you type. If you leave out `--username`, it asks for the username too.

To supply the password without typing it (for a script), use `--password-stdin`. The first line of standard input is the password. `--username` is required with it.

```powershell
Set-Content -Path "$env:TEMP\pw.txt" -Value "<the password>" -Encoding ascii
Get-Content "$env:TEMP\pw.txt" | npm run admin:create -- --username alice --password-stdin
Remove-Item "$env:TEMP\pw.txt"
```

The hidden prompt needs a real terminal. If you pipe input without `--password-stdin`, the command refuses and tells you to add it.

`--password <value>` (and `--password=<value>`, `-p`) is refused on purpose. Argument values show up in the process list and in the PowerShell history, so a password given that way would leak.

`admin:create` works only while no account exists. If one exists it exits with an error. Use Settings to add more accounts, or `admin:reset-password` to recover one.

The first administrator is not forced to change the password.

### Username and password rules

- Username: 3 to 32 characters from `a-z`, `0-9`, full stop, underscore and hyphen, starting with a letter or digit. Upper case is converted to lower case. Some names are reserved.
- Password: at least 10 and at most 128 characters. It must not be on the built-in list of common passwords and must not equal the username (ignoring case). There are no composition rules: no required digits, capitals or symbols. A long phrase is a good password.

### Manage accounts in Settings

Open Settings, then Accounts. The list shows username, enabled, must change password, locked until, last sign-in and created by. Any signed-in administrator can:

- **Create** an account. The server generates a 16-character Temporary Password and shows it once, in a dialog with a copy button. It cannot be shown again, so copy it before closing. The new administrator must change it at the first sign-in.
- **Disable** or **enable** an account. Disabling ends all its sessions at once. The account keeps its audit history.
- **Reset password.** A new Temporary Password is shown once. All the account's sessions end, its lockout is cleared and it must change the password at the next sign-in.
- **Delete** an account. Its sessions are deleted. Its name stays in the old audit entries.

Disabling or deleting your own account asks for a confirmation that says you will be signed out.

### The last-administrator rule

At least one enabled administrator must always remain. Disabling or deleting the last enabled one is refused (HTTP 409) with a message to enable or create another account first. Nothing is changed. To replace the only administrator, create the new account first.

### Forced password change

After a reset or a new account, the first sign-in shows only the change-password form and Sign out. Every other request is refused (`PASSWORD_CHANGE_REQUIRED`) until the password is changed. The new password must follow the rules above and differ from the old one. Changing your own password ends your other sessions and keeps the current one.

### When every administrator is locked out or has forgotten the password

On the server PC:

```powershell
npm run admin:reset-password -- --username alice
```

It prompts for the new password twice, hidden. `--password-stdin` works as for `admin:create`. The command sets the new password, clears the failed-attempt count and the lockout, ends all sessions of that account, and marks the account as must-change-password. Alice signs in with the new password and is then asked to choose her own.

If the username does not exist, the command exits with an error and changes nothing. The password rules apply here too. The command does not enable a disabled account. A disabled account still cannot sign in until another administrator enables it in Settings. The last-administrator rule means a disabled account is never the only one.

Both commands write an audit entry. The actor is shown as `host-cli:<Windows user name>`, for example `host-cli:User`. (The requirement says "the actor `host-cli` and the operating system user name". The code stores both in one name, joined by a colon. Filter by the full text.)

## 4. Sessions and lockout

### Sessions

- A session ends after **15 minutes without activity**, or **8 hours after sign-in**, whichever comes first. Any request in Settings counts as activity.
- Use SIGN OUT in Settings to end the session at once.
- Sessions are stored in MySQL, so **a server restart does not sign anyone out**. The browser cookie has no expiry date, so it is normally dropped when the browser closes. The session row stays in MySQL until it times out.
- Expired sessions are deleted from the table every 10 minutes. An expired session is refused even before it is deleted.
- A disabled account's sessions end when it is disabled.

### Lockout

- **5 failed sign-ins in a row** lock that account for **15 minutes**. The lock is stored in MySQL and survives a restart. While locked, even the correct password is refused (HTTP 429) and the page shows when signing in works again, in 24-hour Port of Spain time. Other accounts are not affected.
- A successful sign-in resets the count.
- **Known side effect:** anyone on the LAN who knows or guesses a username can lock that account by typing wrong passwords. They do not get access, but the owner is locked out for 15 minutes.

How to recover from a lockout, fastest first:

1. Another administrator opens Settings, Accounts, and resets the locked account's password. This clears the lockout and ends its sessions.
2. On the server PC, run `npm run admin:reset-password -- --username <name>`.
3. Wait 15 minutes. The lock then expires on its own.

If someone keeps locking an account, look for the pattern in the audit trail (`AUTH` entries with the event `SIGN_IN_FAILED`, with the remote address). Behind a proxy listed in `GHOSTLINK_TRUSTED_PROXIES`, that remote address is the client's address, not the proxy's. Lockout stays per account, so the address never locks other users out. See [lan-access.md](lan-access.md), "Behind an HTTPS proxy or tunnel".

### Settings from other PCs

Settings is a normal part of the Dashboard. Open `http://<server PC LAN IP>:3000/dashboard/settings` from any PC on the LAN, the same way as the Dashboard (see [lan-access.md](lan-access.md)). The server is plain HTTP on the LAN, so the password travels unencrypted on that network. Use it only on a LAN you trust.

## 5. MySQL dependency and the configuration snapshot

**Settings needs MySQL.** While MySQL is down, Settings cannot sign in, read accounts or save. It shows that MySQL is unavailable. Nothing is lost.

**The Dashboard and the Driver App keep running.** The server keeps the configuration it has in memory, and every time it activates a configuration from the database it writes the **Last Known Configuration Snapshot** to `.cache/config-snapshot.json`. (Set `GHOSTLINK_CONFIG_SNAPSHOT` to use another path.)

At start, if MySQL cannot be reached:

1. The server uses `.cache/config-snapshot.json`.
2. If there is no valid snapshot, it uses `config/system-config.ts`.

When MySQL connects, the database configuration replaces either one. The `db` block always comes from the file, even when the snapshot is used.

Check which one is active:

```powershell
(Invoke-RestMethod http://localhost:3000/api/health).config
```

| `source` | Meaning |
|---|---|
| `DATABASE` | Normal. `version` is the Configuration Version. |
| `SNAPSHOT` | MySQL was not reached at start. The last known configuration is in use. |
| `SEED_FILE` | No database and no valid snapshot. The file is in use, which may be older than what Settings last saved. |

`db` in the same response says whether MySQL is reachable. A damaged or hand-edited snapshot is refused and the server falls back to the file. A failed snapshot write keeps the previous snapshot and is logged as `CONFIG_SNAPSHOT_FAILED`.

## 6. The audit trail

Every change is recorded in `cfg_audit`, in the same transaction as the change. If the audit entry cannot be written, the change is rolled back.

What is recorded:

- **Configuration changes** (by part): create, update, delete, retire and restore, with the old and new values, the Configuration Version, the time, the actor and the remote address.
- **Seeding:** one entry from `system`.
- **`ACCOUNT` entries:** account creation, enabling or disabling, password reset, password change and deletion. They hold only the username and flags. Never a password, Temporary Password or hash. They do not change the Configuration Version.
- **`AUTH` entries:** sign-in, sign-out, failed sign-in and lockout start. A failed sign-in for a username that does not exist is recorded under the name `unknown`, not the text that was typed.

To read it, open Settings, Audit. Newest first, 100 per page. Times are 24-hour, America/Port_of_Spain. Filters, which can be combined:

- **Part:** one configuration part, `ACCOUNT` or `AUTH`.
- **Entity key:** the exact key, for example a call sign, a username or a site code.
- **Actor:** the exact account name, for example `alice`, `system` or `host-cli:User`. Case does not matter.
- **From date** and **To date:** `YYYY-MM-DD`, for example `2025-03-12`. A From date later than the To date is refused.

The application has no function to edit or delete audit entries.

## 7. Backups

The configuration, the accounts, the sessions and the audit trail are all in the `ghostlink` database, so the usual database backup covers them. Back up two things:

1. A `mysqldump` of the `ghostlink` database.
2. The file `.cache/config-snapshot.json` (optional but useful: it is what the server falls back to if MySQL is lost).

The root password is already inside the container as `MYSQL_ROOT_PASSWORD`, so you do not type it on the command line. The dump goes to a file inside the container and is copied out, because PowerShell's `>` can re-encode the SQL.

```powershell
New-Item -ItemType Directory -Force -Path C:\backups\ghostlink | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
docker exec ghostlink-db sh -c 'mysqldump -u root -p"$MYSQL_ROOT_PASSWORD" --single-transaction ghostlink --result-file=/tmp/ghostlink.sql'
docker cp ghostlink-db:/tmp/ghostlink.sql "C:\backups\ghostlink\ghostlink-$stamp.sql"
docker exec ghostlink-db rm /tmp/ghostlink.sql
Copy-Item .cache\config-snapshot.json "C:\backups\ghostlink\config-snapshot-$stamp.json"
```

To restore into an empty `ghostlink` database (stop the GhostLink server first):

```powershell
docker cp "C:\backups\ghostlink\ghostlink-<stamp>.sql" ghostlink-db:/tmp/restore.sql
docker exec ghostlink-db sh -c 'mysql -u root -p"$MYSQL_ROOT_PASSWORD" ghostlink < /tmp/restore.sql'
docker exec ghostlink-db rm /tmp/restore.sql
```

The dump contains the password hashes of the administrators (scrypt, not the passwords) and the full audit trail. Keep it as private as the database itself. Do not put it in git. Keep the root and app passwords in your own password manager, not in these notes.

## 8. Known limitations

- **Two `admin:create` runs at the same time on MySQL could both create a first administrator.** The race is very unlikely. Run the command once and wait for it to finish.
- **A wrong current password on a self password change does not count toward the lockout.** The change is refused with an error, but only sign-in failures are counted.
- **Radio-only Driver phones pick up configuration changes only at their next internet contact.** A phone that is only on the VHF radio keeps its last configuration until it reaches the server over HTTP.
- **A lockout can be triggered by anyone on the LAN** (section 4).
