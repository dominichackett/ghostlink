# Deploying the haul cubic yards change

This change moves dump truck hauls and aggregate stockpiles from tonnes to cubic yards (`yd³`). The numbers in the database are not converted. They keep their value and are shown with the unit `yd³`. Follow the steps in order. Ready-mix volumes stay in `m³`.

## Steps

1. **Drain the Outbox of every phone.** Ask each driver to open the Driver App with a working connection and wait until the Outbox is empty. This keeps `LOADED` frames created before the change from arriving after it. Frames that cannot be drained are still handled, see "Frames still in an Outbox" below.

2. **Deploy and migrate.** Deploy the new code and apply migrations `0004` and `0005`. Both run when the server connects to MySQL for the first time after it starts (`src/server/db/migrate.ts`), so restarting the server is enough. `npm run db:migrate` does the same by hand. It needs `DATABASE_URL` and does not read `.env.local` (see [local-mysql.md](local-mysql.md)). Do not run it on a database that the server already migrated.
   - `0004_haul_dump_unrouted.sql` adds `DUMP_UNROUTED` to the `alerts.type` enum.
   - `0005_haul_unit_cutover.sql` runs two statements. The first is `INSERT IGNORE` of the `cfg_meta` key `haul_unit_cutover_at` with the current Unix time in `int_value`. The second inserts one `event_log` row of kind `HAUL_UNIT_CUTOVER`, only when no such row exists. Its `detail` holds `cutoverAt`, `inventoryNonZeroRows` (rows of `inventory` with a non-zero level) and `tonnageLogRows` (rows of `tonnage_log`).
   - No existing value is rewritten. Migrations `0000` to `0003` are not changed.

3. **Reload every Driver App.** Reload each phone so it loads the new bundle. The app now stores the last entered haul volume under `ghostlink_last_haul_volume`. At startup it removes the old `ghostlink_last_tonnage` entry without reading it, so a tonne value never fills a cubic yard field. Call sign, route and Outbox are not touched.

4. **Check the cutover.** Run these queries in MySQL.

   ```sql
   SELECT `key`, `int_value`, FROM_UNIXTIME(`int_value`) AS cutover_at, `updated_at`
   FROM cfg_meta WHERE `key` = 'haul_unit_cutover_at';

   SELECT `id`, `kind`, `detail`, `at`
   FROM event_log WHERE `kind` = 'HAUL_UNIT_CUTOVER';
   ```

   Each query must return exactly one row. In `detail`, `inventoryNonZeroRows` and `tonnageLogRows` are the numbers of rows that are now labelled `yd³`. To compare with the tables, count them yourself:

   ```sql
   SELECT COUNT(*) FROM inventory WHERE level_tenths <> 0;
   SELECT COUNT(*) FROM tonnage_log;
   ```

   `FROM_UNIXTIME` uses the MySQL session time zone. The Dashboard shows times in `America/Port_of_Spain`.

5. **Set the real values in Settings.** Open `/dashboard/settings` and enter the dump class bounds, the Nominal Loads and the low-stock thresholds. The placeholders are a minimum of 8.0 `yd³`, a nominal load of 16.0 `yd³`, a maximum of 24.0 `yd³` and a low-stock threshold of 100.0 `yd³`. Values already in the database were entered as tonnes. They are kept as numbers and now read as `yd³`, so check each one.

## Frames still in an Outbox

A `LOADED` frame that was created before the cutover time and is still in an Outbox is delivered unchanged. The frame bytes are the same on HTTP and VHF, and deduplication by Frame ID depends on them. The server accepts the frame and flags it as sent before the cutover. Its volume is not added to any stockpile and no Haul Log entry is written. The server raises a Haul Review alert for it. A dispatcher reads the load from the driver or the load ticket and books it by hand with Correct haul volume.

## Things to know

- If `0005` fails or is run again, the original cutover time stays. `INSERT IGNORE` skips the existing `cfg_meta` row, and the `event_log` row is not written twice. Until `0005` succeeds, no frame counts as sent before the cutover.
- If `0004` is applied and `0005` fails, the next migration run applies only `0005`.
- If the cutover time is wrong, correct it with a manual `UPDATE` of `cfg_meta`. Do not re-run the migration.
- The Dashboard shows every Haul Log entry and every stockpile level in `yd³`, including rows created before the cutover. These numbers are shown without conversion.
