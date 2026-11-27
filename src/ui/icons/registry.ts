/**
 * Icon registry: the only place icons are imported (Req 42.4, 42.9, 44.3, 48.1, 48.2, 49.4).
 * Lucide icons are an explicit allowlist. Custom icons are drawn on the same 24-unit grid with
 * stroke weight 1.75, square caps and mitred joins. Feature code uses `Icon` with an id from here.
 */
import {
  ArrowRight, ArrowUp, Check, X, ChevronUp, ChevronDown, ChevronRight, Menu, Sun, Moon, Navigation,
  MapPin, RadioTower, Wifi, Satellite, Pause, Play, Clock, Search, RefreshCw, Plus, Pencil,
  Send, Ticket, Keyboard, Crosshair, Minus, Settings, Users, LogOut, KeyRound, Trash2, Copy,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export const ICON_GRID = 24;
export const ICON_STROKE_WIDTH = 1.75;
export const ICON_LINECAP = "square" as const;
export const ICON_LINEJOIN = "miter" as const;

export const LUCIDE_ICONS = {
  "arrow-right": ArrowRight,
  "arrow-up": ArrowUp,
  check: Check,
  x: X,
  "chevron-up": ChevronUp,
  "chevron-down": ChevronDown,
  "chevron-right": ChevronRight,
  menu: Menu,
  sun: Sun,
  moon: Moon,
  navigation: Navigation,
  "map-pin": MapPin,
  "radio-tower": RadioTower,
  wifi: Wifi,
  satellite: Satellite,
  pause: Pause,
  play: Play,
  clock: Clock,
  search: Search,
  "refresh-cw": RefreshCw,
  plus: Plus,
  pencil: Pencil,
  send: Send,
  ticket: Ticket,
  keyboard: Keyboard,
  crosshair: Crosshair,
  minus: Minus,
  settings: Settings,
  // Accounts section of Settings: the list, sign out, password reset, delete and copy of a Temporary Password.
  users: Users,
  "log-out": LogOut,
  "key-round": KeyRound,
  "trash-2": Trash2,
  copy: Copy,
} as const satisfies Record<string, LucideIcon>;

export type LucideIconId = keyof typeof LUCIDE_ICONS;

/** Circle helper on the 24-unit grid, written as path data so every custom icon is paths only. */
const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
/** A zero-length segment, drawn as a square dot by the square line cap. */
const dot = (x: number, y: number) => `M${x} ${y}v.01`;

/** Each custom icon is a list of SVG path `d` strings inside a 24x24 viewBox. */
export const CUSTOM_ICONS = {
  "dump-truck": [
    "M2 5h11v10H2z", "M13 9h4l4 4v2h-8", circle(6, 18, 2), circle(17, 18, 2), "M2 15h2 M8 15h7",
  ],
  "mixer-truck": [
    "M3 8l8-3 3 8H3z", "M14 9h4l4 4v2H3", circle(7, 18, 2), circle(17, 18, 2),
  ],
  quarry: ["M2 20h20", "M4 20l6-12 3 5 2-3 5 10"],
  hopper: ["M3 4h18l-6 9v7H9v-7z"],
  silo: ["M6 8V4h12v4", "M6 8h12", "M6 8v12", "M18 8v12", "M4 20h16", "M10 13h4"],
  "site-flag": ["M5 21V3", "M5 4h13l-3 4 3 4H5"],
  // Pin Picker Site Pin: a map pin with a crosshair inside, unlike the truck shapes and the site markers.
  "pin-crosshair": ["M12 22s-7-6-7-12a7 7 0 0 1 14 0c0 6-7 12-7 12z", "M12 6v8", "M8 10h8"],
  "signal-off": [
    "M3 3l18 18", "M8 16a6 6 0 0 1 0-8", "M5 19a10 10 0 0 1 0-14", "M16 8a6 6 0 0 1 1.5 4", "M19 5a10 10 0 0 1 2 7", dot(12, 12),
  ],
  "severity-info": [circle(12, 12, 9), "M12 11v5", dot(12, 8)],
  "severity-warning": ["M12 3l10 18H2z", "M12 10v5", dot(12, 18)],
  "severity-critical": ["M8 2h8l6 6v8l-6 6H8l-6-6V8z", "M12 7v6", dot(12, 16.5)],

  "status-loaded": ["M3 20h18", "M6 20V10h12v10", "M9 10V5h6v5"],
  "status-en-route": ["M3 12h15", "M12 6l6 6-6 6"],
  "status-dumped": ["M12 3v10", "M7 9l5 5 5-5", "M4 20h16"],
  "status-returning": ["M20 4v8H6", "M10 8l-4 4 4 4"],
  "status-arrived": ["M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z", "M9 10l2 2 4-4"],
  "status-pour-started": ["M4 4h10l2 6H6z", "M16 10v4", dot(16, 17), dot(16, 20)],
  "status-pour-complete": ["M4 20h16", "M7 20v-6h10v6", "M9 9l2 2 4-4"],
  "status-returned": ["M3 11l9-8 9 8", "M5 10v10h14V10", "M10 20v-6h4v6"],

  "delivery-pending": [circle(12, 12, 9), "M12 7v5l3 3"],
  "delivery-delivered": [circle(12, 12, 9), "M8 12l3 3 5-6"],
  "delivery-undelivered": [circle(12, 12, 9), "M9 9l6 6", "M15 9l-6 6"],
} as const satisfies Record<string, readonly string[]>;

export type CustomIconId = keyof typeof CUSTOM_ICONS;
export type IconId = LucideIconId | CustomIconId;

export const LUCIDE_ICON_IDS = Object.keys(LUCIDE_ICONS) as LucideIconId[];
export const CUSTOM_ICON_IDS = Object.keys(CUSTOM_ICONS) as CustomIconId[];
export const ICON_IDS: readonly IconId[] = [...LUCIDE_ICON_IDS, ...CUSTOM_ICON_IDS];

export function isIconId(id: string): id is IconId {
  return Object.prototype.hasOwnProperty.call(LUCIDE_ICONS, id) || Object.prototype.hasOwnProperty.call(CUSTOM_ICONS, id);
}
