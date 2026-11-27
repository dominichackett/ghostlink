import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  attempt,
  isLocked,
  retryAfterSeconds,
  INITIAL_LOCKOUT_STATE,
  LOCKOUT_DURATION_MS,
  type LockoutState,
} from "./lockout";

const T0 = new Date("2025-01-01T12:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

function failTimes(n: number, now = T0): LockoutState {
  let s = INITIAL_LOCKOUT_STATE;
  for (let i = 0; i < n; i++) s = attempt(s, false, now).state;
  return s;
}

describe("lockout state machine", () => {
  it("counts failures and locks on the fifth for 15 minutes", () => {
    const s4 = failTimes(4);
    expect(s4).toEqual({ failedCount: 4, lockedUntil: null });
    const r = attempt(s4, false, T0);
    expect(r.outcome).toBe("locked-now");
    expect(r.state.lockedUntil).toEqual(at(15 * 60 * 1000));
    expect(r.retryAfterSeconds).toBe(900);
  });

  it("rejects a correct password while locked and leaves the state unchanged", () => {
    const locked = failTimes(5);
    const r = attempt(locked, true, at(60_000));
    expect(r.outcome).toBe("locked");
    expect(r.state).toBe(locked);
    expect(r.retryAfterSeconds).toBe(840);
  });

  it("resets the counter after a successful sign-in", () => {
    const r = attempt(failTimes(4), true, T0);
    expect(r.outcome).toBe("success");
    expect(r.state).toEqual(INITIAL_LOCKOUT_STATE);
    expect(attempt(r.state, false, T0).state.failedCount).toBe(1);
  });

  it("unlocks at the end instant and starts counting again", () => {
    const locked = failTimes(5);
    expect(isLocked(locked, at(LOCKOUT_DURATION_MS - 1))).toBe(true);
    expect(isLocked(locked, at(LOCKOUT_DURATION_MS))).toBe(false);
    expect(retryAfterSeconds(locked, at(LOCKOUT_DURATION_MS))).toBe(0);

    const afterFail = attempt(locked, false, at(LOCKOUT_DURATION_MS));
    expect(afterFail.outcome).toBe("failure");
    expect(afterFail.state).toEqual({ failedCount: 1, lockedUntil: null });

    const afterOk = attempt(locked, true, at(LOCKOUT_DURATION_MS));
    expect(afterOk.outcome).toBe("success");
    expect(afterOk.state).toEqual(INITIAL_LOCKOUT_STATE);
  });
});

describe("lockout properties", () => {
  // Feature: ghostlink-admin-maps, Property 11: Lockout is per account, starts on the fifth consecutive failure and clears on success
  // **Validates: Requirements 9.16, 9.17, 9.19, 9.20**
  it("Feature: ghostlink-admin-maps, Property 11: Lockout is per account, starts on the fifth consecutive failure and clears on success", () => {
    const step = fc.record({
      account: fc.constantFrom("A", "B"),
      ok: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 60 }), (steps) => {
        // All attempts happen at one instant, so no Lockout expires mid-sequence.
        const states: Record<"A" | "B", LockoutState> = {
          A: INITIAL_LOCKOUT_STATE,
          B: INITIAL_LOCKOUT_STATE,
        };
        const streak = { A: 0, B: 0 };
        for (const { account, ok } of steps) {
          const other = account === "A" ? "B" : "A";
          const otherBefore = states[other];
          const before = states[account];
          const wasLocked = isLocked(before, T0);
          const r = attempt(before, ok, T0);
          states[account] = r.state;

          // Other account is untouched.
          expect(states[other]).toBe(otherBefore);

          if (wasLocked) {
            // Locked accounts reject everything and keep their state.
            expect(r.outcome).toBe("locked");
            expect(r.state).toBe(before);
            continue;
          }
          if (ok) {
            streak[account] = 0;
            expect(r.state.failedCount).toBe(0);
            expect(r.state.lockedUntil).toBeNull();
          } else {
            streak[account] += 1;
            // Lock begins exactly on the fifth consecutive failure.
            expect(isLocked(r.state, T0)).toBe(streak[account] === 5);
            if (streak[account] === 5) {
              expect(r.state.lockedUntil).toEqual(at(LOCKOUT_DURATION_MS));
            }
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});
