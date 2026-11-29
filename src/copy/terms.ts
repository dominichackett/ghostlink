// One term per Glossary concept (Req 48.3, 48.6). Messages follow object, condition, action.
import type { TicketStatusLabelKey, UiConfig } from "../../config/config-schema";
import { formatCode } from "./format";

export const terms = {
  ticket: "ticket",
  callSign: "call sign",
  pour: "pour",
  hopper: "hopper",
  silo: "silo",
  quarry: "quarry",
  plant: "plant",
  aggregate: "aggregate",
  dumpTruck: "dump truck",
  readyMixTruck: "ready-mix truck",
  loadStatus: "load status",
  demurrage: "demurrage",
  hydrationCountdown: "hydration countdown",
  positionBeacon: "position beacon",
  outbox: "outbox",
  transport: "transport",
  channel: "channel",
  // Haul volume naming (haul-cubic-yards Req 10.1). Internal names such as `tonnage_log` keep their names (Req 10.5).
  haulVolume: "haul volume",
  haulVolumePlural: "haul volumes",
  haulReview: "haul review",
  loadTicketNumber: "load ticket number",
  stockpile: "stockpile",
  dispatcher: "dispatcher",
  driver: "driver",
} as const;

export type TermKey = keyof typeof terms;

/**
 * Imagery Attribution: one sensing year, or the first and last year joined by a hyphen (Req 16.1).
 * `years` must not be empty.
 */
export function imageryAttribution(years: readonly number[]): string {
  const lo = Math.min(...years);
  const hi = Math.max(...years);
  return `${imageryNotice} ${lo === hi ? lo : `${lo}-${hi}`}`;
}

/** Notice the Copernicus Sentinel terms require, without the year. Shown alone when the tileset metadata names no year. */
export const imageryNotice = "Contains modified Copernicus Sentinel data";

/** Status labels come from `ui.statusLabels` of the System Configuration (Req 48.3). */
export function statusLabels(
  ui: Pick<UiConfig, "statusLabels">,
): Record<TicketStatusLabelKey, string> {
  return ui.statusLabels;
}

export function statusLabel(
  key: TicketStatusLabelKey,
  ui: Pick<UiConfig, "statusLabels">,
): string {
  return ui.statusLabels[key];
}

/** Upper-case form for badges and buttons. */
export function statusLabelDisplay(
  key: TicketStatusLabelKey,
  ui: Pick<UiConfig, "statusLabels">,
): string {
  return formatCode(statusLabel(key, ui));
}

// Message helpers: object, condition, action.

export function ticketUndelivered(ticketId: number, attempts: number): string {
  return `Ticket ${ticketId} is undelivered after ${attempts} attempts. Resend the ticket or call the driver.`;
}

export function gpsNoFix(): string {
  return "GPS has no fix. Move to open sky. Frames send with position 0.0, 0.0.";
}

export function backendUnreachable(): string {
  return "The server is unreachable. Frames send over VHF. Check the network when convenient.";
}

export function callSignRequired(): string {
  return "Call sign is empty. Enter your call sign to continue.";
}

export function haulVolumeOutOfRange(callSign: string, minText: string, maxText: string): string {
  return `Haul volume for ${formatCode(callSign)} is outside ${minText} to ${maxText}. Check the load and enter the haul volume again.`;
}

// Driver App messages (Req 5.4, 24.6, 24.7, 33.3, 1.6).
export function audioFaultMessage(): string {
  return "Audio subsystem failed to start. Transmission is disabled. Reload the app and allow audio.";
}

export function audioUnavailableMessage(): string {
  // Req 1.6: not a fault. Radio audio needs HTTPS or localhost; the internet path works on any origin.
  return "Radio audio is off because this page is not secure (HTTP). Statuses and tickets use the internet only. Open the app over HTTPS to use the radio.";
}

export function vhfReceiptOffMessage(): string {
  return "VHF ticket receipt is off because the microphone is blocked. Tap Enable to receive tickets by radio.";
}

/** Short form for the one-row notice on the Main screen. The full text is in `vhfReceiptOffMessage` (menu sheet). */
export function vhfReceiptOffShortMessage(): string {
  return "VHF ticket receipt is off. Tap Enable to allow the microphone.";
}

export function wakeLockWarningMessage(): string {
  return "Screen lock cannot be held. The screen may lock and stop beaconing. Keep the screen on while driving.";
}

export function backgroundNoticeMessage(): string {
  return "Beaconing pauses while the app is in the background or the screen is locked. Keep the app open.";
}

/** Retry action of a Dashboard panel whose configuration could not be loaded (ghostlink-admin-maps Req 13.14). */
export const configStateLabels = { retry: "RETRY" } as const;

export function configUnavailableMessage(): string {
  return "Configuration is unavailable. The server was not reached and nothing is cached. Connect to the GhostLink network and retry.";
}

export function statusNotSentMessage(statusLabel: string): string {
  return `Status ${formatCode(statusLabel)} was not sent. The frame could not be prepared. Tap the status again.`;
}

// Driver App screens (task 18.1). Button labels are upper case; messages follow object, condition, action.
export const driverLabels = {
  /** Compact strip cell labels (Req 5.4, 24.6). Must fit a 336 px strip without wrapping. */
  stripNoFix: "NO FIX",
  stripMayLock: "MAY LOCK",
  callSignSelectTitle: "SELECT CALL SIGN",
  menu: "Menu",
  menuTitle: "Menu",
  menuClose: "Close menu",
  /** ALL STATUSES button of the status dock and its sheet (Req 15.3, 15.12, 33.21). */
  allStatuses: "ALL STATUSES",
  allStatusesTitle: "ALL STATUSES",
  allStatusesClose: "Close all statuses",
  noticesTitle: "Notices",
  directions: "DIRECTIONS",
  theme: "Theme",
  themeAuto: "AUTO",
  themeDay: "DAY",
  themeNight: "NIGHT",
  vibration: "Vibration",
  changeDriver: "CHANGE DRIVER",
  pause: "PAUSE",
  resume: "RESUME",
  enable: "ENABLE",
  retry: "RETRY",
  reload: "RELOAD",
  routeTitle: "Route",
  routeFrom: "From",
  routeTo: "To",
  routeClose: "Close route",
  routeDone: "DONE",
  routeUnset: "ROUTE NOT SET",
  routeChange: "Change route",
  statusNone: "NO STATUS SENT",
  lastSent: "LAST SENT",
  audioFaultTitle: "AUDIO FAULT",
  configErrorTitle: "CONFIGURATION UNAVAILABLE",
  loadingTitle: "STARTING",
  dismiss: "DISMISS",
} as const;
export function driverLoadingMessage(): string {
  return "Driver App is loading the configuration. Wait a moment.";
}
export function callSignSelectHint(): string {
  return "Tap your vehicle call sign. The app keeps it until you tap Change Driver.";
}
export function noCallSignsMessage(): string {
  return "No call signs are configured. Ask the dispatcher to add your vehicle, then retry.";
}
export function callSignNotProvisionedMessage(callSign: string): string {
  return `Call sign ${formatCode(callSign)} has no vehicle class in the configuration. Tap Change Driver and select another call sign.`;
}
export function sendingMessage(transport: "INTERNET" | "VHF"): string {
  return `SENDING OVER ${transport}`;
}
export function entryUnavailableMessage(statusLabel: string): string {
  return `Status ${formatCode(statusLabel)} needs an entry screen that this app version does not include. Update the app, then tap the status again.`;
}
export function directionsUnavailableMessage(): string {
  return "Directions is not available in this app version. Use the route shown on the main screen.";
}
export function routeSummary(sourceName: string, destinationName: string): string {
  return `${formatCode(sourceName)} > ${formatCode(destinationName)}`;
}
export function vibrationOnOffText(): { on: string; off: string } {
  return { on: "ON", off: "OFF" };
}

// Haul Entry Screen (task 18.2; Req 29.2, 29.4, 29.10, 29.11) and the HAULS tab of the Logs panel (task 20.3; Req 10.3,
// 10.5, 10.6, 30.4, 30.12). One object serves both so that one concept has one term (haul-cubic-yards Req 10.1).
export const haulLabels = {
  // Driver App, Haul Entry Screen.
  title: "HAUL ENTRY",
  haulVolume: "HAUL VOLUME",
  source: "Source",
  loadTicket: "Load ticket number",
  loadTicketHint: "Optional",
  confirm: "CONFIRM",
  confirming: "SENDING",
  cancel: "CANCEL",
  keypad: "Haul volume keypad",
  // Dispatch Dashboard, HAULS tab.
  table: "Haul log",
  routes: "Cumulative haul volume",
  route: "ROUTE",
  total: "TOTAL",
  estimated: "ESTIMATED",
  entries: "ENTRIES",
  time: "TIME",
  callSign: "CALL SIGN",
  sourceColumn: "SOURCE",
  loadTicketColumn: "LOAD TICKET",
  corrected: "CORRECTED",
  correct: "CORRECT",
  action: "ACTION",
  noSource: "NO SOURCE",
  audit: "Haul volume audit",
  auditTime: "TIME",
  dispatcher: "DISPATCHER",
  oldVolume: "OLD",
  newVolume: "NEW",
} as const;

/**
 * Tab labels of the Logs panel by internal tab id. The id `TONNAGE` stays because the slot key `logs:TONNAGE`, the
 * routes and the event type use it (Req 10.2, 10.5); the label shown is `HAULS`.
 */
export const logTabLabels = {
  FRAMES: "FRAMES",
  BILLING: "BILLING",
  TONNAGE: "HAULS",
  RETURNED: "RETURNED",
  HYDRATION: "HYDRATION",
} as const;

/** Material name of a source code shown beside the code (Req 29.2). */
export const materialNames = { TAPANA_QTZ: "Quartzite", MARACAS_LMS: "Blue limestone" } as const;

/** Haul volume validation messages, one per failed rule: object, condition, action (Req 29.10; haul-cubic-yards Req 10.6). */
export const haulVolumeMessages = {
  aboveMax: (entered: string, max: string) =>
    `Haul volume ${entered} is above the ${max} maximum. Enter ${max} or less.`,
  belowMin: (entered: string, min: string) =>
    `Haul volume ${entered} is below the ${min} minimum. Enter ${min} or more.`,
  notTenths: (entered: string) =>
    `Haul volume ${entered} has more than one decimal place. Enter it to 0.1\u00A0yd³.`,
  notPositive: (entered: string) =>
    `Haul volume ${entered} must be more than 0\u00A0yd³. Enter a haul volume above 0\u00A0yd³.`,
  notANumber: () => "Haul volume is not a number. Enter the haul volume in yd³.",
} as const;

/**
 * Server messages of the Haul Volume Correction and its routes (haul-cubic-yards Req 7.5, 10.6): object, condition,
 * action, with `yd³` on every quantity. The wire names (`newTonnage`, `newTenths`) stay (Req 10.5).
 */
export const haulCorrectionMessages = {
  notTenths: () => "New haul volume is not a multiple of 0.1\u00A0yd³. Enter a haul volume such as 18.5\u00A0yd³.",
  outOfRange: (entered: string, min: string, max: string, callSign: string) =>
    `New haul volume ${entered} is outside ${min} to ${max} for ${callSign}. Enter a haul volume within that range.`,
  notFound: (id: number) => `Haul entry ${id} was not found. Check the entry ID.`,
  idUsedForEntry: (correctionId: string, otherId: number) =>
    `Correction ID ${correctionId} was already used for haul entry ${otherId}. Send the correction with a new Correction ID.`,
  fieldNotNumber: () =>
    "Field newTonnage is not a haul volume in multiples of 0.1\u00A0yd³. Send a number such as 18.5.",
  fieldNotTenths: () =>
    "Field newTenths is not a whole number of tenths of a cubic yard. Send an integer such as 185.",
  fieldMissing: () => "Field newTonnage is missing. Send the corrected haul volume in yd³.",
} as const;

export function haulSourceMissingMessage(): string {
  return "Source is not selected. Select the source quarry, then tap Confirm.";
}

/** Plant picker confirmed without a Destination Plant (haul-cubic-yards Req 11.1, 11.2). Nothing is sent. */
export function plantMissingMessage(): string {
  return "Plant is not selected. Select the destination plant, then tap Confirm.";
}

// Plant Picker (haul-cubic-yards Req 11.1, 11.2, 11.5). Plant and quarry names come from the runtime config `sites`.
export const plantPickerLabels = {
  title: "SELECT PLANT",
  plants: "Destination plant",
  quarries: "Source quarry",
  confirm: "CONFIRM",
  confirming: "SENDING",
  cancel: "CANCEL",
} as const;

// Pour Complete Entry Screen (task 18.5; Req 35.2, 35.10, 35.15).
export const pourLabels = {
  title: "POUR COMPLETE",
  ticketVolume: "TICKET VOLUME",
  volumePoured: "VOLUME POURED",
  volumeReturned: "VOLUME RETURNED",
  override: "OVERRIDE",
  edit: "EDIT",
  editing: "EDITING",
  returnReason: "Return reason",
  signee: "Signee name",
  signeeHint: "Optional",
  confirm: "CONFIRM",
  confirming: "SENDING",
  cancel: "CANCEL",
  keypadPoured: "Volume poured keypad",
  keypadReturned: "Volume returned keypad",
  noTicketTitle: "NO TICKET",
  /** Accessible names of the two volume toggles, followed by the quantity (Req 49.1). */
  volumePouredName: "Volume poured",
  volumeReturnedName: "Volume returned",
} as const;

/**
 * Driver screen names for the page title and the screen heading, keyed by the `data-screen` of each screen's `<main>`
 * (Req 49.1). The page title reads `Haul entry, GhostLink`.
 */
export const driverScreenNames = {
  Startup: "Starting",
  CallSignSelect: "Select call sign",
  Main: "Status",
  AudioFault: "Audio fault",
  HaulEntry: "Haul entry",
  PlantPicker: "Select plant",
  PourEntry: "Pour complete",
  NoTicketNotice: "No ticket",
  Directions: "Directions",
  TicketView: "Ticket",
  CancelNotice: "Ticket cancelled",
} as const;

export const appName = "GhostLink";

/** Page title of a Driver screen: `Haul entry, GhostLink`. */
export function driverDocumentTitle(screenName: string): string {
  return `${screenName}, ${appName}`;
}

/** Accessible name of a volume toggle on the Pour Complete Screen: `Volume poured, 6.0 m³` (Req 48.4, 49.1). */
export function pourVolumeName(name: string, quantity: string): string {
  return `${name}, ${quantity}`;
}

/** Notice of the Pour Complete Screen when no ticket is active and no entry is stored (Req 35.15). */
export function noTicketMessage(): string {
  return "No ticket is active, so dispatch will enter the volumes. Tap Confirm to report the pour complete, or Cancel.";
}

/**
 * Pour entry validation messages, one per failed rule: object, condition, action (Req 35.10). Each message names only
 * the rule that failed. The entered values, ticket volume and maximum total are in `pourValuesLine`, so `TOTAL` repeats
 * none of them. The keys are the error codes of `validatePourEntry`. Arguments are formatted quantities such as `6.0 m³`.
 */
export const pourMessages = {
  VOLUME: (poured: string, returned: string) =>
    `Volume Poured ${poured} and Volume Returned ${returned} must each be 0.0\u00A0m³ or more in steps of 0.1\u00A0m³. Enter both volumes again.`,
  TOTAL: () =>
    `Volume Poured plus Volume Returned is above the permitted maximum total. Lower a volume.`,
  REASON: (returned: string) =>
    `Volume Returned ${returned} needs a return reason. Select a reason.`,
  SIGNEE: (bytes: number, max: number) =>
    `Signee Name is ${bytes} bytes long. Shorten it to ${max} bytes or less.`,
} as const;

/**
 * Fixed values line shown under every invalid pour entry message (Req 35.10): the entered volumes, the ticket volume and
 * the permitted maximum total. Arguments are formatted quantities such as `6.0 m³`.
 */
export function pourValuesLine(poured: string, returned: string, ticketVolume: string, maxTotal: string): string {
  return `Poured ${poured} \u00B7 Returned ${returned} \u00B7 Ticket ${ticketVolume} \u00B7 Max total ${maxTotal}`;
}

// Ticket View, Cancel Notice and Directions Screen (task 18.3; Req 15.1-15.13, 33.15-33.18).
export const ticketViewLabels = {
  title: "TICKET",
  close: "CLOSE",
  customer: "Customer",
  jobSite: "Job site",
  mixDesign: "Mix design",
  volume: "Volume",
  batchTime: "Batch time",
  notes: "Notes",
  notesNone: "NO NOTES",
  notesRegion: "Ticket notes",
} as const;

export function ticketViewEmptyMessage(): string {
  return "There is no active ticket. Tap Close to return to the main screen.";
}

export const cancelNoticeLabels = {
  title: "TICKET CANCELLED",
  dismiss: "DISMISS",
} as const;

/** Names the customer and the job site (Req 33.17). Directions go back to the route destination (Req 15.15). */
export function cancelNoticeMessage(ticketId: number, customer: string, jobSite: string): string {
  return `Ticket ${ticketId} for ${formatCode(customer)} at ${formatCode(jobSite)} is cancelled. Directions now use the route destination. Tap Dismiss.`;
}

export const directionsLabels = {
  title: "DIRECTIONS",
  dismiss: "DISMISS",
  destination: "Destination",
  distance: "DISTANCE",
  bearing: "BEARING",
  eta: "ETA",
  openIn: "Open in",
  google: "GOOGLE",
  apple: "APPLE",
  waze: "WAZE",
  googleName: "Google Maps",
  appleName: "Apple Maps",
  wazeName: "Waze",
  arrow: "Direction to destination",
  noCoordinates: "NO COORDINATES",
} as const;

export function directionsNoPositionMessage(): string {
  return "GPS has no fix, so directions cannot start. Wait for a GPS fix. Status buttons still work.";
}

export function directionsArrowLabel(distance: string, bearing: string): string {
  return `Destination is ${distance} away. Turn to bearing ${bearing} relative to your heading.`;
}

// Dispatch Dashboard fleet, frame list, counters and channel display (task 20.2; Req 6.1, 6.3, 6.6, 6.7, 27.4, 28.8, 32.21).
export const fleetLabels = {
  table: "Fleet",
  callSign: "CALL SIGN",
  status: "STATUS",
  lastSeen: "LAST SEEN",
  age: "AGE",
  load: "LOAD",
  noStatus: "NO STATUS",
  filterLabel: "FILTER /",
} as const;

export function fleetNoMatchMessage(query: string): string {
  return `No call sign or status matches "${query}". Clear the filter to see the whole fleet.`;
}

export const frameLabels = {
  table: "Frames",
  time: "TIME",
  callSign: "CALL SIGN",
  source: "SOURCE",
  destination: "DEST",
  status: "STATUS",
  coordinates: "POSITION",
  received: "RECEIVED",
  channel: "CHANNEL",
  ack: "ACK",
  beacon: "BEACON",
} as const;

export const counterLabels = {
  group: "Session counters",
  framesOk: "FRAMES OK",
  discarded: "DISCARDED",
  status: "STATUS",
  beacons: "BEACONS",
  acks: "ACKS",
  radio: "RADIO",
  internet: "INTERNET",
} as const;

export const channelLabels = {
  table: "Channels",
  channel: "CHANNEL",
  frames: "FRAMES",
  lastCallSign: "CALL SIGN",
  lastAt: "LAST AT",
  txStation: "TX STATION",
  radio: "DISPATCH RADIO",
  radioBusy: "BUSY",
  radioClear: "CLEAR",
  radioOff: "NOT LISTENING",
  txNone: "NONE",
  txThisBrowser: "THIS BROWSER",
  txOtherBrowser: "OTHER BROWSER",
} as const;

// Units as a screen reader should say them, keyed by the visible suffix (`yd³`, `m³`, `deg`). `NumberInput` passes the
// symbol, never the Settings unit key, so the internal key `t` has no entry (haul-cubic-yards Req 1.4, 13.8).
const SPOKEN_UNITS: Readonly<Record<string, string>> = { "yd³": "cubic yards", "m³": "cubic metres", deg: "degrees" };

/** Description of an input whose unit is drawn as a suffix, for example `Unit: cubic yards`. Read after the field name. */
export function unitDescription(unit: string): string {
  return `Unit: ${SPOKEN_UNITS[unit] ?? unit}`;
}

// Alert Area row names for screen readers (Req 46.6, 49.1). The visible buttons stay `ACK` and `OPEN`. Each accessible name
// starts with the visible word (WCAG 2.5.3) and names the alert, so rows with the same buttons can be told apart.
const sentenceCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
export const alertRowLabels = {
  /** Name of a focusable row, for example `Critical alert, 4 min. UNDELIVERED 10471 MIX-02. Ticket 10471 is ...`. */
  row: (severity: string, age: string, typeLabel: string, subject: string, detail: string) =>
    `${severity} alert, ${age}. ${typeLabel} ${subject}. ${detail}`,
  ageAcknowledged: (time: string) => `acknowledged ${time}`,
  /** `Acknowledge: Undelivered 10471 MIX-02` */
  acknowledge: (typeLabel: string, subject: string) => `Acknowledge: ${sentenceCase(typeLabel)} ${subject}`,
  /** `Open: Volume review MIX-01` */
  open: (typeLabel: string, subject: string) => `Open: ${sentenceCase(typeLabel)} ${subject}`,
} as const;

// Note under the shortcut table (Req 49.1, 49.2; WCAG 2.1.4). NVDA keeps single letters, digits and `/` for browse-mode
// navigation, so the console shortcuts reach the page only in focus mode.
// The switch below turns the single-character shortcuts off (WCAG 2.1.4, Req 49). Esc and the grid keys stay on.
export const shortcutHelpLabels = {
  switchLabel: "Single-key shortcuts",
  stateOn: "ON",
  stateOff: "OFF",
  offNotice:
    "Single-key shortcuts are off. The keys 1, 2, 3, 4, N, A, D, comma, / and ? do nothing. Turn the switch on to use them. " +
    "Esc and the grid keys still work.",
  screenReaderNote:
    "Screen reader users: NVDA keeps these keys for its own navigation in browse mode. Press NVDA+Space to switch to focus mode, " +
    "or move with Tab and the arrow keys inside the alert, fleet and ticket grids. Every shortcut also has a button or field on the page.",
} as const;

// Dispatch Dashboard console shell (task 20.12; Req 46.1, 46.3, 46.5, 46.8, 49.2, 49.3).
export const dashboardLabels = {
  title: "GHOSTLINK DISPATCH",
  skipToAlerts: "Skip to Alert Area",
  skipToFleet: "Skip to fleet table",
  consoleMain: "Dispatch console",
  logsTabs: "Logs",
  inventoryVolumesTabs: "Inventory and volumes",
  shortcutHelp: "Keyboard shortcuts",
  lastSync: "LAST SYNC",
  radio: {
    off: "RADIO OFF", starting: "RADIO STARTING", listening: "RADIO LISTENING", busy: "RADIO BUSY",
    denied: "RADIO BLOCKED", fault: "RADIO FAULT",
  },
  txStation: { none: "TX STATION: NONE", thisBrowser: "TX STATION: THIS BROWSER", otherBrowser: "TX STATION: OTHER BROWSER" },
  /** Dispatch radio LISTEN control (task 20.4; Req 2.6, 6.2, 6.9). RETRY comes from `MIC_RETRY_LABEL`. */
  listen: { listen: "LISTEN", resume: "RESUME LISTENING", starting: "STARTING", stop: "STOP LISTENING" },
  /** Transmit Station toggle (Req 32.8). The state itself is the `txStation` lamp text. */
  /** Announced once by the console when the Sync Server connection changes (Req 46.11, 49.1). */
  connectionLost: "Connection to the server lost. Panels keep their last data and show the time of their last update.",
  connectionRestored: "Connection to the server restored. Panels are updating again.",
  transmitToggle: "TRANSMIT",
  transmitRequestFailed: "Transmit Station request failed. Check the connection, then select TRANSMIT again.",
} as const;

// Dashboard map (task 20.2; Req 44.4, 47.1, 47.2). The attribution is a licence requirement of the basemap data and
// of the Protomaps basemap schema, so it is shown on the map in both themes.
export const mapAttribution = "\u00A9 OpenStreetMap contributors \u00B7 Protomaps";
export const mapLabels = {
  region: "Fleet map. The fleet table lists the same positions.",
} as const;

// Map Type Control (ghostlink-admin-maps Req 18.1, 18.4, 18.8-18.10).
export const mapTypeLabels = {
  group: "Map type",
  street: "Street",
  satellite: "Satellite",
  hybrid: "Hybrid",
  /** Visible text on a Map Type whose tileset is missing (Req 18.8). */
  notInstalled: "not installed",
} as const;
export const mapTypeAnnouncement = (name: string): string => `Map type: ${name}`;
/** Description of an unavailable Map Type. `reason` is the server's reason, for example `tileset file is missing`. */
export function mapTypeUnavailableDescription(reason?: string): string {
  const why = reason ? ` (${reason})` : "";
  return `The satellite tileset is missing on the server${why}. Build it with npm run map:imagery and copy the file to the server.`;
}
/** Shown in the map panel when a Map Type could not be loaded and the map went back to the previous one (Req 18.9, 18.10). */
export const mapTypeFailure = (name: string, previous: string): string =>
  `The ${name} map could not be loaded. The satellite tileset trinidad-imagery.pmtiles or the style file is missing or unreadable on the server. The map returned to ${previous}. Check the files on the server.`;

// Pin Picker Site Pin (ghostlink-admin-maps Req 21.7, 21.8, 21.9).
export const sitePinLabels = {
  /** Visible text of the Site Pin, which tells it from truck and site markers (Req 21.7). */
  text: "Site",
  /** Accessible name. It contains the visible text `Site` (WCAG 2.5.3). */
  name: (coords: string): string => `Site pin at ${coords}`,
  /** Live region text after a placement or move (Req 21.8). */
  announce: (coords: string): string => `Pin at ${coords}`,
  /** Live region text for a point outside the Map Bounds (Req 21.9). */
  outsideBounds: "The selected point is outside the map bounds. The pin did not move. Select a point inside the map bounds.",
} as const;

// Pin Picker in the ticket form (ghostlink-admin-maps Req 21.1, 21.4, 21.12, 21.16, 22.5).
export const pinPickerLabels = {
  /** Accessible name of the map, the focus stop of the Pin Picker (Req 21.4). */
  map: "Map. Press Enter to place the pin.",
  siteSelect: "Site",
  customLocation: "Custom location",
  groupQuarries: "Quarries",
  groupPlants: "Plants",
  groupSaved: "Saved pour sites",
  clear: "Clear pin",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  noPin: "No pin placed. Select a point on the map or enter the latitude and longitude.",
  /** Live region text after `Clear pin` (Req 21.16). */
  cleared: "Pin removed. The latitude and longitude fields are empty.",
  /** Error strip when the basemap cannot be read (Req 22.5). Names the missing tileset. */
  basemapError:
    "The map cannot be shown. The tileset trinidad.pmtiles is missing or unreadable on the server. " +
    "The latitude and longitude fields still work. Check the file on the server.",
} as const;

// Dispatch Dashboard inventory, billing, hydration and haul volume panels (task 20.3; Req 8.4, 9.5, 9.8, 10.3, 10.5, 10.6,
// 11.2, 30.4, 30.12, 39.6, 46.4).
export const inventoryLabels = {
  table: "Inventory",
  plant: "PLANT",
  quartzite: "QUARTZITE",
  limestone: "LIMESTONE",
  low: "LOW",
  noLevel: "NO LEVEL",
} as const;

// Dispatch Dashboard daily volume summaries (task 20.10; Req 39.2, 39.3, 39.4, 39.5).
export const volumeLabels = {
  /** Accessible names of the two tables. */
  tablePlant: "Volumes by plant",
  tableCustomer: "Volumes by customer",
  groupTabs: "Volume grouping",
  plantTab: "PLANT",
  customerTab: "CUSTOMER",
  plant: "PLANT",
  customer: "CUSTOMER",
  ordered: "ORDERED",
  poured: "POURED",
  returned: "RETURNED",
  /** Group of tickets with no Batching Plant (Req 39.2). */
  unassigned: "UNASSIGNED",
} as const;

export const billingLabels = {
  table: "Billing",
  time: "TIME",
  type: "TYPE",
  callSign: "CALL SIGN",
  site: "SITE",
  ticket: "TICKET",
  free: "FREE TIME",
  wait: "WAIT",
  excess: "EXCESS",
  charge: "CHARGE",
  loading: "LOADING",
  siteKind: "SITE",
} as const;

export const hydrationLabels = {
  table: "Hydration",
  callSign: "CALL SIGN",
  remaining: "REMAINING",
  expires: "EXPIRES",
  ticket: "TICKET",
  state: "STATE",
  ok: "OK",
} as const;

// The HAULS tab labels are in `haulLabels` above (haul-cubic-yards Req 10.1, 10.2).

export function haulAuditHint(): string {
  return "Select a haul entry to list its corrections.";
}

export function haulAuditEmpty(entryId: number): string {
  return `Haul entry ${entryId} has no corrections. Use CORRECT to change its haul volume.`;
}

export function haulAuditLoading(entryId: number): string {
  return `Loading the corrections of haul entry ${entryId}.`;
}

export function haulAuditError(entryId: number, reason: string): string {
  return `The corrections of haul entry ${entryId} could not be read. ${reason}`;
}

export const haulVolumeDialogLabels = {
  title: "CORRECT HAUL VOLUME",
  newVolume: "NEW HAUL VOLUME",
  dispatcher: "DISPATCHER NAME",
  apply: "APPLY",
  applying: "APPLYING",
  cancel: "CANCEL",
} as const;

export function haulVolumeDialogDescription(entryId: number, callSign: string, current: string | null): string {
  const now = current === null ? "" : ` It is now ${current}.`;
  return `Entry ${entryId} of ${callSign}.${now} The ${terms.stockpile} of the plant changes by the difference.`;
}

export function haulVolumeDialogHint(min: string | null, max: string | null): string {
  return min !== null && max !== null ? `${min} to ${max} in steps of 0.1\u00A0yd³.` : "In steps of 0.1\u00A0yd³.";
}

// Ticket form and ticket list (task 20.4; Req 31.1, 31.2, 31.7-31.14, 36.15, 39.4, 39.6, 46.4, 46.8).
export const ticketFormLabels = {
  titleNew: "NEW TICKET",
  titleEdit: (ticketId: number) => `EDIT TICKET ${ticketId}`,
  descriptionNew: "Create a delivery ticket. It is sent to the driver when saved.",
  descriptionEdit: (ticketId: number, revision: number) =>
    `Ticket ${ticketId} is at revision ${revision}. Saving stores revision ${revision + 1} and sends it again.`,
  ticketId: "Ticket ID",
  ticketIdHint: "Leave blank to assign the next ID.",
  callSign: "Call sign",
  customer: "Customer",
  jobSite: "Job site",
  siteLat: "Site latitude",
  siteLon: "Site longitude",
  mixDesign: "Mix design",
  volume: "Volume",
  batchTime: "Batch time",
  batchTimeHint: "YYYY-MM-DD HH:mm, 24-hour, Port of Spain time.",
  notes: "Notes (optional)",
 batchingPlant: "Batching plant",
 batchingPlantNone: "None",
  create: "CREATE TICKET",
  save: "SAVE CHANGES",
  saving: "SAVING",
  close: "CLOSE",
  retryConfig: "RETRY",
 configLoading: "Loading the call signs and ticket limits.",
  configError: "The call signs and ticket limits could not be read. Check the connection, then retry.",
  noReadyMix: "No ready-mix call sign is provisioned. Add a ready-mix call sign to the System Configuration.",
  openTicketForm: "NEW TICKET",
} as const;

export const ticketListLabels = {
  table: "Tickets",
  ticket: "TICKET",
  callSign: "CALL SIGN",
  customer: "CUSTOMER",
  jobSite: "JOB SITE",
  mix: "MIX",
  volume: "VOLUME",
  batchTime: "BATCH TIME",
  revision: "REV",
  status: "STATUS",
  delivery: "DELIVERY",
  attempts: "ATTEMPTS",
  lastAttempt: "LAST ATTEMPT",
  ordered: "ORDERED",
  poured: "POURED",
  returned: "RETURNED",
  returnReason: "RETURN REASON",
  onSiteWait: "ON-SITE WAIT",
  pourDuration: "POUR TIME",
  siteDemurrage: "SITE DEMURRAGE",
  corrected: "CORRECTED",
  actions: "ACTIONS",
  none: "NONE",
  actionsFor: (ticketId: number) => `Actions for ticket ${ticketId}`,
  edit: "Edit ticket",
  resend: "RESEND",
  resendFor: (ticketId: number) => `Resend ticket ${ticketId}`,
  arrived: "Mark ARRIVED/POURING",
  complete: "Mark COMPLETED",
  cancel: "Cancel ticket",
  cancelTitle: "CANCEL TICKET",
  cancelConfirm: "CANCEL TICKET",
  cancelKeep: "KEEP TICKET",
  cancelDescription: (ticketId: number, customer: string, callSign: string) =>
    `Ticket ${ticketId} for ${customer} is sent to ${callSign}. Cancelling stores a cancellation that is sent to the driver. Select CANCEL TICKET to confirm.`,
  working: "WORKING",
  alertGroup: "Undelivered tickets",
  newTicket: "NEW TICKET",
} as const;

/** Prominent line of an `UNDELIVERED` ticket, identified by Ticket ID and target call sign (Req 31.13). */
export function ticketUndeliveredLine(ticketId: number, callSign: string, attempts: number): string {
  return `UNDELIVERED ${ticketId} ${formatCode(callSign)}. ${ticketUndelivered(ticketId, attempts)}`;
}

/** Message of a failed row action, which names the ticket (Req 31.11, 34.7, 34.8). */
export function ticketActionFailed(ticketId: number, reason: string): string {
  return `Ticket ${ticketId} was not changed. ${reason}`;
}

// Volume correction dialog (task 20.7; Req 36.7, 38.1, 38.4, 38.6, 48.4, 49.3). Messages follow object, condition,
// action, name only the failed rule and carry a unit on every volume.
export const volumeDialogLabels = {
  title: "CORRECT VOLUMES",
  newPoured: "NEW VOLUME POURED",
  newReturned: "NEW VOLUME RETURNED",
  reason: "RETURN REASON",
  reasonNone: "NONE",
  dispatcher: "DISPATCHER NAME",
  apply: "APPLY",
  applying: "APPLYING",
  cancel: "CANCEL",
  close: "CLOSE",
  retry: "RETRY",
  loadingConfig: "Loading the return reasons and the Volume Tolerance.",
  configError: "Ticket volume rules could not be read from the server. Press RETRY, then check the server log.",
} as const;

export function volumeDialogDescription(
  ticketId: number, callSign: string | null, ordered: string, tolerance: string, poured: string | null, returned: string | null,
): string {
  const who = callSign ? ` of ${callSign}` : "";
  const now = poured === null || returned === null ? " It has no pour record yet." : ` It is now poured ${poured}, returned ${returned}.`;
  return `Ticket ${ticketId}${who}. Ordered ${ordered}, tolerance ${tolerance}.${now}`;
}

export function volumeDialogHint(kind: "poured" | "returned"): string {
  return kind === "poured" ? "In steps of 0.1\u00A0m³." : "In steps of 0.1\u00A0m³. Enter 0.0\u00A0m³ when nothing came back.";
}

export const volumeMessages = {
  notANumber: (field: string) => `${field} is not a number. Enter a volume in m³ such as 5.5.`,
  negative: (field: string) => `${field} is negative. Enter 0.0\u00A0m³ or more.`,
  notTenths: (field: string, entered: string) =>
    `${field} ${entered} is not a multiple of 0.1\u00A0m³. Enter at most one decimal digit.`,
  sumAboveLimit: (poured: string, returned: string, limit: string) =>
    `Poured ${poured} plus returned ${returned} is above the ticket volume plus tolerance of ${limit}. Lower one of the volumes.`,
  reasonRequired: (returned: string) =>
    `Return reason is not set with ${returned} returned. Choose a reason from the list.`,
  reasonWithoutReturn: () => "Return reason is set with 0.0\u00A0m³ returned. Choose NONE or enter a returned volume.",
  dispatcherEmpty: () => "Dispatcher name is empty. Enter the name of the dispatcher who corrects the volumes.",
  dispatcherLong: (n: number, max: number) => `Dispatcher name has ${n} characters. Enter ${max} characters or fewer.`,
  ticketMissing: (ticketId: number) =>
    `Ticket ${ticketId} is not in the ticket list of this page. Close the dialog, wait for the list to load, then open the alert again.`,
  conflict: (ticketId: number, server: string) =>
    `Ticket ${ticketId} volumes were not corrected. ${server} Press APPLY to send the correction again with a new Correction ID.`,
  notFound: (ticketId: number, server: string) => `Ticket ${ticketId} was not found. ${server} Close the dialog and check the ticket.`,
  failed: (ticketId: number, server: string) =>
    `Ticket ${ticketId} volumes were not corrected. ${server} Press APPLY to retry. The same Correction ID is sent, so a repeat cannot apply twice.`,
} as const;

// Ticket detail (task 20.8; Req 38.8, 39.1, 39.4, 39.5, 46.9, 46.11, 48.4, 48.5, 49.3). Field names that the ticket
// list already has (ORDERED, RETURN REASON, ON-SITE WAIT, SITE DEMURRAGE, CORRECTED) come from `ticketListLabels`.
export const ticketDetailLabels = {
  open: (ticketId: number) => `Open ticket ${ticketId}`,
  title: (ticketId: number) => `TICKET ${ticketId}`,
  latest: "LATEST REVISION",
  history: "REVISION HISTORY",
  attempts: "DELIVERY ATTEMPTS",
  pour: "POUR RECORD",
  audit: "VOLUME AUDIT",
  correct: "CORRECT VOLUMES",
  retry: "RETRY",
  callSign: "CALL SIGN",
  customer: "CUSTOMER",
  jobSite: "JOB SITE",
  mix: "MIX",
  volume: "VOLUME",
  batchTime: "BATCH TIME",
  plant: "BATCHING PLANT",
  notes: "NOTES",
  status: "STATUS",
  delivery: "DELIVERY",
  revision: "REV",
  action: "ACTION",
  stored: "STORED",
  attempt: "NO",
  transport: "TRANSPORT",
  started: "STARTED",
  ended: "ENDED",
  result: "RESULT",
  acked: "ACKNOWLEDGED",
  signee: "SIGNEE NAME",
  arrived: "ARRIVED",
  pourStarted: "POUR STARTED",
  pourComplete: "POUR COMPLETE",
  returnedAt: "RETURN TIME",
  poured: "VOLUME POURED",
  returned: "VOLUME RETURNED",
  auditAt: "TIME",
  auditBy: "CHANGED BY",
  pouredBefore: "POURED BEFORE",
  pouredAfter: "POURED AFTER",
  returnedBefore: "RETURNED BEFORE",
  returnedAfter: "RETURNED AFTER",
  reasonBefore: "REASON BEFORE",
  reasonAfter: "REASON AFTER",
  /** A value the driver or dispatcher has not reported. */
  noValue: "NOT REPORTED",
  /** An old value of the first audit entry of a ticket, which had no Pour Record before (Req 38.7). */
  notSet: "NOT SET",
  noReason: "NONE",
  unassigned: "UNASSIGNED",
  historyTable: "Revisions",
  attemptsTable: "Delivery attempts",
  auditTable: "Volume audit entries",
  offlineLine: (ticketId: number, last: string | null) =>
    `TICKET ${ticketId}: no connection to the server. Showing ticket data${last ? ` from ${last}` : ""}. History, attempts and audit are not refreshed.`,
} as const;

/** One state of a ticket detail section. Each names the ticket, the condition and the action (Req 46.9, 48.6). */
export const ticketDetailStates = {
  loading: (ticketId: number, what: string) => `TICKET ${ticketId}: loading the ${what}.`,
  error: (ticketId: number, what: string, reason: string) =>
    `TICKET ${ticketId}: the ${what} could not be read. ${reason} Press RETRY.`,
  offline: (ticketId: number, what: string) =>
    `TICKET ${ticketId}: no connection to the server. The ${what} will load when the connection returns.`,
  missing: (ticketId: number) =>
    `TICKET ${ticketId}: the ticket is not in the ticket list. Close this window and check the Ticket ID.`,
  noPour: (ticketId: number) =>
    `TICKET ${ticketId}: no Pour Record. The driver has not reported a pour. The record appears when the pour is reported.`,
  noAudit: (ticketId: number) =>
    `TICKET ${ticketId}: no Volume Audit Entry. An entry appears when a dispatcher or the driver changes the volumes.`,
  noAttempts: (ticketId: number) => `TICKET ${ticketId}: no delivery attempt yet. The first attempt starts when the ticket is sent.`,
  sections: { ticket: "ticket", history: "revision history", attempts: "delivery attempts", audit: "volume audit entries" },
} as const;

// Dispatch Dashboard RETURNED tab and Disposition dialog (task 20.9; Req 37.4, 37.5, 37.6, 43.6, 46.4, 48.4, 49.3).
// Messages follow object, condition, action and name only the failed rule.
export const returnedLabels = {
  table: "Returned concrete",
  ticket: "TICKET",
  plant: "PLANT",
  volume: "VOLUME",
  reason: "REASON",
  returnedAt: "RETURNED",
  disposition: "DISPOSITION",
  pending: "PENDING",
  /** Row button that opens the dialog. */
  set: "SET",
  change: "CHANGE",
  noReason: "NONE",
  // Dialog
  dialogTitle: "SET DISPOSITION",
  chooseDisposition: "Choose a disposition",
  newDisposition: "DISPOSITION",
  dispatcher: "DISPATCHER NAME",
  apply: "APPLY",
  applying: "APPLYING",
  cancel: "CANCEL",
} as const;

export function returnedDialogDescription(
  ticketId: number, plant: string, volume: string, current: string, by: string | null, atText: string | null,
): string {
  const last = by && atText ? ` Last set by ${by} at ${atText}.` : "";
  return `Ticket ${ticketId} returned ${volume} to ${plant}. Disposition is ${current}.${last}`;
}

export const returnedMessages = {
  dispositionMissing: (ticketId: number) =>
    `Disposition of ticket ${ticketId} is not chosen. Choose REUSED, WASTED or CREDITED.`,
  dispositionInvalid: (ticketId: number, shown: string) =>
    `Disposition ${shown} of ticket ${ticketId} is not allowed. Choose REUSED, WASTED or CREDITED.`,
  dispatcherEmpty: () => "Dispatcher name is empty. Enter the name of the dispatcher who sets the disposition.",
  dispatcherLong: (n: number, max: number) => `Dispatcher name has ${n} characters. Enter ${max} characters or fewer.`,
  notFound: (ticketId: number, server: string) =>
    `Returned concrete of ticket ${ticketId} was not found. ${server} Close the dialog and check the ticket.`,
  failed: (ticketId: number, server: string) =>
    `Disposition of ticket ${ticketId} was not set. ${server} Press APPLY to retry.`,
} as const;

// Admin API reference rules (ghostlink-admin-maps, Req 5.10 to 5.13, 6.2 to 6.5, 7.2, 7.5). Used by `reference-rules.ts`.
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const perTable = (used: readonly [string, number][]): string => used.map(([t, c]) => `${t} (${c})`).join(", ");
const named = (names: readonly string[]): string => (names.length > 0 ? ` (${names.join(", ")})` : "");
export const referenceMessages = {
  callSignReferenced: (callSign: string, used: readonly [string, number][]) =>
    `Call sign ${callSign} is referenced by ${perTable(used)}. Retire the call sign instead of deleting it.`,
  callSignClassLocked: (callSign: string, tickets: number, loads: number) =>
    `Call sign ${callSign} has ${plural(tickets, "open ticket", "open tickets")} and ${plural(loads, "open load", "open loads")}. Change the vehicle class after they are completed or cancelled.`,
  callSignRetireConfirm: (callSign: string, tickets: number, timers: number) =>
    `Call sign ${callSign} has ${plural(tickets, "open ticket", "open tickets")} and ${plural(timers, "active hydration timer", "active hydration timers")}. Confirm to retire the call sign anyway.`,
  vehicleClassRemove: (name: string, signs: number, names: readonly string[]) =>
    `Vehicle class ${name} is used by ${plural(signs, "call sign", "call signs")}${named(names)}. Move those call signs to another class, then remove the class.`,
  vehicleClassKind: (name: string, signs: number, names: readonly string[]) =>
    `Kind of vehicle class ${name} is fixed while ${plural(signs, "call sign uses", "call signs use")} it${named(names)}. Move those call signs to another class, then change the kind.`,
  protocolSiteRemove: (code: string) =>
    `Protocol site ${code} is fixed by Frame Protocol v0x02. Edit its name or coordinates instead of removing it.`,
  protocolSiteAdd: (code: string) =>
    `Site ${code} is not a Protocol Site. Frame Protocol v0x02 fixes the eight Protocol Sites, so add a Saved Pour Site instead.`,
  protocolSiteIdentity: (code: string) =>
    `Code and type of protocol site ${code} are fixed by Frame Protocol v0x02. Edit its name, latitude or longitude instead.`,
  siteCodeTaken: (code: string) => `Site code ${code} already exists. Enter a different code.`,
  siteNameTaken: (name: string, otherCode: string) =>
    `Site name ${name} matches the name of site ${otherCode} when case is ignored. Enter a different name.`,
  returnReasonReferenced: (code: string, used: readonly [string, number][]) =>
    `Return reason ${code} is referenced by ${perTable(used)}. Retire the reason instead of deleting it.`,
  returnReasonCodeFixed: (code: string) =>
    `Code of return reason ${code} is its permanent key. Add a new reason with the new code and retire this one.`,
} as const;

// Settings Area (ghostlink-admin-maps Req 8.17, 9.2, 9.22, 10.1, 10.9-10.13, 10.17, 25.11, 25.12). Button labels are upper
// case. Messages follow object, condition, action. `Admin username` is the term for the sign-in name, `administrator` the person.
export const settingsLabels = {
  title: "GHOSTLINK SETTINGS",
  pageTitle: "Settings",
  /** Name of the console header link and the `,` shortcut action. */
  openSettings: "Settings",
  backToConsole: "Console",
  mainLabel: "Settings",
  navLabel: "Configuration parts",
  accountsEntry: "Accounts",
  auditEntry: "Audit",
  version: "VERSION",
  source: "SOURCE",
  lastChange: "LAST CHANGE",
  lastChangeNone: "none yet",
  signedInAs: "SIGNED IN AS",
  changePassword: "CHANGE PASSWORD",
  signOut: "SIGN OUT",
  retry: "RETRY",
  cancel: "CANCEL",
  checking: "Settings is checking the administrator session. Wait a moment.",
  unavailable:
    "Settings needs the database. MySQL is unavailable, so Settings cannot sign in or save. " +
    "The Dispatch Dashboard continues with the Config Source in use. Retry when the server has reconnected.",
  offline: "Settings is offline. The GhostLink server was not reached. Check the network connection, then retry.",
  /** Header values while the configuration is loading or could not be read. */
  metaLoading: "loading",
  metaError: "not loaded",
  metaErrorMessage: (message: string) => `Configuration version and source could not be read. ${message}`,
  lastChangeOlder: "none in the last 1,000 audit entries",
  accountsSummary: "Administrator accounts. Every enabled administrator can change every part and manage every account.",
  auditSummary: "Who changed which setting, when, and from which value to which value.",
  signOutFailed: (message: string) => `Sign-out failed. ${message}`,
  /** Footer note: every time in Settings is 24-hour in this zone (Req 48.5). */
  zoneNote: "Times are 24-hour, America/Port_of_Spain.",
} as const;

export const signInLabels = {
  title: "ADMINISTRATOR SIGN-IN",
  intro: "Sign in with your administrator account to change the configuration.",
  username: "Admin username",
  password: "Password",
  submit: "SIGN IN",
  submitting: "SIGNING IN",
  usernameEmpty: "Admin username is empty. Enter your admin username.",
  passwordEmpty: "Password is empty. Enter your password.",
  noAccountTitle: "NO ADMINISTRATOR EXISTS",
  noAccount: {
    before: "No administrator account exists, so nobody can sign in. Run ",
    command: "npm run admin:create",
    after: " on the server PC to create the first administrator, then reload this page.",
  },
  /** Lockout, with the time at which signing in is possible again (Req 9.22). */
  lockedUntil: (time: string) =>
    `Sign-in is locked for this account after repeated failures. Try again at ${time}, or ask another administrator to reset the password.`,
} as const;

export const passwordLabels = {
  titleForced: "CHANGE PASSWORD TO CONTINUE",
  titleVoluntary: "CHANGE PASSWORD",
  introForced: "An administrator set a temporary password for this account. Choose a new password before anything else. Only this form and Sign out are available.",
  introVoluntary: "Choose a new password. Every other session of this account ends when you save.",
  current: "Current password",
  next: "New password",
  repeat: "New password again",
  policy: "10 to 128 characters. Not a common password. Not your admin username. No other rules.",
  submit: "CHANGE PASSWORD",
  submitting: "CHANGING PASSWORD",
  cancel: "CANCEL",
  signOut: "SIGN OUT",
  currentEmpty: "Current password is empty. Enter your current password.",
  nextEmpty: "New password is empty. Enter a new password.",
  repeatEmpty: "New password again is empty. Enter the new password a second time.",
  mismatch: "The two new passwords differ. Enter the same new password in both fields.",
  changed: "Password changed. Other sessions of this account have ended.",
} as const;

/**
 * Messages of the Admin API client by HTTP status (Req 8.19, 9.2, 9.13, 9.15, 9.17, 12.6). Status 0 is a request that
 * got no response. For 400, 404, 422 and most 403 and 409 the server's own message names the field and the rule, so the
 * client shows it; these are the messages for when it sends none, and the fixed ones that the client must not leave to a
 * server text (the generic 401 of the sign-in form, Req 9.2).
 */
export const adminMessages = {
  network: "The GhostLink server was not reached. Check the network connection, then retry.",
  signInFailed:
    "Sign-in failed. The username or password is not correct. Check both, or ask another administrator to reset the password.",
  sessionEnded: "The administrator session ended. Sign in again.",
  csrf: "The request failed the cross-site check. Reload Settings and try again.",
  passwordChangeRequired: "The password must be changed before anything else. Change the password, then try again.",
  forbidden: "The request was refused. Reload Settings and try again.",
  notFound: "The item does not exist. Reload Settings and try again.",
  badRequest: "The request was not understood. Reload Settings and try again.",
  invalid: "A value is not accepted. Correct the marked fields and save again.",
  conflict: "The change conflicts with the current state. Reload the current values and try again.",
  versionConflict: (actor: string | null, time: string | null) =>
    `The configuration changed ${actor ? `by ${actor} ` : ""}${time ? `at ${time} ` : ""}after you loaded it. Reload the current values, then make the change again.`,
  locked: (time: string) =>
    `Sign-in is locked for this account after repeated failures. Try again at ${time}, or ask another administrator to reset the password.`,
  lockedNoTime: "Sign-in is locked for this account after repeated failures. Try again in a few minutes.",
  databaseUnavailable:
    "The database is unavailable. Settings needs MySQL. The Dispatch Dashboard continues with the Config Source in use. Retry when the server has reconnected.",
  server: "The server could not complete the request. Retry, then check the server log.",
} as const;
