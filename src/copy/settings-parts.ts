// Labels and hints of the Settings Forms (ghostlink-admin-maps Req 7.6, 7.7, 7.10, 10.2). One term per concept: `call sign`,
// `vehicle class`, `ticket`, `pour`. The structure of each part (input type, unit, range) is in
// `src/dashboard/settings/parts.ts`. Hints state a rule or a meaning, and never repeat the range, which the form adds.
import type { PartId } from "../dashboard/settings/parts";

export interface FieldCopy {
  label: string;
  hint?: string;
}

export interface PartCopy {
  /** Navigation entry and form title. */
  label: string;
  /** One line under the title. */
  summary: string;
  /** Label of the permanent key field of a table, for example `Call sign`. */
  identityLabel?: string;
  fields: Readonly<Record<string, FieldCopy>>;
}

export const PART_COPY: Readonly<Record<PartId, PartCopy>> = {
  vehicleClasses: {
    label: "Vehicle classes",
    summary: "Vehicle classes set the haul volume limits of each call sign. The class name is its permanent key.",
    identityLabel: "Class name",
    fields: {
      kind: { label: "Kind", hint: "Dump trucks haul aggregate. Ready-mix trucks carry concrete. The kind is fixed while a call sign uses the class." },
      nominalTons: { label: "Nominal haul volume" },
      minTons: { label: "Minimum haul volume", hint: "Required for a dump class." },
      maxTons: { label: "Maximum haul volume", hint: "Required for a dump class." },
    },
  },
  callSigns: {
    label: "Call signs",
    summary: "Call signs identify the vehicles. A call sign with history is retired, not removed.",
    identityLabel: "Call sign",
    fields: {
      vehicleClass: { label: "Vehicle class" },
      nominalTons: { label: "Nominal haul volume", hint: "Leave empty to use the vehicle class." },
    },
  },
  sites: {
    label: "Sites",
    summary: "The eight protocol sites can be edited, not added or removed. A new quarry or plant needs a change to Frame Protocol v0x02 and cannot be added in Settings. Saved pour sites can be added and removed.",
    identityLabel: "Site code",
    fields: {
      kind: { label: "Type" },
      name: { label: "Name", hint: "Site names are compared without case." },
      lat: { label: "Latitude", hint: "Must lie inside the map bounds." },
      lon: { label: "Longitude", hint: "Must lie inside the map bounds." },
    },
  },
  returnReasons: {
    label: "Return reasons",
    summary: "Reasons a ready-mix truck returns concrete. The code is the permanent key. A retired reason stays on stored records.",
    identityLabel: "Code",
    fields: {
      name: { label: "Name" },
      label: { label: "Label", hint: "Shown to drivers and dispatchers. 1 to 32 characters." },
    },
  },
  loadingSites: {
    label: "Loading sites",
    summary: "Free time and demurrage rate at each quarry.",
    fields: {
      freeMinutes: { label: "Free time" },
      ratePerMinuteTTD: { label: "Demurrage rate", hint: "Charged for each minute after the free time." },
    },
  },
  lowStock: {
    label: "Low stock thresholds",
    summary: "A plant raises a low stock alert when an aggregate falls below its threshold.",
    fields: { tons: { label: "Threshold" } },
  },
  hydration: {
    label: "Hydration",
    summary: "Time limits for ready-mix concrete after batching.",
    fields: {
      maxConcreteAgeMin: { label: "Maximum concrete age", hint: "The hydration timer expires at this age." },
      warningThresholdMin: { label: "Warning threshold", hint: "The timer warns this long before it expires." },
    },
  },
  transport: {
    label: "Transport",
    summary: "How the Driver App chooses between the internet and VHF.",
    fields: {
      reachabilityTimeoutMs: { label: "Reachability timeout" },
      internetSendTimeoutMs: { label: "Internet send timeout" },
      backendBaseUrl: { label: "Backend base URL", hint: "Address of the GhostLink server, up to 255 characters." },
      autoResendOutbox: { label: "Resend the outbox automatically" },
    },
  },
  beacon: {
    label: "Beacon",
    summary: "How often trucks report their position, and when a truck counts as out of contact.",
    fields: {
      movingIntervalSec: { label: "Moving interval" },
      stationaryIntervalSec: { label: "Stationary interval" },
      stationarySpeedKmh: { label: "Stationary speed", hint: "Below this speed a truck counts as stationary." },
      vhfFloorSec: { label: "VHF minimum interval" },
      maxJitterSec: { label: "Maximum jitter" },
      cadQuietPeriodMs: { label: "Quiet period before sending" },
      staleAgeSec: { label: "Stale position age" },
      maxGpsFixAgeSec: { label: "Maximum GPS fix age" },
      noContactTimeoutSec: { label: "No contact timeout" },
      positionRetentionDays: { label: "Position retention" },
    },
  },
  tickets: {
    label: "Tickets",
    summary: "Limits of delivery tickets and of their delivery to the driver.",
    fields: {
      retryIntervalSec: { label: "Retry interval" },
      maxAttempts: { label: "Maximum attempts" },
      notesMaxBytes: { label: "Notes size" },
      fragmentSizeBytes: { label: "Fragment size" },
      maxDownlinkBackoffMs: { label: "Maximum downlink backoff" },
      reassemblyTimeoutSec: { label: "Reassembly timeout" },
      pollIntervalSec: { label: "Poll interval" },
      maxVolumeM3: { label: "Maximum ticket volume" },
    },
  },
  pour: {
    label: "Pour",
    summary: "Volume tolerance and site waiting charges for pours. Return reasons are in their own table.",
    fields: {
      volumeToleranceM3: { label: "Volume tolerance", hint: "A pour within this tolerance of the ticket volume needs no review." },
      siteFreeMinutes: { label: "Site free time" },
      siteRatePerMinuteTTD: { label: "Site demurrage rate" },
    },
  },
  statusLabels: {
    label: "Status labels",
    summary: "The display text of the eight fixed load statuses. Statuses cannot be added or removed.",
    fields: { label: { label: "Display text" } },
  },
  theme: {
    label: "Theme",
    summary: "When the Driver App switches between day and night, and its vibration default.",
    fields: {
      sunriseLocal: { label: "Sunrise", hint: "Local time, HH:mm, America/Port_of_Spain." },
      sunsetLocal: { label: "Sunset", hint: "Local time, HH:mm, America/Port_of_Spain." },
      toNightBelowLux: { label: "Night below", hint: "Must be below the day level." },
      toDayAboveLux: { label: "Day above" },
      themeHoldSec: { label: "Hold time", hint: "A new light level must hold this long before the theme switches." },
      driverVibrationDefault: { label: "Driver vibration on by default" },
    },
  },
  server: {
    label: "Server",
    summary: "Server limits and the operational day.",
    fields: {
      radioBufferMaxFrames: { label: "Radio buffer size" },
      operationalDayOffsetMinutes: { label: "Operational day offset", hint: "Offset of local midnight from UTC in minutes. Trinidad is -240." },
    },
  },
  map: {
    label: "Map",
    summary: "The map bounds limit the map and every site and ticket coordinate.",
    fields: {
      west: { label: "West", hint: "Longitude of the western edge." },
      south: { label: "South", hint: "Latitude of the southern edge." },
      east: { label: "East", hint: "Longitude of the eastern edge." },
      north: { label: "North", hint: "Latitude of the northern edge." },
    },
  },
};
