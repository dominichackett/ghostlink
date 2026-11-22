/**
 * `npm run check:ui-review` (Req 50.1, 50.2).
 *
 * For every screen in `src/design/screens.ts` whose module file exists, requires a record
 * `docs/ui-review/<screen-id>.md` in which every checklist item is present and ticked.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { SCREENS } from "../src/design/screens";

const ROW = /^\|\s*(UI-\d+\.\d+)\s*\|.*\|\s*\[( |x|X)\]/;

export function parseItems(markdown: string): { id: string; ticked: boolean }[] {
  const items: { id: string; ticked: boolean }[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = ROW.exec(line);
    if (m) items.push({ id: m[1], ticked: m[2].toLowerCase() === "x" });
  }
  return items;
}

export function checkUiReview(root: string): string[] {
  const errors: string[] = [];
  const checklistPath = resolve(root, "docs/ui-review-checklist.md");
  if (!existsSync(checklistPath)) {
    return ["docs/ui-review-checklist.md is missing. Restore the UI Review Checklist."];
  }
  const checklistIds = parseItems(readFileSync(checklistPath, "utf8")).map((i) => i.id);

  for (const screen of SCREENS) {
    if (!existsSync(resolve(root, screen.module))) continue;
    const rel = `docs/ui-review/${screen.id}.md`;
    const recordPath = resolve(root, rel);
    if (!existsSync(recordPath)) {
      errors.push(`Screen ${screen.id} has no review record. Copy docs/ui-review-checklist.md to ${rel} and tick every item.`);
      continue;
    }
    const items = parseItems(readFileSync(recordPath, "utf8"));
    const byId = new Map(items.map((i) => [i.id, i.ticked]));
    const missing = checklistIds.filter((id) => !byId.has(id));
    const unticked = items.filter((i) => !i.ticked).map((i) => i.id);
    if (missing.length > 0) {
      errors.push(`${rel} lacks items ${missing.join(", ")}. Copy them from docs/ui-review-checklist.md.`);
    }
    if (unticked.length > 0) {
      errors.push(`${rel} has unticked items ${unticked.join(", ")}. Fix the screen and tick each item.`);
    }
  }
  return errors;
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const errors = checkUiReview(process.cwd());
  if (errors.length > 0) {
    for (const e of errors) console.error(e);
    process.exit(1);
  }
  const checked = SCREENS.filter((s) => existsSync(resolve(process.cwd(), s.module))).map((s) => s.id);
  console.log(`UI review records OK for ${checked.length} screen(s)${checked.length ? `: ${checked.join(", ")}` : ""}.`);
}
