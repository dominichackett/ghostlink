import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  acknowledgeSelectedAlert, createShortcutListener, resolveShortcut, runShortcut, PANEL_FOCUS_SELECTORS,
  type ShortcutActions, type ShortcutKeyEvent,
} from "../../src/dashboard/console/shortcuts";
import { shortcutHelpLabels } from "../../src/copy/terms";
import { ShortcutTable } from "../../src/ui/alerts/ShortcutHelp";
import {
  DEFAULT_SHORTCUTS_ENABLED, readShortcutsEnabled, SHORTCUTS_STORAGE_KEY, writeShortcutsEnabled,
} from "../../src/ui/alerts/shortcut-setting";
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
    openSettings: () => { calls.push("open-settings"); },
  };
  return { calls, actions };
}

describe("key mapping", () => {
  const expected: Record<string, ShortcutId> = {
    "1": "focus-alerts", "2": "focus-fleet", "3": "focus-tickets", "4": "focus-map",
    n: "new-ticket", N: "new-ticket", a: "acknowledge", A: "acknowledge", d: "toggle-theme", D: "toggle-theme",
    "/": "focus-filter", "?": "help", ",": "open-settings",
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
    expect(owned.map((s) => s.id)).toHaveLength(10);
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
    expect(SHORTCUTS.map((s) => s.keys)).toEqual(["1", "2", "3", "4", "N", "A", "D", "/", "?", ",", "Esc", "Arrows, Enter, Home, End"]);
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

// WCAG 2.1.4 Character Key Shortcuts (Req 49): the "Single-key shortcuts" switch.
describe("single-key shortcuts switch", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, data };
  };
  const CHARACTER_KEYS = ["1", "2", "3", "4", "n", "N", "a", "A", "d", "D", "/", "?", ","];

  it("is on by default", () => {
    expect(DEFAULT_SHORTCUTS_ENABLED).toBe(true);
    expect(readShortcutsEnabled(memory())).toBe(true);
    expect(readShortcutsEnabled(null)).toBe(true);
    expect(readShortcutsEnabled({ getItem: () => "junk", setItem: () => {} })).toBe(true);
    expect(readShortcutsEnabled({ getItem: () => { throw new Error("blocked"); }, setItem: () => {} })).toBe(true);
    expect(resolveShortcut(key("n"))).toBe("new-ticket");
  });

  it("saves the setting and reads it back", () => {
    const storage = memory();
    writeShortcutsEnabled(false, storage);
    expect(storage.data.get(SHORTCUTS_STORAGE_KEY)).toBe("off");
    expect(readShortcutsEnabled(storage)).toBe(false);
    writeShortcutsEnabled(true, storage);
    expect(readShortcutsEnabled(storage)).toBe(true);
  });

  it("ignores every character key shortcut when off", () => {
    for (const k of CHARACTER_KEYS) {
      expect(resolveShortcut(key(k), false, true), k).not.toBeNull();
      expect(resolveShortcut(key(k), false, false), k).toBeNull();
    }
  });

  it("the listener does not act on or prevent a character key when off, and acts again when on", () => {
    const { calls, actions } = recorder();
    const closed = { querySelector: () => null };
    let on = false;
    const listener = createShortcutListener(() => actions, closed, () => on);
    const press = (k: string) => {
      let prevented = false;
      listener({ key: k, target: { tagName: "BODY" }, defaultPrevented: false, preventDefault: () => { prevented = true; } } as unknown as KeyboardEvent);
      return prevented;
    };
    for (const k of CHARACTER_KEYS) expect(press(k), k).toBe(false);
    expect(calls).toEqual([]);
    on = true;
    expect(press("n")).toBe(true);
    expect(calls).toEqual(["new-ticket"]);
  });

  it("leaves Esc and the grid keys alone, because they are not character key shortcuts", () => {
    const { calls, actions } = recorder();
    const closed = { querySelector: () => null };
    const listener = createShortcutListener(() => actions, closed, () => false);
    for (const k of ["Escape", "ArrowDown", "ArrowUp", "Enter", "Home", "End"]) {
      let prevented = false;
      listener({ key: k, target: { tagName: "BODY" }, defaultPrevented: false, preventDefault: () => { prevented = true; } } as unknown as KeyboardEvent);
      expect(prevented, k).toBe(false); // the key reaches the dialog or the grid untouched
    }
    expect(calls).toEqual([]);
    expect(shortcutForKey("Escape")).toMatchObject({ id: "close", owner: "dialog" });
    // The grid reads its keys itself, without the setting.
    expect(gridKey("ArrowDown", 0, 3)).toEqual({ kind: "move", index: 1 });
    expect(gridKey("End", 0, 3)).toEqual({ kind: "move", index: 2 });
    expect(gridKey("Home", 2, 3)).toEqual({ kind: "move", index: 0 });
    expect(gridKey("Enter", 1, 3)).toEqual({ kind: "activate" });
  });

  it("the help table says the shortcuts are off, and keeps the one shared list", () => {
    const off = renderToStaticMarkup(createElement(ShortcutTable, { enabled: false }));
    expect(off).toContain(shortcutHelpLabels.offNotice);
    expect([...off.matchAll(/data-shortcut="([^"]+)"/g)].map((m) => m[1])).toEqual(SHORTCUTS.map((s) => s.id));
    expect(renderToStaticMarkup(createElement(ShortcutTable))).not.toContain(shortcutHelpLabels.offNotice);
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

// `,` opens the Settings Area and follows the single-key switch like the other character keys (ghostlink-admin-maps Req 10.1; WCAG 2.1.4).
describe("comma opens Settings", () => {
  const listenerFor = (on: boolean) => {
    const { calls, actions } = recorder();
    const listener = createShortcutListener(() => actions, { querySelector: () => null }, () => on);
    const press = (target: object) => {
      let prevented = false;
      listener({ key: ",", target, defaultPrevented: false, preventDefault: () => { prevented = true; } } as unknown as KeyboardEvent);
      return prevented;
    };
    return { calls, press };
  };

  it("runs the open-settings action and prevents the default when the switch is on", () => {
    const { calls, press } = listenerFor(true);
    expect(press({ tagName: "BODY" })).toBe(true);
    expect(calls).toEqual(["open-settings"]);
  });

  it("does nothing when the switch is off, or while a field has focus", () => {
    const off = listenerFor(false);
    expect(off.press({ tagName: "BODY" })).toBe(false);
    expect(off.calls).toEqual([]);
    const typing = listenerFor(true);
    expect(typing.press({ tagName: "INPUT" })).toBe(false);
    expect(typing.calls).toEqual([]);
  });
});
