// Keys of every grid of the console: arrows, Home and End move the active row, Enter opens it (Req 46.8, 49.2).
// `DataTable` and the Alert Area rows use this one function, so the grids behave alike.

export type GridKeyResult = { kind: "move"; index: number } | { kind: "activate" } | null;

/** What a key does in a grid of `count` rows whose active row is `index`. Returns null for a key the grid ignores. */
export function gridKey(key: string, index: number, count: number): GridKeyResult {
  if (count <= 0) return null;
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
  switch (key) {
    case "ArrowDown": return { kind: "move", index: clamp(index + 1) };
    case "ArrowUp": return { kind: "move", index: clamp(index - 1) };
    case "Home": return { kind: "move", index: 0 };
    case "End": return { kind: "move", index: count - 1 };
    case "Enter": return { kind: "activate" };
    default: return null;
  }
}
