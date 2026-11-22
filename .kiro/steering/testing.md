# Testing

- **Runner:** Vitest, node environment. Run with `npm test` (`vitest --run`). Do not use watch mode in automated runs.
- **Locations:** `tests/<area>/*.test.ts`, named after the module under test. `tests/e2e/` holds Playwright specs and is excluded from Vitest.
- **Imports:** use `describe`, `it` and `expect` from `vitest`, and relative paths into `src/`.
- **Property-based tests:** fast-check. Use at least 100 runs, and 500 for the CRC and modem round trips. Tag each property test `Feature: radio-kiro, Property N: <title>`. The 64 properties are listed in `design.md`, and `tasks.md` has a sub-task for each.
- **Known vectors:** CRC-16/CCITT-FALSE of `"123456789"` is `0x29B1`. Reuse the constants in `src/protocol/constants.ts` instead of repeating literals.
- **MySQL integration tests:** run only when `MYSQL_TEST_URL` is set, and skip otherwise. Never point them at a real database.
- **DSP:** test `AfskModulator` and `AfskDemodulator` directly in Node. Do not test through AudioWorklets.
- **Design tests:** `tests/design/` covers token contrast, the banned UI dependency list and the UI checklist.
- **Done means:** the relevant tests pass. When a protocol, agent or config rule changes, add or update the test for it in the same change.
- **Task status:** `tasks.md` marks tasks `[x]` done, `[-]` in progress and `[~]` queued. Update the checkbox when you finish a task.
