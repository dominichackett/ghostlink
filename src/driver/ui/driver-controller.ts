// Driver App controller (task 18.1). Constructs and connects the task 16 modules, the theme and feedback services and
// the public config, and exposes one observable view model plus actions. No React: the UI reads the snapshot through
// `useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getServerSnapshot)`.
// Every browser API arrives through `DriverControllerDeps`, so the controller runs in Node tests with fakes.
// (Req 1.6, 4.1-4.5, 5.1-5.14, 15.1, 15.3, 17.1-17.4, 22.1, 22.9, 24.1-24.10, 25.1-25.8, 33.1-33.3, 33.21, 45.3-45.12)

import { ReturnReason } from "../../protocol/return-reasons";
import { DestinationCode, SourceCode, StatusCode } from "../../protocol/types";
import type { LoadedPayload, PourCompletePayload } from "../../protocol/types";
import { TICKET_STATUS_LABEL_KEYS, type TicketStatusLabelKey } from "../../../config/config-schema";
import { formatCode, formatLocalTime } from "../../copy/format";
import {
  audioFaultMessage,
  audioUnavailableMessage,
  backgroundNoticeMessage,
  configUnavailableMessage,
  gpsNoFix,
  haulSourceMissingMessage,
  plantMissingMessage,
  statusLabelDisplay,
  statusNotSentMessage,
  vhfReceiptOffMessage,
  wakeLockWarningMessage,
} from "../../copy/terms";
import { BeaconScheduler, type Beaconing, type TimerApi } from "../beacon-scheduler";
import { buttonsForCallSign, type ButtonCode, type VehicleKind } from "../button-set";
import type { Destination } from "../directions";
import { FeedbackService, type Confirmation, type FeedbackDeps, type TransportLabel } from "../feedback-service";
import { FrameAssembler, type AssembledFrame, type TicketRefStatus } from "../frame-assembler";
import {
  GeoService,
  type GpsFix,
  type GeolocationLike,
  type GpsStatus,
  type WakeLockLike,
} from "../geo-service";
import { boundsFromTons, prefillTenths, validateHaulEntry, type HaulVolumeBoundsTenths } from "../haul-validation";
import { Outbox, type OutboxStorage } from "../outbox";
import { PourEntryStore, pourPrefill, type PourPrefill } from "../pour-entry-store";
import { pourConfigFrom, validatePourEntry, type PourEntryError } from "../pour-validation";
import { RxController, type RxModem } from "../rx-controller";
import { SessionStore, type KeyValueStorage, type Route } from "../session-store";
import type { ThemeMode, ResolvedTheme } from "../theme-resolver";
import { ThemeController, type ThemeControllerConfig, type ThemeControllerDeps } from "../theme-controller";
import {
  TicketReceiver,
  type EventSourceLike,
  type ReceivedTicket,
} from "../ticket-receiver";
import { TicketRefStore, type CancelNotice } from "../ticket-ref-store";
import { TransportSelector, type FetchLike, type TransportIndicator } from "../transport-selector";
import { TxQueue, type AudioEmitter } from "../tx-queue";
import type { ModemResult } from "../../modem/modem-host";
import { loadPublicConfig, refreshPublicConfig, type ConfigResponseLike, type PublicConfig } from "./public-config";

// --- Dependencies -------------------------------------------------------------------------------------------------

/** The part of `ModemHost` the controller uses. */
export interface DriverModem extends RxModem {
  initTx(): Promise<ModemResult>;
  tx(bytes: Uint8Array): Promise<"done" | "aborted">;
  abort(): void;
}

export type DriverFetch = (url: string, init?: Parameters<FetchLike>[1]) => Promise<ConfigResponseLike>;

export interface OnlineSource {
  isOnline(): boolean;
  /** Returns an unsubscribe function. */
  subscribe(listener: (online: boolean) => void): () => void;
}

export interface VisibilitySource {
  isVisible(): boolean;
  /** Returns an unsubscribe function. */
  subscribe(listener: (visible: boolean) => void): () => void;
}

export interface DriverControllerDeps {
  /** `localStorage`. */
  storage: KeyValueStorage;
  /** Opens the IndexedDB-backed Outbox storage (`IndexedDbStorage.open`). */
  openOutboxStorage: () => Promise<OutboxStorage>;
  modem: DriverModem;
  geolocation: GeolocationLike | null;
  wakeLock: WakeLockLike | null;
  /** Relative URLs only: the GhostLink server is the only host. */
  fetch: DriverFetch;
  createEventSource: (url: string) => EventSourceLike;
  online: OnlineSource;
  visibility: VisibilitySource;
  timers: TimerApi;
  /** Clock in ms since the epoch. */
  now: () => number;
  /** Random number in `[0, 1)`. */
  random: () => number;
  /** Overrides for `ThemeController` side effects (root, meta, sensor, timers). */
  theme?: Omit<ThemeControllerDeps, "cfg">;
  /** Overrides for `FeedbackService` side effects (vibrate). */
  feedback?: Partial<Omit<FeedbackDeps, "vibrationDefault">>;
}

// --- View model ---------------------------------------------------------------------------------------------------

/** Which screen the shell shows (design.md, Driver App state machine). */
export type DriverPhase = "LOADING" | "CONFIG_ERROR" | "AUDIO_FAULT" | "SELECT_CALL_SIGN" | "READY";

export interface StatusButtonView {
  code: ButtonCode;
  key: TicketStatusLabelKey;
  /** Upper-case label from `ui.statusLabels`. */
  label: string;
}

export interface CallSignChoice {
  callSign: string;
  kind: VehicleKind | null;
  vehicleClass: string;
}

/** Latest GPS fix as the Directions Screen needs it (Req 15.8). Speed in m/s, heading in degrees `[0, 360)`. */
export interface PositionView {
  lat: number;
  lon: number;
  speedMs?: number;
  headingDeg?: number;
}

export interface GpsView {
  status: GpsStatus;
  /** Age of the latest fix in whole seconds, null when there is none (Req 24.3). */
  fixAgeSec: number | null;
}

export interface ConfirmationView {
  /** Text for the `aria-live` region, e.g. `SENT: LOADED / VHF`. */
  text: string;
  statusLabel: string;
  transport: TransportLabel;
  sentAtLocal: string;
}

export interface DriverViewModel {
  phase: DriverPhase;
  /** Set with `phase === "CONFIG_ERROR"`. */
  configError: string | null;
  /** Stored call sign, or null before selection. */
  callSign: string | null;
  callSignChoices: CallSignChoice[];
  /** False when the stored call sign is not in the config: no button set can be chosen. */
  callSignProvisioned: boolean;
  vehicle: { kind: VehicleKind; nominalTons: number | null; haulBounds: HaulVolumeBoundsTenths } | null;
  /** Buttons of the Vehicle Class in lifecycle order (Req 5.1, 5.11). Empty without a provisioned call sign. */
  buttons: StatusButtonView[];
  /** A Status Transmission is in progress: the only reason buttons are disabled besides `audioFault` (Req 5.7). */
  statusTransmissionInProgress: boolean;
  buttonsDisabled: boolean;
  /** Status carried by the latest status tap, shown in the status block. Null before the first tap (Req 45.14). */
  currentStatus: StatusButtonView | null;
  /** Key of the button held down, for the pressed state (Req 45.10). */
  pressedKey: string | null;
  transport: TransportIndicator;
  /** Shown for 5 s after a status frame. Never set by a beacon or an ACK (Req 17.3, 45.11). */
  confirmation: ConfirmationView | null;
  /** Local time of the last status send, shown when the confirmation expires (Req 45.11). */
  lastSentAtLocal: string | null;
  gps: GpsView;
  /** Latest GPS fix, or null before the first fix. Read by the Directions Screen (Req 15.6, 15.8). */
  position: PositionView | null;
  /** Message when the last status frame went out with position 0.0, 0.0 (Req 5.4). */
  noGpsFixIndicator: string | null;
  beaconing: Beaconing;
  /** Set when the Wake Lock is unavailable or rejected (Req 24.6). */
  wakeLockWarning: string | null;
  /** Always shown (Req 24.7). */
  backgroundNotice: string;
  /** Set on `AUDIO_FAULT`: transmission is disabled (Req 1.6). */
  audioFault: string | null;
  /** Radio audio is off because the page is on plain HTTP. Not a fault: the internet path works (Req 1.6). */
  audioUnavailable?: string | null;
  /** "VHF ticket receipt is off" with the Enable control, set when the microphone was refused (Req 33.3). */
  rxOffBanner: string | null;
  route: Route | null;
  activeTicket: ReceivedTicket | null;
  cancelNotice: CancelNotice | null;
  online: boolean;
  pageVisible: boolean;
  settings: { themeMode: ThemeMode; theme: ResolvedTheme; vibrationEnabled: boolean };
}

const EMPTY_VIEW: DriverViewModel = {
  phase: "LOADING",
  configError: null,
  callSign: null,
  callSignChoices: [],
  callSignProvisioned: false,
  vehicle: null,
  buttons: [],
  statusTransmissionInProgress: false,
  buttonsDisabled: true,
  currentStatus: null,
  pressedKey: null,
  transport: { transport: null, inProgress: false },
  confirmation: null,
  lastSentAtLocal: null,
  gps: { status: "ACQUIRING", fixAgeSec: null },
  position: null,
  noGpsFixIndicator: null,
  beaconing: "STOPPED",
  wakeLockWarning: null,
  backgroundNotice: backgroundNoticeMessage(),
  audioFault: null,
  audioUnavailable: null,
  rxOffBanner: null,
  route: null,
  activeTicket: null,
  cancelNotice: null,
  online: true,
  pageVisible: true,
  settings: { themeMode: "auto", theme: "night", vibrationEnabled: true },
};

// --- Actions ------------------------------------------------------------------------------------------------------

export type OpenScreen = "haulEntry" | "plantPicker" | "pourEntry" | "noTicketNotice";

/** Quarry source codes a route may hold when `DUMPED_AT_HOPPER` is sent at once (haul-cubic-yards Req 11.5). */
const QUARRY_SOURCES: readonly number[] = [SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS];
/** The six Destination Plants (haul-cubic-yards Req 11.1), in code order. */
const DESTINATION_PLANTS: readonly number[] = Object.entries(DestinationCode)
  .filter(([name]) => name !== "DOWNLINK")
  .map(([, code]) => code as number);

/** Whether `route` can carry a `DUMPED_AT_HOPPER` frame: a quarry source and a Destination Plant (Req 11.1, 11.5, 11.6). */
export function isDumpRoute(route: Route | null): route is Route {
  return route !== null && QUARRY_SOURCES.includes(route.source) && DESTINATION_PLANTS.includes(route.destination);
}

/**
 * Site names by protocol code. A site code is the key of `SourceCode` or `DestinationCode` that has the same name. A
 * code whose site is missing from the config falls back to its formatted code name, so the picker never shows a blank.
 */
function siteNamesByCode(sites: PublicConfig["sites"]): Record<number, string> {
  const names: Record<number, string> = {};
  const add = (table: Record<string, number>, codes: readonly number[]) => {
    for (const [name, code] of Object.entries(table)) {
      if (!codes.includes(code)) continue;
      names[code] = (sites as Record<string, { name: string } | undefined>)[name]?.name ?? formatCode(name);
    }
  };
  add(SourceCode, QUARRY_SOURCES);
  add(DestinationCode, DESTINATION_PLANTS);
  return names;
}

/** Starting values of the Plant Picker, read when `DUMPED_AT_HOPPER` was tapped without a complete route (Req 11.1, 11.5). */
export interface PlantPickerDefaults {
  callSign: string;
  /** Stored quarry source, or null when the route is absent or its source is not a quarry. */
  source: number | null;
  /** True when the screen must also ask for the quarry (Req 11.5). */
  needsSource: boolean;
  /** Stored Destination Plant, or null when the route has none. */
  destination: number | null;
  /** The six Destination Plant codes. The screen shows their names. */
  plants: readonly number[];
  /** The quarry codes offered when `needsSource` is true. */
  quarries: readonly number[];
  /** Display name of each plant and quarry code, from the `sites` of the runtime config (haul-cubic-yards Req 11.1). */
  names: Readonly<Record<number, string>>;
}

export interface PlantPickerInput {
  /** Chosen quarry. Optional when the stored route already has one. */
  source?: number | null;
  /** Chosen Destination Plant. */
  destination: number | null;
}

export type PlantPickerResult =
  | StatusTapResult
  /** Nothing was sent and the route is unchanged. Each message names the missing choice (Req 11.1, 11.5). */
  | { kind: "invalid"; destination?: string; source?: string };

/** Starting values of the Pour Complete Entry Screen, read when `POUR_COMPLETE` was tapped (Req 35.3, 35.14, 35.18). */
export interface PourEntryDefaults {
  callSign: string;
  /** Target ticket reference: the Active Ticket, else the Last Poured Ticket (design.md, Pour Complete Entry Screen). */
  ticketId: number;
  revision: number;
  /** Ticket volume in tenths of m³. */
  ticketTenths: number;
  /** The persisted entry when one exists, else the ticket volume as Volume Poured. */
  prefill: PourPrefill;
  /** Return reason list of the System Configuration, in config order, never `NONE` (Req 35.2, 35.18). */
  reasons: ReadonlyArray<{ code: number; label: string }>;
  toleranceTenths: number;
}

export interface PourEntryInput {
  pouredTenths: number | null;
  returnedTenths: number | null;
  /** Selected Return Reason Code, null when none is selected. */
  reasonCode: number | null;
  signee: string;
}

export type PourConfirmResult =
  | StatusTapResult
  /** Nothing was sent. `error` is the failed rule and `message` names only that rule (Req 35.10). */
  | { kind: "invalid"; error: PourEntryError; message: string; valuesLine: string };

export interface HaulEntryDefaults {
  callSign: string;
  /** Prefill in tenths of a cubic yard, or null when there is neither a last entry nor a nominal load. */
  tenths: number | null;
  /** Source code of the stored route, or null when no route is stored. */
  source: number | null;
  bounds: HaulVolumeBoundsTenths;
}

export interface HaulEntryInput {
  /** Entered haul volume in tenths of a cubic yard, null when the entry is empty. */
  tenths: number | null;
  loadTicket: string;
  source: number | null;
}

export type HaulConfirmResult =
  | StatusTapResult
  /** Nothing was sent. Each message names the entered value and the permitted range or format (Req 29.10, 29.11). */
  | { kind: "invalid"; volume?: string; loadTicket?: string; source?: string };

export type StatusTapResult =
  /** The frame was handed to the Transport Selector. */
  | { kind: "sent"; frame: AssembledFrame }
  /** The status needs an entry screen first: Haul Entry (18.2) or Pour Complete (18.5). Nothing was sent. */
  | { kind: "open"; screen: OpenScreen }
  | { kind: "ignored"; reason: "NO_CALL_SIGN" | "AUDIO_FAULT" | "BUSY" | "NOT_AVAILABLE" }
  | { kind: "failed"; message: string };

const STATUS_KEY_BY_CODE = new Map<number, TicketStatusLabelKey>(
  TICKET_STATUS_LABEL_KEYS.map((k) => [StatusCode[k], k]),
);

/** View of the latest fix: speed converted from km/h to m/s for the Offline Directions ETA (Req 15.8, 15.10). */
function positionOf(fix: GpsFix | null): PositionView | null {
  if (!fix) return null;
  return {
    lat: fix.lat,
    lon: fix.lon,
    ...(fix.speedKmh !== undefined ? { speedMs: fix.speedKmh / 3.6 } : {}),
    ...(fix.headingDeg !== undefined ? { headingDeg: fix.headingDeg } : {}),
  };
}

/** Age of the GPS fix on screen is refreshed this often. Not a product setting. */
export const VIEW_TICK_MS = 1000;

interface Modules {
  session: SessionStore;
  geo: GeoService;
  assembler: FrameAssembler;
  outbox: Outbox;
  txQueue: TxQueue;
  rx: RxController;
  selector: TransportSelector;
  scheduler: BeaconScheduler;
  receiver: TicketReceiver;
  ticketRefs: TicketRefStore;
  pourEntries: PourEntryStore;
  feedback: FeedbackService;
  theme: ThemeController;
}

/** Theme settings of the `ui` block (Req 13.8). */
function themeConfigOf(ui: PublicConfig["ui"]): ThemeControllerConfig {
  return {
    sunriseLocal: ui.sunriseLocal,
    sunsetLocal: ui.sunsetLocal,
    toNightBelow: ui.toNightBelowLux,
    toDayAbove: ui.toDayAboveLux,
    holdSec: ui.themeHoldSec,
  };
}

export class DriverController {
  private config: PublicConfig | null = null;
  private m: Modules | null = null;
  private view: DriverViewModel = EMPTY_VIEW;
  private readonly listeners = new Set<() => void>();
  private readonly cleanups: Array<() => void> = [];
  private configError: string | null = null;
  private initPromise: Promise<void> | null = null;
  private refreshing: Promise<void> = Promise.resolve();
  private txReady: Promise<boolean> | null = null;
  private audioFault = false;
  private audioUnavailable = false;
  private sessionActive = false;
  private sending = false;
  private pageVisible: boolean;
  private online: boolean;
  private lastStatusNoFix = false;
  private pourDraft: PourEntryDefaults | null = null;
  private ageTimer: unknown = null;
  private disposed = false;

  constructor(private readonly deps: DriverControllerDeps) {
    this.pageVisible = deps.visibility.isVisible();
    this.online = deps.online.isOnline();
    this.view = { ...EMPTY_VIEW, online: this.online, pageVisible: this.pageVisible };
  }

  // --- Store ------------------------------------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DriverViewModel => this.view;

  /** Snapshot for server rendering: the loading state. */
  getServerSnapshot = (): DriverViewModel => EMPTY_VIEW;

  // --- Launch -----------------------------------------------------------------------------------------------------

  /**
   * Launch. Loads the public config (network, else cache), builds and connects the modules, and, when a call sign is
   * stored, starts the session without a selection step (Req 4.3). Call again to retry after `CONFIG_ERROR`.
   */
  init(): Promise<void> {
    if (this.m) return Promise.resolve();
    this.initPromise ??= this.doInit().finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    const loaded = await loadPublicConfig({
      fetch: (url) => this.deps.fetch(url),
      storage: this.deps.storage,
      timers: this.deps.timers,
    });
    if (this.disposed) return;
    if (!loaded) {
      this.configError = configUnavailableMessage();
      this.refresh();
      return;
    }
    this.configError = null;
    this.config = loaded.config;
    const m = await this.build();
    if (this.disposed) return;
    this.m = m;
    await Promise.all([m.receiver.init(), m.ticketRefs.init()]);

    this.cleanups.push(
      m.geo.subscribe(() => this.refresh()),
      m.rx.subscribe(() => this.refresh()),
      m.selector.subscribeIndicator(() => this.refresh()),
      m.selector.onStatusTransmission(() => this.refresh()),
      m.scheduler.subscribe(() => this.refresh()),
      m.ticketRefs.subscribe(() => this.refresh()),
      m.feedback.subscribe(() => this.refresh()),
      m.theme.subscribe(() => this.refresh()),
      this.deps.online.subscribe((online) => this.onOnlineChange(online)),
      this.deps.visibility.subscribe((visible) => this.onVisibilityChange(visible)),
    );
    // `txQueue` activity pauses decoding while audio plays (Req 33.2, 33.24).
    this.cleanups.push(m.txQueue.onActivity((active) => m.rx.setTxActive(active)));
    m.theme.start();
    this.cleanups.push(() => m.theme.stop());
    this.online = this.deps.online.isOnline();
    this.pageVisible = this.deps.visibility.isVisible();
    void this.ensureTx();

    if (m.session.getCallSign()) this.startSession();
    this.refresh();
  }

  /** Builds the modules in dependency order. Module cycles are closed with late-bound closures. */
  private async build(): Promise<Modules> {
    const d = this.deps;
    const cfg = () => this.config as PublicConfig;
    const session = new SessionStore(d.storage);

    const geo = new GeoService({
      geolocation: d.geolocation,
      wakeLock: d.wakeLock,
      now: d.now,
      maxFixAgeMs: cfg().beacon.maxGpsFixAgeSec * 1000,
    });
    const assembler = new FrameAssembler({ session, geo, now: d.now });
    const outbox = new Outbox({
      storage: await d.openOutboxStorage(),
      now: d.now,
      staleBeaconAgeSec: () => cfg().beacon.staleAgeSec,
    });

    const emitter: AudioEmitter = {
      tx: async (bytes) => {
        if (!(await this.ensureTx())) throw new Error("Audio subsystem is not available.");
        return d.modem.tx(bytes);
      },
      abort: () => d.modem.abort(),
    };
    const txQueue = new TxQueue(emitter);
    const rx = new RxController({ modem: d.modem, onFrame: (bytes) => this.m?.receiver.onRadioBytes(bytes) });
    const selector = new TransportSelector({
      settings: () => cfg().transport,
      hold: () => cfg().beacon,
      outbox,
      txQueue,
      fetch: (url, init) => d.fetch(url, init),
      isOnline: () => this.online,
      channel: rx,
      timers: d.timers,
      random: d.random,
    });
    const scheduler = new BeaconScheduler({
      settings: () => cfg().beacon,
      assembler,
      outbox,
      session,
      geo,
      transport: selector,
      channel: rx,
      now: d.now,
      timers: d.timers,
      random: d.random,
    });
    const pourEntries = new PourEntryStore({ outbox });
    // The Ticket Receiver owns the Active Ticket; the store reads it and owns the Last Poured Ticket.
    let ticketRefs!: TicketRefStore;
    const receiver = new TicketReceiver({
      outbox,
      assembler,
      selector,
      callSign: () => session.getCallSign(),
      now: d.now,
      timers: d.timers,
      isOnline: () => this.online,
      fetch: (url) => d.fetch(url),
      createEventSource: d.createEventSource,
      pollIntervalSec: () => cfg().tickets.pollIntervalSec,
      reassemblyTimeoutSec: () => cfg().tickets.reassemblyTimeoutSec,
      onDisplay: (t) => ticketRefs.onDisplay(t),
      onCancel: (t, info) => ticketRefs.onCancel(t, info),
      // The stream opened or sent a config event: refresh when the server has a newer version (Req 13.10).
      onConfigSignal: (version) => {
        if (version !== null && version <= (this.config?.version ?? -1)) return;
        void this.refreshConfig();
      },
    });
    ticketRefs = new TicketRefStore({ outbox, tickets: receiver, pourEntries, assembler, selector });

    const feedback = new FeedbackService({
      vibrationDefault: cfg().ui.driverVibrationDefault,
      storage: d.storage,
      now: d.now,
      setTimer: (fn, ms) => d.timers.setTimeout(fn, ms),
      clearTimer: (h) => d.timers.clearTimeout(h),
      ...d.feedback,
    });
    const ui = cfg().ui;
    const theme = new ThemeController({
      storage: d.storage,
      now: d.now,
      ...d.theme,
      cfg: themeConfigOf(ui),
    });
    return {
      session,
      geo,
      assembler,
      outbox,
      txQueue,
      rx,
      selector,
      scheduler,
      receiver,
      ticketRefs,
      pourEntries,
      feedback,
      theme,
    };
  }

  // --- Session ----------------------------------------------------------------------------------------------------

  /** Transmitter initialisation, once. A failure is an `AUDIO_FAULT` and disables transmission (Req 1.6). */
  private ensureTx(): Promise<boolean> {
    this.txReady ??= this.deps.modem.initTx().then(
      (r) => {
        if (!r.ok && r.reason === "UNAVAILABLE") {
          this.audioUnavailable = true;
          this.refresh();
        } else if (!r.ok) this.onAudioFault();
        return r.ok;
      },
      () => {
        this.onAudioFault();
        return false;
      },
    );
    return this.txReady;
  }

  private onAudioFault(): void {
    if (this.audioFault) return;
    this.audioFault = true;
    // Beaconing stops with the fault so no frame is built that cannot be sent.
    if (this.sessionActive) this.m?.scheduler.stop();
    this.refresh();
  }

  /**
   * Starts everything that depends on a call sign: `RxController`, the Beacon Scheduler (which starts `GeoService`
   * and the Wake Lock), and Internet ticket delivery (Req 22.1, 24.1, 24.4, 25.7, 33.1, 33.4).
   */
  private startSession(): void {
    const m = this.m;
    if (!m || this.audioFault) return;
    this.sessionActive = true;
    void this.ensureTx();
    void m.rx.start().then((state) => {
      if (state === "fault") this.onAudioFault();
    });
    m.scheduler.start();
    m.receiver.startInternet();
    this.scheduleViewTick();
    this.refresh();
  }

  /** Call sign selected on first launch (Req 4.1, 4.2). Returns false for a call sign that is not configured. */
  selectCallSign(callSign: string): boolean {
    const m = this.m;
    const cfg = this.config;
    if (!m || !cfg || this.audioFault || m.session.getCallSign()) return false;
    if (!Object.prototype.hasOwnProperty.call(cfg.callSigns, callSign)) return false;
    m.session.setCallSign(callSign);
    this.lastStatusNoFix = false;
    this.startSession();
    return true;
  }

  /**
   * Change Driver (Req 4.4, 25.8, 33.23): scheduler stop, `receiver.reset()`, `ticketRefStore.reset()`, `rx.stop()`,
   * then the call sign is cleared so the selection screen shows.
   */
  async changeDriver(): Promise<void> {
    const m = this.m;
    if (!m) return;
    this.sessionActive = false;
    this.cancelViewTick();
    m.scheduler.stop();
    await m.receiver.reset();
    await m.ticketRefs.reset();
    m.rx.stop();
    m.session.clearCallSign();
    this.lastStatusNoFix = false;
    this.refresh();
  }

  // --- Status buttons ---------------------------------------------------------------------------------------------

  /**
   * One tap on a status button (Req 5.2, 5.10, 5.12, 5.13). Dump `LOADED` and `POUR_COMPLETE` return an "open screen"
   * intent and send nothing. `ARRIVED_ON_SITE`, `POUR_STARTED` and `RETURNED_TO_PLANT` carry the ticket reference
   * from `TicketRefStore`. Every other status, and ready-mix `LOADED` with an empty payload, is sent at once.
   */
  async tapStatus(code: number): Promise<StatusTapResult> {
    const m = this.m;
    const cfg = this.config;
    const callSign = m?.session.getCallSign() ?? null;
    if (!m || !cfg || !callSign) return { kind: "ignored", reason: "NO_CALL_SIGN" };
    if (this.audioFault) return { kind: "ignored", reason: "AUDIO_FAULT" };
    const buttons = buttonsForCallSign(cfg, callSign);
    if (!buttons || !(buttons as readonly number[]).includes(code)) return { kind: "ignored", reason: "NOT_AVAILABLE" };
    if (this.sending || m.selector.statusTransmissionInProgress()) return { kind: "ignored", reason: "BUSY" };

    const kind = cfg.callSigns[callSign].kind;
    if (code === StatusCode.LOADED && kind === "DUMP") return { kind: "open", screen: "haulEntry" };
    if (code === StatusCode.POUR_COMPLETE) return this.openPour(callSign);
    // A dump without a quarry source and a Destination Plant cannot be booked: ask first, send nothing (Req 11.1, 11.5).
    if (code === StatusCode.DUMPED_AT_HOPPER && kind === "DUMP" && !isDumpRoute(m.session.getRoute())) {
      return { kind: "open", screen: "plantPicker" };
    }

    switch (code) {
      case StatusCode.ARRIVED_ON_SITE:
      case StatusCode.POUR_STARTED:
      case StatusCode.RETURNED_TO_PLANT:
        return this.transmit(code, () => m.ticketRefs.sendTicketRef(code as TicketRefStatus));
      case StatusCode.LOADED:
        return this.transmit(code, () => this.buildAndSend(m.assembler.buildLoaded()));
      default:
        return this.transmit(code, () =>
          this.buildAndSend(
            m.assembler.buildStatus(
              code as typeof StatusCode.EN_ROUTE | typeof StatusCode.DUMPED_AT_HOPPER | typeof StatusCode.RETURNING,
            ),
          ),
        );
    }
  }

  /** Haul Entry confirm (18.2): sends `LOADED` with the haul volume payload and the chosen source (Req 29.7-29.9). */
  sendLoaded(payload: LoadedPayload, source?: number): Promise<StatusTapResult> {
    const m = this.m;
    if (!m) return Promise.resolve({ kind: "ignored", reason: "NO_CALL_SIGN" });
    return this.transmitGuarded(StatusCode.LOADED, () => this.buildAndSend(m.assembler.buildLoaded(payload, source)));
  }

  /**
   * Starting values of the Haul Entry Screen: the last haul volume entered for this call sign, else the nominal load, and
   * the source of the stored route (Req 29.3, 29.4). Null when there is no call sign or the vehicle is not a dump truck.
   */
  haulEntryDefaults(): HaulEntryDefaults | null {
    const m = this.m;
    const cfg = this.config;
    const callSign = m?.session.getCallSign() ?? null;
    if (!m || !cfg || !callSign) return null;
    const c = cfg.callSigns[callSign];
    if (!c || c.kind !== "DUMP") return null;
    return {
      callSign,
      tenths: prefillTenths(m.session.getLastHaulVolumeTenths(callSign), c.nominalTons),
      source: m.session.getRoute()?.source ?? null,
      bounds: boundsFromTons(c.minTons, c.maxTons),
    };
  }

  /**
   * Haul Entry confirm (Req 29.6-29.12). Invalid values send nothing and return the messages (Req 29.10, 29.11).
   * A valid entry is sent as `LOADED` with the chosen source. Only after the frame was handed to the Transport Selector
   * is the haul volume stored as `ghostlink_last_haul_volume` (haul-cubic-yards Req 3.7, 3.8). The chosen source becomes
   * the source of the route: it replaces a different stored source and keeps the destination, and with no route stored
   * it creates one with destination 0, which still asks for a plant at `DUMPED_AT_HOPPER` (Req 11.4). A failed send
   * persists nothing.
   */
  async confirmHaulEntry(input: HaulEntryInput): Promise<HaulConfirmResult> {
    const m = this.m;
    const defaults = this.haulEntryDefaults();
    if (!m || !defaults) return { kind: "ignored", reason: "NOT_AVAILABLE" };
    const checked = validateHaulEntry({ tenths: input.tenths ?? 0, loadTicket: input.loadTicket }, defaults.bounds);
    const source = input.source;
    const sourceOk = source === SourceCode.TAPANA_QTZ || source === SourceCode.MARACAS_LMS;
    if (!checked.ok || !sourceOk) {
      return {
        kind: "invalid",
        volume: checked.volume?.message,
        loadTicket: checked.loadTicket?.message,
        source: sourceOk ? undefined : haulSourceMissingMessage(),
      };
    }
    const tenths = input.tenths as number;
    const result = await this.sendLoaded({ volumeTenths: tenths, loadTicket: input.loadTicket }, source);
    if (result.kind === "sent") {
      m.session.setLastHaulVolumeTenths(defaults.callSign, tenths);
      const route = m.session.getRoute();
      if (!route) m.session.setRoute({ source, destination: 0 });
      else if (route.source !== source) m.session.setRoute({ source, destination: route.destination });
      this.refresh();
    }
    return result;
  }

  /**
   * Starting values of the Plant Picker (haul-cubic-yards Req 11.1, 11.5). Null when there is no call sign or the
   * vehicle is not a dump truck. The picker is cancelled by closing it: nothing was stored or sent when it opened, so
   * there is nothing to undo (Req 11.3).
   */
  plantPickerDefaults(): PlantPickerDefaults | null {
    const m = this.m;
    const cfg = this.config;
    const callSign = m?.session.getCallSign() ?? null;
    if (!m || !cfg || !callSign || cfg.callSigns[callSign]?.kind !== "DUMP") return null;
    const route = m.session.getRoute();
    const source = route && QUARRY_SOURCES.includes(route.source) ? route.source : null;
    return {
      callSign,
      source,
      needsSource: source === null,
      destination: route && DESTINATION_PLANTS.includes(route.destination) ? route.destination : null,
      plants: DESTINATION_PLANTS,
      quarries: QUARRY_SOURCES,
      names: siteNamesByCode(cfg.sites),
    };
  }

  /**
   * Plant Picker confirm (haul-cubic-yards Req 11.2, 11.5). A missing or unknown plant, or a missing quarry when the
   * stored route has none, sends nothing and returns the message. Otherwise the `DUMPED_AT_HOPPER` frame is built with
   * the chosen route and handed to the Transport Selector through `transmit`. The route is stored only after that
   * hand-over, so a failed or ignored send leaves the stored route exactly as it was (Req 11.3, 11.5).
   */
  async confirmPlantPicker(input: PlantPickerInput): Promise<PlantPickerResult> {
    const m = this.m;
    const defaults = this.plantPickerDefaults();
    if (!m || !defaults) return { kind: "ignored", reason: "NOT_AVAILABLE" };
    const destination = input.destination;
    const source = input.source ?? defaults.source;
    const destinationOk = destination !== null && DESTINATION_PLANTS.includes(destination);
    const sourceOk = source !== null && source !== undefined && QUARRY_SOURCES.includes(source);
    if (!destinationOk || !sourceOk) {
      return {
        kind: "invalid",
        destination: destinationOk ? undefined : plantMissingMessage(),
        source: sourceOk ? undefined : haulSourceMissingMessage(),
      };
    }
    const route: Route = { source, destination };
    const result = await this.transmitGuarded(StatusCode.DUMPED_AT_HOPPER, () =>
      this.buildAndSend(m.assembler.buildStatus(StatusCode.DUMPED_AT_HOPPER, route)),
    );
    if (result.kind === "sent") {
      m.session.setRoute(route);
      this.refresh();
    }
    return result;
  }

  /** Pour Complete confirm (18.5): the entry is persisted before the frame is queued (Req 35.13). */
  sendPourComplete(entry: PourCompletePayload): Promise<StatusTapResult> {
    const m = this.m;
    if (!m) return Promise.resolve({ kind: "ignored", reason: "NO_CALL_SIGN" });
    return this.transmitGuarded(StatusCode.POUR_COMPLETE, async () => {
      const stored = await m.ticketRefs.confirmPour(entry);
      return this.buildAndSend(m.assembler.buildPourComplete(stored));
    });
  }

  /**
   * `POUR_COMPLETE` tap (Req 5.13, 35.1, 35.14, 35.15): nothing is sent. The target is the Active Ticket, else the Last
   * Poured Ticket, and the prefill is read from the Pour Entry Store. With no target the notice opens instead.
   */
  private async openPour(callSign: string): Promise<StatusTapResult> {
    const m = this.m as Modules;
    const cfg = this.config as PublicConfig;
    this.pourDraft = null;
    const target = m.ticketRefs.pourTarget();
    const stored = target ? m.receiver.storedTickets().find((t) => t.ticketId === target.ticketId) : undefined;
    const entry = target ? await m.pourEntries.get(target.ticketId) : null;
    // A stored entry stands in for a ticket volume that is no longer held (its total is what was confirmed).
    const ticketTenths = stored?.volumeTenths ?? (entry ? entry.pouredTenths + entry.returnedTenths : null);
    if (!target || ticketTenths === null) return { kind: "open", screen: "noTicketNotice" };
    this.pourDraft = {
      callSign,
      ticketId: target.ticketId,
      revision: target.revision,
      ticketTenths,
      prefill: pourPrefill(entry, ticketTenths),
      reasons: cfg.pour.returnReasons.map((r) => ({ code: r.code, label: r.label })),
      toleranceTenths: pourConfigFrom(cfg.pour).toleranceTenths,
    };
    return { kind: "open", screen: "pourEntry" };
  }

  /** Values the Pour Complete Entry Screen opens with, or null when the screen was not opened by a tap (Req 35.3). */
  pourEntryDefaults(): PourEntryDefaults | null {
    return this.pourDraft;
  }

  /**
   * Pour Complete confirm (Req 35.9-35.11). Invalid values send nothing and return the message of the failed rule
   * (Req 35.10). A valid entry is persisted, then sent as `POUR_COMPLETE` with the target ticket reference.
   */
  async confirmPourEntry(input: PourEntryInput): Promise<PourConfirmResult> {
    const draft = this.pourDraft;
    const cfg = this.config;
    if (!this.m || !cfg || !draft) return { kind: "ignored", reason: "NOT_AVAILABLE" };
    const poured = input.pouredTenths ?? 0;
    const returned = input.returnedTenths ?? 0;
    const reasonCode = input.reasonCode ?? ReturnReason.NONE;
    const checked = validatePourEntry({
      ticketTenths: draft.ticketTenths,
      pouredTenths: poured,
      returnedTenths: returned,
      reasonCode,
      signee: input.signee,
      ...pourConfigFrom(cfg.pour),
    });
    if (!checked.ok) return { kind: "invalid", error: checked.error, message: checked.message, valuesLine: checked.valuesLine };
    const result = await this.sendPourComplete({
      ticketId: draft.ticketId,
      revision: draft.revision,
      pouredTenths: poured,
      returnedTenths: returned,
      reasonCode,
      signee: input.signee,
    });
    if (result.kind === "sent") this.pourDraft = null;
    return result;
  }

  /** Confirm of the no-ticket notice: Ticket ID 0, revision 0, 0.0 poured, 0.0 returned, `NONE` (Req 35.15). */
  async confirmNoTicketPour(): Promise<StatusTapResult> {
    return this.sendPourComplete({
      ticketId: 0,
      revision: 0,
      pouredTenths: 0,
      returnedTenths: 0,
      reasonCode: ReturnReason.NONE,
      signee: "",
    });
  }

  private async buildAndSend(building: Promise<AssembledFrame>): Promise<AssembledFrame> {
    const frame = await building;
    await this.m!.selector.send(frame);
    return frame;
  }

  private transmitGuarded(code: number, run: () => Promise<AssembledFrame>): Promise<StatusTapResult> {
    if (!this.m?.session.getCallSign()) return Promise.resolve({ kind: "ignored", reason: "NO_CALL_SIGN" });
    if (this.audioFault) return Promise.resolve({ kind: "ignored", reason: "AUDIO_FAULT" });
    if (this.sending || this.m.selector.statusTransmissionInProgress()) {
      return Promise.resolve({ kind: "ignored", reason: "BUSY" });
    }
    return this.transmit(code, run);
  }

  private async transmit(code: number, run: () => Promise<AssembledFrame>): Promise<StatusTapResult> {
    const m = this.m as Modules;
    const cfg = this.config as PublicConfig;
    const key = STATUS_KEY_BY_CODE.get(code) as TicketStatusLabelKey;
    const label = statusLabelDisplay(key, cfg.ui);
    this.sending = true;
    this.refresh();
    try {
      // The beacon schedule stays as it is; only the status carried by later beacons changes (Req 22.9).
      m.scheduler.statusTapped(code);
      const frame = await run();
      this.lastStatusNoFix = frame.noFix;
      m.feedback.confirmSent(label, m.selector.transportIndicator.transport ?? "VHF");
      return { kind: "sent", frame };
    } catch {
      // The selector clears its own Status Transmission; this covers a failure before it started.
      m.scheduler.dispatch({ type: "statusTxEnded" });
      return { kind: "failed", message: statusNotSentMessage(label) };
    } finally {
      this.sending = false;
      this.refresh();
    }
  }

  // --- Beaconing, route, receive ----------------------------------------------------------------------------------

  /** Pause beaconing and discard the pending beacon (Req 25.2). */
  pauseBeacon(): void {
    this.m?.scheduler.pause();
  }

  /** Resume beaconing and assemble a beacon at once (Req 25.3). */
  resumeBeacon(): void {
    this.m?.scheduler.resume();
  }

  /** Route selector: persists the last used route (Req 5.8). */
  setRoute(route: Route): void {
    this.m?.session.setRoute(route);
    this.refresh();
  }

  /** The "Enable" control of the "VHF ticket receipt is off" banner (Req 33.3). */
  async enableRx(): Promise<void> {
    const m = this.m;
    if (!m || !m.session.getCallSign()) return;
    const state = await m.rx.start();
    if (state === "fault") this.onAudioFault();
  }

  /** Directions destination: the Active Ticket's site, else the route destination (Req 15.4, 15.15, 33.16). */
  directionsDestination(): Destination | null {
    const m = this.m;
    const cfg = this.config;
    if (!m || !cfg) return null;
    return m.ticketRefs.destination(m.session.getRoute(), cfg.sites);
  }

  /** Bounds and reasons the entry screens validate against (Req 29.5, 35.18). */
  entryRules(): { haulBounds: HaulVolumeBoundsTenths; pour: ReturnType<typeof pourConfigFrom> } | null {
    const cfg = this.config;
    const callSign = this.m?.session.getCallSign();
    if (!cfg || !callSign) return null;
    const c = cfg.callSigns[callSign];
    return {
      haulBounds: boundsFromTons(c?.minTons, c?.maxTons),
      pour: pourConfigFrom(cfg.pour),
    };
  }

  dismissCancelNotice(): void {
    this.m?.ticketRefs.dismissCancelNotice();
  }

  // --- Feedback and theme -----------------------------------------------------------------------------------------

  /** Call synchronously from `pointerdown` (Req 45.10). */
  pointerDown(key: string): void {
    this.m?.feedback.pointerDown(key);
  }

  pointerEnd(): void {
    this.m?.feedback.pointerEnd();
  }

  setThemeMode(mode: ThemeMode): void {
    this.m?.theme.setMode(mode);
  }

  toggleTheme(): void {
    this.m?.theme.toggle();
  }

  setVibration(enabled: boolean): void {
    this.m?.feedback.setVibrationEnabled(enabled);
  }

  // --- Environment ------------------------------------------------------------------------------------------------

  /**
   * Going online: re-send the Outbox, restart Internet ticket delivery, and refresh the config (Req 18.4, 33.4).
   */
  private onOnlineChange(online: boolean): void {
    this.online = online;
    this.refresh();
    const m = this.m;
    if (!m || !online) return;
    void m.selector.resendOutbox().catch(() => undefined);
    if (this.sessionActive) m.receiver.startInternet();
    void this.refreshConfig();
  }

  /**
   * Fetches the configuration and applies it only when its version is newer (Req 13.10). The screen, the signed-in call
   * sign and the Active Ticket live in the modules, not in the config, so they are not touched (Req 13.11). A failed
   * fetch keeps the held configuration (Req 13.12). Overlapping calls run one after the other.
   */
  private refreshConfig(): Promise<void> {
    this.refreshing = this.refreshing.then(() => this.refreshConfigOnce());
    return this.refreshing;
  }

  private async refreshConfigOnce(): Promise<void> {
    if (this.disposed) return;
    const result = await refreshPublicConfig({
      fetch: (url) => this.deps.fetch(url),
      storage: this.deps.storage,
      timers: this.deps.timers,
      held: this.config,
    });
    if (this.disposed || result.kind !== "updated") return;
    this.config = result.config;
    this.m?.scheduler.refreshSettings();
    this.m?.theme.updateConfig(themeConfigOf(result.config.ui));
    this.refresh();
  }
  /** Page hidden: beaconing is `SUSPENDED`. Page visible: it resumes and the Wake Lock is re-acquired (Req 24.5, 24.8, 24.9). */
  private onVisibilityChange(visible: boolean): void {
    this.pageVisible = visible;
    const m = this.m;
    if (m && this.sessionActive) {
      if (visible) m.scheduler.pageVisible();
      else m.scheduler.pageHidden();
    }
    this.refresh();
  }

  // --- View model -------------------------------------------------------------------------------------------------

  private scheduleViewTick(): void {
    if (this.ageTimer !== null || this.disposed) return;
    this.ageTimer = this.deps.timers.setTimeout(() => {
      this.ageTimer = null;
      this.refresh();
      if (this.sessionActive) this.scheduleViewTick();
    }, VIEW_TICK_MS);
  }

  private cancelViewTick(): void {
    if (this.ageTimer !== null) this.deps.timers.clearTimeout(this.ageTimer);
    this.ageTimer = null;
  }

  private refresh(): void {
    if (this.disposed) return;
    const next = this.buildView();
    if (JSON.stringify(next) === JSON.stringify(this.view)) return;
    this.view = next;
    for (const l of [...this.listeners]) l();
  }

  private buildView(): DriverViewModel {
    const m = this.m;
    const cfg = this.config;
    const base = { ...EMPTY_VIEW, online: this.online, pageVisible: this.pageVisible };
    if (!m || !cfg) {
      return this.configError ? { ...base, phase: "CONFIG_ERROR", configError: this.configError } : base;
    }
    const callSign = m.session.getCallSign();
    const entry = callSign ? cfg.callSigns[callSign] : undefined;
    const codes = callSign ? buttonsForCallSign(cfg, callSign) : null;
    const buttons: StatusButtonView[] = (codes ?? []).map((code) => {
      const key = STATUS_KEY_BY_CODE.get(code) as TicketStatusLabelKey;
      return { code, key, label: statusLabelDisplay(key, cfg.ui) };
    });
    const geo = m.geo.snapshot();
    const feedback = m.feedback.getSnapshot();
    const themeSnap = m.theme.getSnapshot();
    const transmitting = this.sending || m.selector.statusTransmissionInProgress();
    const audioFault = this.audioFault || m.rx.rxState === "fault";
    const conf: Confirmation | null = feedback.confirmation;

    return {
      ...base,
      phase: audioFault ? "AUDIO_FAULT" : callSign ? "READY" : "SELECT_CALL_SIGN",
      callSign,
      callSignChoices: Object.entries(cfg.callSigns)
        .map(([name, c]) => ({ callSign: name, kind: c.kind, vehicleClass: c.vehicleClass }))
        .sort((a, b) => (a.callSign < b.callSign ? -1 : a.callSign > b.callSign ? 1 : 0)),
      callSignProvisioned: codes !== null,
      vehicle:
        entry && entry.kind
          ? {
              kind: entry.kind,
              nominalTons: entry.nominalTons,
              haulBounds: boundsFromTons(entry.minTons, entry.maxTons),
            }
          : null,
      buttons,
      statusTransmissionInProgress: transmitting,
      buttonsDisabled: transmitting || audioFault,
      currentStatus: buttons.find((b) => b.code === m.scheduler.snapshot().lastStatus) ?? null,
      pressedKey: feedback.pressedKey,
      transport: m.selector.transportIndicator,
      confirmation: conf
        ? { text: conf.text, statusLabel: conf.statusLabel, transport: conf.transport, sentAtLocal: conf.sentAtLocal }
        : null,
      lastSentAtLocal: feedback.lastSentAtMs === null ? null : formatLocalTime(feedback.lastSentAtMs),
      gps: { status: geo.status, fixAgeSec: geo.fixAgeSec },
      position: positionOf(m.geo.latestFix()),
      noGpsFixIndicator: this.lastStatusNoFix ? gpsNoFix() : null,
      beaconing: m.scheduler.snapshot().beaconing,
      wakeLockWarning: geo.wakeLockWarning ? wakeLockWarningMessage() : null,
      audioFault: audioFault ? audioFaultMessage() : null,
      audioUnavailable: callSign && !audioFault && (this.audioUnavailable || m.rx.rxState === "unavailable") ? audioUnavailableMessage() : null,
      rxOffBanner: callSign && m.rx.permissionDenied ? vhfReceiptOffMessage() : null,
      route: m.session.getRoute(),
      activeTicket: m.ticketRefs.activeTicket(),
      cancelNotice: m.ticketRefs.cancelNotice(),
      settings: {
        themeMode: themeSnap.mode,
        theme: themeSnap.theme,
        vibrationEnabled: m.feedback.vibrationEnabled,
      },
    };
  }

  // --- Shutdown ---------------------------------------------------------------------------------------------------

  /** Detaches every listener and timer. The controller is not reusable afterwards. */
  dispose(): void {
    this.disposed = true;
    this.cancelViewTick();
    for (const c of this.cleanups.splice(0)) c();
    const m = this.m;
    if (m) {
      m.scheduler.stop();
      m.receiver.stopInternet();
      m.feedback.dispose();
    }
    this.listeners.clear();
  }
}
