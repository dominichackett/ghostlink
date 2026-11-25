"use client";
// Route selector (Req 5.8). The route is the pair of Source and Destination codes carried by every frame. The last
// route is persisted by `SessionStore` through `controller.setRoute`, and it is applied as soon as both ends are set.

import { useState } from "react";
import { driverLabels, routeSummary } from "../../copy/terms";
import { formatCode } from "../../copy/format";
import { DestinationCode, SourceCode } from "../../protocol/types";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Dialog } from "../../ui/primitives/Dialog";
import { Select, type SelectOption } from "../../ui/primitives/Select";
import type { Route } from "../session-store";
import styles from "./RouteSelector.module.css";

function optionsOf(table: Record<string, number>): SelectOption[] {
  return Object.entries(table)
    .filter(([name]) => name !== "DOWNLINK")
    .map(([name, code]) => ({ value: String(code), label: formatCode(name) }));
}

const SOURCE_OPTIONS = optionsOf(SourceCode);
const DESTINATION_OPTIONS = optionsOf(DestinationCode);

function nameOf(options: SelectOption[], code: number): string {
  return options.find((o) => o.value === String(code))?.label ?? `0x${code.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** `TAPANA_QTZ > CONCRETE_PLANT_1`, or the unset label. */
export function routeText(route: Route | null): string {
  if (!route) return driverLabels.routeUnset;
  return routeSummary(nameOf(SOURCE_OPTIONS, route.source), nameOf(DESTINATION_OPTIONS, route.destination));
}

export interface RouteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  route: Route | null;
  onChange: (route: Route) => void;
  /** The control that opened the dialog. It has no Radix trigger, so focus is returned to it explicitly. */
  returnFocusTo?: { current: HTMLElement | null };
}

export function RouteDialog({ open, onOpenChange, route, onChange, returnFocusTo }: RouteDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={driverLabels.routeTitle}
      closeLabel={driverLabels.routeClose}
      returnFocusTo={returnFocusTo}
    >
      <RouteForm route={route} onChange={onChange} onDone={() => onOpenChange(false)} />
    </Dialog>
  );
}

function RouteForm({ route, onChange, onDone }: { route: Route | null; onChange: (r: Route) => void; onDone: () => void }) {
  const [source, setSource] = useState<string | undefined>(route ? String(route.source) : undefined);
  const [destination, setDestination] = useState<string | undefined>(route ? String(route.destination) : undefined);

  const apply = (s: string | undefined, d: string | undefined) => {
    if (s !== undefined && d !== undefined) onChange({ source: Number(s), destination: Number(d) });
  };

  return (
    <div className={styles.form}>
      <Field label={driverLabels.routeFrom}>
        {(control) => (
          <Select
            {...{ id: control.id, describedBy: control["aria-describedby"] }}
            options={SOURCE_OPTIONS}
            value={source}
            label={driverLabels.routeFrom}
            onValueChange={(v) => {
              setSource(v);
              apply(v, destination);
            }}
          />
        )}
      </Field>
      <Field label={driverLabels.routeTo}>
        {(control) => (
          <Select
            {...{ id: control.id, describedBy: control["aria-describedby"] }}
            options={DESTINATION_OPTIONS}
            value={destination}
            label={driverLabels.routeTo}
            onValueChange={(v) => {
              setDestination(v);
              apply(source, v);
            }}
          />
        )}
      </Field>
      <Button variant="primary" className={styles.done} onClick={onDone}>
        {driverLabels.routeDone}
      </Button>
    </div>
  );
}
