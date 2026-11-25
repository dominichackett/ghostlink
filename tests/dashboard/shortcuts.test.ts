import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  acknowledgeSelectedAlert, createShortcutListener, resolveShortcut, runShortcut, PANEL_FOCUS_SELECTORS,
  type ShortcutActions, type ShortcutKeyEvent,
} from "../../src/dashboard/console/shortcuts";
import { ShortcutTable } from "../../src/ui/alerts/ShortcutHelp";
import { SHORTCUTS, shortcutForKey, type ShortcutId } from "../../src/ui/alerts/shortcuts";
import { gridKey } from "../../src/ui/grid-keys";

// Keyboard shortcuts of the console (task 20.13; Req 46.8, 49.2, 49.3).

const key = (k: string, over: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({ key: k, target: { tagName: "BODY" }, ...over });

function recorder() {
  const calls: string[] = [];
  const actions: ShortcutActions = {
    focusPanel: (p) => { calls.push(`focus:${p}`); },
    newTicket: () => { calls.push("new-ticket"); },
    acknowledgeSelectedAlert: () => { calls.push("acknowledge"); },
    toggleTheme: () => { calls.push("toggle-theme"); },
    focusFleetFilter: () => { calls.push("focus-filter"); },
    openHelp: () => { calls.push("help"); },
  };
  return { calls, actions };
}

describe("key mapping", () => {
  const expected: Record<string, ShortcutId> = {
    "1": "focus-alerts", "2": "focus-fleet", "3": "focus-tickets", "4": "focus-map",
    n: "new-ticket", N: "new-ticket", a: "acknowledge", A: "acknowledge", d: "toggle-theme", D: "toggle-theme",
    "/": "focus-filter", "?": "help",
  };

  it("maps each key of the task to its shortcut", () => {
    for (const [k, id] of Object.entries(expected)) expect(resolveShortcut(key(k)), k).toBe(id);
  });

  it("leaves other keys alone, and Escape to the dialog", () => {
    for (const k of ["5", "x", "Tab", "ArrowDown", "Enter", "Home", "End", "+", "-", " "]) expect(resolveShortcut(key(k)), k).toBeNull();
    expect(shortcutForKey("Escape")).toMatchObject({ id: "close", owner: "dialog" });
    expect(resolveShortcut(key("Escape"))).toBeNull();
  });

  it("ignores a key with Ctrl, Meta or Alt held, and a key that repeats", () => {
    for (const mod of ["ctrlKey", "metaKey", "altKey"] as const) expect(resolveShortcut(key("n", { [mod]: true })), mod).toBeNull();
    expect(resolveShortcut(key("n", { repeat: true }))).toBeNull();
  });

  it("runs exactly one action for every shortcut that the console owns", () => {
    const owned = SHORTCUTS.filter((s) => s.owner === "console");
    expect(owned.map((s) => s.id)).toHaveLength(9);
    for (const s of owned) {
      const { calls, actions } = recorder();
      runShortcut(s.id, actions);
      expect(calls, s.id).toHaveLength(1);
    }
    for (const id of ["close", "grid"] as const) {
      const { calls, actions } = recorder();
      runShortcut(id, actions);
      expect(calls, id).toEqual([]);
    }
  });

  it("binds each key to one shortcut", () => {
    const keys = SHORTCUTS.flatMap((s) => s.match.map((m) => m.toLowerCase()));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("single keys are ignored where the user types", () => {
  it("ignores input, select, textarea and editable targets", () => {
    for (const tagName of ["INPUT", "SELECT", "TEXTAREA"]) expect(resolveShortcut(key("n", { target: { tagName } })), tagName).toBeNull();
    expect(resolveShortcut(key("n", { target: { tagName: "DIV", isContentEditable: true } }))).toBeNull();
  });

  it("ignores a target inside a dialog or a menu, and every key while a dialog is open", () => {
    const inside = (match: string) => ({ tagName: "DIV", closest: (sel: string) => (sel.includes(match) ? {} : null) });
    expect(resolveShortcut(key("n", { target: inside('role="dialog"') }))).toBeNull();
    expect(resolveShortcut(key("n", { target: inside('role="menu"') }))).toBeNull();
    expect(resolveShortcut(key("n", { target: inside('role="listbox"') }))).toBeNull();
    expect(resolveShortcut(key("n"), true)).toBeNull();
    expect(resolveShortcut(key("n"), false)).toBe("new-ticket");
  });

  it("the listener does nothing for an ignored key and prevents the default of a handled one", () => {
    const { calls, actions } = recorder();
    const open = { querySelector: () => ({}) };
    const closed = { querySelector: () => null };
    const press = (listener: (e: KeyboardEvent) => void, k: string, target: object) => {
      let prevented = false;
      listener({ key: k, target, defaultPrevented: false, preventDefault: () => { prevented = true; } } as unknown as KeyboardEvent);
      return prevented;
    };
    const listener = createShortcutListener(() => actions, closed);
    expect(press(listener, "d", { tagName: "BODY" })).toBe(true);
    expect(press(listener, "d", { tagName: "INPUT" })).toBe(false);
    expect(press(createShortcutListener(() => actions, open), "d", { tagName: "BODY" })).toBe(false);
    expect(calls).toEqual(["toggle-theme"]);
  });
});

describe("one list for the handler and the help table", () => {
  it("renders one table row for each entry of the list, in order", () => {
    const html = renderToStaticMarkup(createElement(ShortcutTable));
    const ids = [...html.matchAll(/data-shortcut="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(SHORTCUTS.map((s) => s.id));
    for (const s of SHORTCUTS) expect(html).toContain(`>${s.keys}</kbd>`);
  });

  it("has an entry for every key of the task", () => {
    expect(SHORTCUTS.map((s) => s.keys)).toEqual(["1", "2", "3", "4", "N", "A", "D", "/", "?", "Esc", "Arrows, Enter, Home, End"]);
  });

  it("names a focus target for each focus shortcut", () => {
    expect(Object.keys(PANEL_FOCUS_SELECTORS).sort()).toEqual(["alerts", "fleet", "map", "tickets"]);
  });
});

describe("grid keys", () => {
  it("moves with the arrows and stops at the ends", () => {
    expect(gridKey("ArrowDown", 2, 5)).toEqual({ kind: "move", index: 3 });
    expect(gridKey("ArrowDown", 4, 5)).toEqual({ kind: "move", index: 4 });
    expect(gridKey("ArrowUp", 2, 5)).toEqual({ kind: "move", index: 1 });
    expect(gridKey("ArrowUp", 0, 5)).toEqual({ kind: "move", index: 0 });
  });

  it("jumps with Home and End, opens with Enter and ignores other keys and empty grids", () => {
    expect(gridKey("Home", 3, 5)).toEqual({ kind: "move", index: 0 });
    expect(gridKey("End", 1, 5)).toEqual({ kind: "move", index: 4 });
    expect(gridKey("Enter", 1, 5)).toEqual({ kind: "activate" });
    expect(gridKey("a", 1, 5)).toBeNull();
    for (const k of ["ArrowDown", "ArrowUp", "Home", "End", "Enter"]) expect(gridKey(k, 0, 0), k).toBeNull();
  });

  it("always lands on a row of the grid", () => {
    for (let count = 1; count <= 6; count += 1) {
      for (let index = 0; index < count; index += 1) {
        for (const k of ["ArrowDown", "ArrowUp", "Home", "End"]) {
          const r = gridKey(k, index, count);
          expect(r?.kind).toBe("move");
          if (r?.kind === "move") {
            expect(r.index).toBeGreaterThanOrEqual(0);
            expect(r.index).toBeLessThan(count);
          }
        }
      }
    }
  });
});

describe("acknowledge the selected alert", () => {
  interface FakeRow { dataset: Record<string, string>; querySelector: (sel: string) => { click: () => void } | null }
  const rowOf = (id: string, selected: boolean, clicked: string[]): FakeRow => ({
    dataset: { alertId: id, ...(selected ? { selected: "true" } : {}) },
    querySelector: (sel) => (sel.includes("acknowledge") ? { click: () => { clicked.push(id); } } : null),
  });
  const rootOf = (rows: FakeRow[]) => ({ querySelectorAll: () => rows as unknown as NodeListOf<HTMLElement> });

  it("presses ACK of the selected row, else of the top row", () => {
    const clicked: string[] = [];
    expect(acknowledgeSelectedAlert(rootOf([rowOf("a1", false, clicked), rowOf("a2", true, clicked)]))).toBe("a2");
    expect(acknowledgeSelectedAlert(rootOf([rowOf("a1", false, clicked), rowOf("a2", false, clicked)]))).toBe("a1");
    expect(clicked).toEqual(["a2", "a1"]);
  });

  it("does nothing when there is no active alert", () => {
    expect(acknowledgeSelectedAlert(rootOf([]))).toBeNull();
  });
});
