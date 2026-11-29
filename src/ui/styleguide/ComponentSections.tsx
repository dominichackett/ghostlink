"use client";

import { useState, type ReactNode } from "react";
import { SAMPLE_CONFIG } from "./sample-config";
import { GROUP_HEADINGS, STYLE_GUIDE_COPY as copy } from "../../copy/styleguide";
import { terms } from "../../copy/terms";
import { DELIVERY_STATES, LOAD_STATUSES, SEVERITIES } from "../../design/status";
import { DASHBOARD_THEMES, type ThemeName } from "../../design/tokens";
import { AlertArea } from "../alerts/AlertArea";
import type { AlertItem } from "../alerts/severity";
import { Button } from "../Button";
import { CallSign } from "../Code";
import { ConnectionIndicator } from "../ConnectionIndicator";
import { DataTable, type DataTableColumn } from "../DataTable";
import { Field } from "../Field";
import { IconButton } from "../icons/IconButton";
import { IndicatorStrip, type BeaconingValue } from "../IndicatorStrip";
import { Keypad } from "../Keypad";
import { SiteMarker } from "../map/SiteMarker";
import { TruckMarker } from "../map/TruckMarker";
import { siteMarkerViews, truckMarkerView } from "../map/marker-model";
import { MapControls } from "../map/MapControls";
import { NumberInput } from "../NumberInput";
import { Num } from "../Num";
import { Panel } from "../Panel";
import { Dialog, Menu, ScrollArea, Select, Switch, Tabs, Toggle, ToggleGroup, Tooltip } from "../primitives";
import { SeverityBadge } from "../SeverityBadge";
import { StatusBadge } from "../StatusBadge";
import { StatusButton } from "../StatusButton";
import { StatusLamp, type LampTone } from "../StatusLamp";
import { TextInput } from "../TextInput";
import { ThemeToggle } from "../ThemeToggle";
import { TicketCard } from "../TicketCard";
import { StateCell } from "./StateCell";
import styles from "./StyleGuide.module.css";

/** Fixed clock so the page renders the same text on every load, which the visual snapshots need. */
const NOW_MS = Date.UTC(2025, 0, 15, 18, 30, 0);
const UPDATED_MS = NOW_MS - 12_000;
const noop = () => undefined;

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className={styles.group}>
      <h3 className={styles.subheading}>{title}</h3>
      {note ? <p className={styles.note}>{note}</p> : null}
      {children}
    </div>
  );
}

function ButtonStates() {
  return (
    <Group title={GROUP_HEADINGS.buttons}>
      {(["primary", "secondary", "danger"] as const).map((variant) => {
        const name = variant.toUpperCase();
        return (
          <div key={variant} className={styles.states}>
            <StateCell state="idle" name={name}><Button variant={variant}>CONFIRM</Button></StateCell>
            <StateCell state="pressed" name={name}><Button variant={variant} data-pressed="true">CONFIRM</Button></StateCell>
            <StateCell state="focus" name={name} focus><Button variant={variant}>CONFIRM</Button></StateCell>
            <StateCell state="disabled" name={name}><Button variant={variant} disabled>CONFIRM</Button></StateCell>
          </div>
        );
      })}
      <div className={styles.states}>
        <StateCell state="idle" name="ICON"><IconButton icon="plus" label="Add" /></StateCell>
        <StateCell state="focus" name="ICON" focus><IconButton icon="plus" label="Add" /></StateCell>
        <StateCell state="disabled" name="ICON"><IconButton icon="plus" label="Add" disabled /></StateCell>
      </div>
    </Group>
  );
}

const LAMPS: readonly { tone: LampTone; label: string }[] = [
  { tone: "ok", label: "ONLINE" },
  { tone: "info", label: "VHF" },
  { tone: "warn", label: "PAUSED" },
  { tone: "bad", label: "NO FIX" },
  { tone: "off", label: "OFFLINE" },
];

function StatusSection() {
  return (
    <Group title={GROUP_HEADINGS.status}>
      <div className={styles.wrap}>
        {LOAD_STATUSES.map((s) => <StatusBadge key={s} status={s} />)}
      </div>
      <div className={styles.wrap}>
        {DELIVERY_STATES.map((s) => <StatusBadge key={s} status={s} size="lg" />)}
        <StatusBadge status="NO_CONTACT" size="lg" />
      </div>
      <div className={styles.wrap}>
        {SEVERITIES.map((s) => <SeverityBadge key={s} severity={s} />)}
      </div>
      <div className={styles.wrap}>
        {LAMPS.map((l) => <StatusLamp key={l.label} tone={l.tone} label={l.label} />)}
      </div>
      <div className={styles.states}>
        <StateCell state="idle" name="CONNECTION">
          <ConnectionIndicator online lastUpdateMs={UPDATED_MS} />
        </StateCell>
        <StateCell state="offline" name="CONNECTION">
          <ConnectionIndicator online={false} lastUpdateMs={UPDATED_MS} />
        </StateCell>
      </div>
    </Group>
  );
}

function InputStates() {
  return (
    <Group title={GROUP_HEADINGS.inputs}>
      <div className={styles.states}>
        <StateCell state="idle" sizeClass={styles["fixed-field"]}>
          <Field label="Call sign">{(c) => <TextInput {...c} defaultValue="DUMP-01" />}</Field>
        </StateCell>
        <StateCell state="focus" focus sizeClass={styles["fixed-field"]}>
          <Field label="Call sign">{(c) => <TextInput {...c} defaultValue="DUMP-01" />}</Field>
        </StateCell>
        <StateCell state="disabled" sizeClass={styles["fixed-field"]}>
          <Field label="Call sign">{(c) => <TextInput {...c} defaultValue="DUMP-01" disabled />}</Field>
        </StateCell>
        <StateCell state="error" sizeClass={styles["fixed-field"]}>
          <Field
            label="Haul volume"
            error="Haul volume 31.0 yd³ is above the 30.0 yd³ maximum. Enter 30.0 yd³ or less."
          >
            {(c) => <NumberInput {...c} unit="yd³" defaultValue="31.0" />}
          </Field>
        </StateCell>
      </div>
    </Group>
  );
}

function KeypadDemo() {
  const [value, setValue] = useState("18.5");
  return (
    <div className={styles["fixed-keypad"]}>
      <Num value={value || "0"} unit="yd³" />
      <Keypad value={value} onChange={setValue} label="Haul volume keypad" />
    </div>
  );
}

const BEACON_STATES: readonly BeaconingValue[] = ["ACTIVE", "PAUSED", "SUSPENDED", "STOPPED"];

function DriverSection() {
  return (
    <Group title={GROUP_HEADINGS.driver}>
      <div className={styles.states}>
        <StateCell state="idle" name="STATUS BUTTON" sizeClass={styles["fixed-status"]}>
          <StatusButton status="LOADED" onActivate={noop} />
        </StateCell>
        <StateCell state="pressed" name="STATUS BUTTON" sizeClass={styles["fixed-status"]}>
          <StatusButton status="LOADED" state="pressed" onActivate={noop} />
        </StateCell>
        <StateCell state="focus" name="STATUS BUTTON" focus sizeClass={styles["fixed-status"]}>
          <StatusButton status="LOADED" onActivate={noop} />
        </StateCell>
        <StateCell state="disabled" name="STATUS BUTTON" sizeClass={styles["fixed-status"]}>
          <StatusButton status="LOADED" state="disabled" onActivate={noop} />
        </StateCell>
        <StateCell state="idle" name="CONFIRMED" sizeClass={styles["fixed-status"]}>
          <StatusButton status="LOADED" state="confirmed" onActivate={noop} />
        </StateCell>
      </div>
      <div className={styles.states}>
        {LOAD_STATUSES.map((s) => (
          <figure key={s} className={`${styles.cell} ${styles["fixed-status"]}`}>
            <StatusButton status={s} onActivate={noop} />
          </figure>
        ))}
      </div>
      <div className={styles.states}>
        {BEACON_STATES.map((b) => (
          <StateCell key={b} state="idle" name={b}>
            <IndicatorStrip transport="VHF" gpsFixAgeS={12} beaconing={b} onTogglePause={noop} />
          </StateCell>
        ))}
        <StateCell state="error" name="NO FIX">
          <IndicatorStrip transport="INTERNET" gpsFixAgeS={null} beaconing="ACTIVE" />
        </StateCell>
      </div>
      <div className={styles.states}>
        <StateCell state="idle" name="TICKET CARD" sizeClass={styles["fixed-ticket"]}>
          <TicketCard ticketId={10482} revision={1} customer="Acme Builders" jobSite="Chaguanas" volumeTenths={60} onDirections={noop} />
        </StateCell>
        <StateCell state="idle" name="KEYPAD">
          <KeypadDemo />
        </StateCell>
        <StateCell state="idle" name="CALL SIGN">
          <CallSign>DUMP-01</CallSign>
        </StateCell>
      </div>
    </Group>
  );
}

const FLEET_ROWS = [
  { callSign: "DUMP-01", status: "En Route", tenths: 185, at: "14:30" },
  { callSign: "DUMP-02", status: "Loaded", tenths: 201, at: "14:12" },
  { callSign: "MIX-01", status: "Pour Started", tenths: 60, at: "13:58" },
];
const FLEET_COLUMNS: DataTableColumn<(typeof FLEET_ROWS)[number]>[] = [
  { id: "callSign", header: "CALL SIGN", kind: "code", value: (r) => r.callSign },
  { id: "status", header: "STATUS", kind: "text", value: (r) => r.status },
  { id: "tenths", header: "LOAD", kind: "number", value: (r) => r.tenths, render: (r) => <Num value={(r.tenths / 10).toFixed(1)} unit="yd³" /> },
  { id: "at", header: "UPDATED", kind: "time", value: (r) => r.at },
];

const ALERTS: AlertItem[] = [
  { id: "a1", type: "UNDELIVERED", createdMs: NOW_MS - 8 * 60_000, subject: "10482", detail: "Ticket 10482 is undelivered after 5 attempts.", status: "ACTIVE" },
  { id: "a2", type: "LOW_STOCK", createdMs: NOW_MS - 25 * 60_000, subject: "BLOCK_PLANT", detail: "Quartzite is below 100.0 yd³.", status: "ACTIVE" },
  { id: "a3", type: "NO_CONTACT", createdMs: NOW_MS - 70 * 60_000, subject: "DUMP-02", detail: "No beacon for 10 min.", status: "ACKNOWLEDGED", acknowledgedMs: NOW_MS - 60 * 60_000 },
];

function PanelSection() {
  const retry = <Button>RETRY</Button>;
  return (
    <Group title={GROUP_HEADINGS.panels}>
      <div className={styles.states}>
        <StateCell state="idle" name="READY" sizeClass={styles["fixed-panel"]}>
          <Panel panel="fleet" status="ready" lastUpdateMs={UPDATED_MS}><Num value="5" unit="trucks" /></Panel>
        </StateCell>
        <StateCell state="loading" sizeClass={styles["fixed-panel"]}>
          <Panel panel="fleet" status="loading" placeholderRows={3} />
        </StateCell>
        <StateCell state="empty" sizeClass={styles["fixed-panel"]}>
          <Panel panel="fleet" status="empty" />
        </StateCell>
        <StateCell state="error" sizeClass={styles["fixed-panel"]}>
          <Panel panel="fleet" status="error" retrySeconds={5} stateAction={retry} />
        </StateCell>
        <StateCell state="offline" name="WITH DATA" sizeClass={styles["fixed-panel"]}>
          <Panel panel="fleet" status="ready" offline lastUpdateMs={UPDATED_MS}><Num value="5" unit="trucks" /></Panel>
        </StateCell>
        <StateCell state="offline" name="NO DATA" sizeClass={styles["fixed-panel"]}>
          <Panel panel="fleet" status="offline" offline />
        </StateCell>
      </div>
    </Group>
  );
}

function AlertSection() {
  return (
    <Group title={GROUP_HEADINGS.alerts}>
      <div className={styles.states}>
        <StateCell state="idle" sizeClass={styles["fixed-alerts"]}>
          <AlertArea alerts={ALERTS} nowMs={NOW_MS} lastUpdateMs={UPDATED_MS} />
        </StateCell>
        <StateCell state="empty" sizeClass={styles["fixed-alerts"]}>
          <AlertArea alerts={[]} nowMs={NOW_MS} />
        </StateCell>
        <StateCell state="loading" sizeClass={styles["fixed-alerts"]}>
          <AlertArea alerts={[]} nowMs={NOW_MS} status="loading" />
        </StateCell>
        <StateCell state="error" sizeClass={styles["fixed-alerts"]}>
          <AlertArea alerts={[]} nowMs={NOW_MS} status="error" />
        </StateCell>
        <StateCell state="offline" sizeClass={styles["fixed-alerts"]}>
          <AlertArea alerts={ALERTS} nowMs={NOW_MS} offline lastUpdateMs={UPDATED_MS} />
        </StateCell>
      </div>
    </Group>
  );
}

function TableSection() {
  return (
    <Group title={GROUP_HEADINGS.table}>
      <div className={styles.states}>
        <StateCell state="idle" sizeClass={styles["fixed-table"]}>
          <DataTable
            label="Fleet"
            columns={FLEET_COLUMNS}
            rows={FLEET_ROWS}
            getRowId={(r) => r.callSign}
            selectedId="DUMP-02"
            initialVisibleRows={FLEET_ROWS.length}
          />
        </StateCell>
        <StateCell state="empty" sizeClass={styles["fixed-table"]}>
          <DataTable label="Fleet" columns={FLEET_COLUMNS} rows={[]} getRowId={(r) => r.callSign} />
        </StateCell>
      </div>
    </Group>
  );
}

const DEMO_TRUCKS = [
  { callSign: "DUMP-01", vehicleClass: "DUMP_TRUCK", status: "EN_ROUTE", headingDeg: 90, noContact: false },
  { callSign: "DUMP-02", vehicleClass: "DUMP_TRUCK", status: "LOADED", headingDeg: null, noContact: true },
  { callSign: "MIX-01", vehicleClass: "READY_MIX", status: "POUR_STARTED", headingDeg: 200, noContact: false },
] as const;

function MarkerSection() {
  const trucks = DEMO_TRUCKS.map((t) =>
    truckMarkerView(
      { ...t, lat: 10.6, lon: -61.4, positionAtMs: NOW_MS - 11 * 60_000 },
      SAMPLE_CONFIG.vehicleClasses,
    ),
  );
  const sites = siteMarkerViews(SAMPLE_CONFIG, [
    { ticketId: 10482, jobSite: "Chaguanas", siteLat: 10.5, siteLon: -61.4, ticketStatus: "SENT" },
  ]);
  const picked = (["quarry", "plant", "pour"] as const)
    .map((k) => sites.find((s) => s.kind === k))
    .filter((s): s is NonNullable<typeof s> => s !== undefined);
  return (
    <Group title={GROUP_HEADINGS.map} note={copy.dashboardOnly}>
      <div className={styles.markers} data-map="on">
        {trucks.map((v) => <div key={v.callSign} className={styles["marker-cell"]}><TruckMarker view={v} /></div>)}
        {picked.map((v) => <div key={v.key} className={styles["marker-cell"]}><SiteMarker view={v} /></div>)}
      </div>
      <div className={styles.states}>
        <StateCell state="idle" name="MAP CONTROLS">
          <div className={styles["map-frame"]} data-map-frame><MapControls onZoomIn={noop} onZoomOut={noop} onFitFleet={noop} /></div>
        </StateCell>
        <StateCell state="disabled" name="MAP CONTROLS">
          <div className={styles["map-frame"]} data-map-frame><MapControls onZoomIn={noop} onZoomOut={noop} onFitFleet={noop} canFit={false} /></div>
        </StateCell>
      </div>
    </Group>
  );
}

function PrimitiveSection({ theme }: { theme: ThemeName }) {
  const app = DASHBOARD_THEMES.includes(theme) ? "dashboard" : "driver";
  const [selected, setSelected] = useState<ThemeName>(theme);
  const [reason, setReason] = useState("b");
  return (
    <Group title={GROUP_HEADINGS.primitives} note={copy.overlayNote}>
      <div className={styles.states}>
        <StateCell state="idle" name="THEME TOGGLE">
          <ThemeToggle app={app} theme={selected} onThemeChange={setSelected} />
        </StateCell>
        <StateCell state="idle" name="TOGGLE">
          <Toggle label="Mute"><span>MUTE</span></Toggle>
        </StateCell>
        <StateCell state="pressed" name="TOGGLE">
          <Toggle label="Mute" defaultPressed><span>MUTE</span></Toggle>
        </StateCell>
        <StateCell state="disabled" name="TOGGLE">
          <Toggle label="Mute" disabled><span>MUTE</span></Toggle>
        </StateCell>
        <StateCell state="pressed" name="TOGGLE GROUP" wide>
          <ToggleGroup
            label="Return reason"
            options={[
              { value: "a", label: "Customer refused" },
              { value: "b", label: "Site not ready" },
              { value: "c", label: "Other" },
            ]}
            value={reason}
            onValueChange={setReason}
          />
        </StateCell>
        <StateCell state="idle" name="SWITCH">
          <Switch label="Sound" defaultChecked />
        </StateCell>
        <StateCell state="disabled" name="SWITCH">
          <Switch label="Sound" disabled />
        </StateCell>
        <StateCell state="idle" name="SELECT">
          <Select
            label="Vehicle class"
            defaultValue="DUMP_TRUCK"
            options={Object.keys(SAMPLE_CONFIG.vehicleClasses).map((v) => ({ value: v, label: v }))}
          />
        </StateCell>
        <StateCell state="disabled" name="SELECT">
          <Select label="Vehicle class" defaultValue="DUMP_TRUCK" options={[{ value: "DUMP_TRUCK", label: "DUMP_TRUCK" }]} disabled />
        </StateCell>
        <StateCell state="idle" name="MENU">
          <Menu
            trigger={<Button>ACTIONS</Button>}
            items={[{ id: "ack", label: "Acknowledge", onSelect: noop }, "separator", { id: "open", label: "Open", onSelect: noop, disabled: true }]}
          />
        </StateCell>
        <StateCell state="idle" name="DIALOG">
          <Dialog
            trigger={<Button>OPEN DIALOG</Button>}
            title="Correct haul volume"
            description="Enter the corrected haul volume for the haul entry."
            footer={<Button variant="primary">SAVE</Button>}
          >
            <Field label="Haul volume">{(c) => <NumberInput {...c} unit="yd³" defaultValue="18.5" />}</Field>
          </Dialog>
        </StateCell>
        <StateCell state="idle" name="TOOLTIP">
          <Tooltip content={`Open the ${terms.ticket}`}><Button>HOVER</Button></Tooltip>
        </StateCell>
      </div>
      <Tabs
        label="Style guide tabs"
        tabs={[
          { id: "one", label: "FRAMES", content: <span className={styles.note}>{GROUP_HEADINGS.primitives}</span> },
          { id: "two", label: "EVENTS", content: <span className={styles.note}>{GROUP_HEADINGS.alerts}</span> },
          { id: "three", label: "AUDIT", content: null, disabled: true },
        ]}
      />
      <div className={styles["fixed-field"]}>
        <ScrollArea>
          <p className={styles.note}>{copy.intro}</p>
        </ScrollArea>
      </div>
    </Group>
  );
}

/** Every custom component in each state, rendered inside the caller's `data-theme` wrapper (Req 50.10). */
export function ComponentSections({ theme }: { theme: ThemeName }) {
  const dashboard = DASHBOARD_THEMES.includes(theme);
  return (
    <div className={styles.group}>
      <h3 className={styles.subheading}>{copy.components}</h3>
      <ButtonStates />
      <StatusSection />
      <InputStates />
      <DriverSection />
      <PanelSection />
      <AlertSection />
      {dashboard ? <TableSection /> : null}
      {dashboard ? <MarkerSection /> : null}
      <PrimitiveSection theme={theme} />
    </div>
  );
}
