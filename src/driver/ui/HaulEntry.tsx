"use client";
// Haul Entry Screen (task 18.2; Req 5.10, 29.1-29.15, 43.4, 45.1, 45.2, 45.8, 45.14, 48.4, 48.6, 49.3, 49.7;
// haul-cubic-yards Req 1.1, 1.4, 3.2, 3.6, 3.9, 13.1).
// Opens only for a dump truck's LOADED. The LOADED frame is withheld until Confirm. Values come from the controller:
// the last haul volume for the call sign, else the nominal load, and the source of the stored route. Beacons keep running
// because the scheduler does not depend on this screen. Portrait stacks the parts; landscape puts the context on the
// left, the values in the middle and the keypad on the right.

import { useEffect, useId, useState } from "react";
import { haulLabels, materialNames } from "../../copy/terms";
import { SourceCode } from "../../protocol/types";
import { Button } from "../../ui/Button";
import { CallSign } from "../../ui/CallSign";
import { Code } from "../../ui/Code";
import { Field } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { entryToTenths } from "../../ui/keypad-input";
import { Keypad } from "../../ui/Keypad";
import { Num } from "../../ui/Num";
import { Select, type SelectOption } from "../../ui/primitives/Select";
import { TextInput } from "../../ui/TextInput";
import type { DriverScreenProps } from "./screen-router";
import { useGhostTapGuard } from "./use-ghost-tap-guard";
import styles from "./HaulEntry.module.css";

const SOURCES = [
  { name: "TAPANA_QTZ", code: SourceCode.TAPANA_QTZ, material: materialNames.TAPANA_QTZ },
  { name: "MARACAS_LMS", code: SourceCode.MARACAS_LMS, material: materialNames.MARACAS_LMS },
] as const;

const SOURCE_OPTIONS: SelectOption[] = SOURCES.map((s) => ({ value: String(s.code), label: s.material }));

/** Shows each quantity in a message (`99.9 yd³`) in the tabular monospace face (Req 43.4). */
function withNumerals(message: string) {
  return message.split(/(\d+(?:\.\d+)?[\s\u00A0]yd³)/).map((part, i) => {
    const m = /^(\d+(?:\.\d+)?)[\s\u00A0]yd³$/.exec(part);
    return m ? <Num key={i} value={m[1]} unit="yd³" /> : part;
  });
}

/** Tenths to the keypad entry string: 185 is `18.5`. */
const tenthsToEntry = (tenths: number) => `${Math.floor(tenths / 10)}.${tenths % 10}`;

export function HaulEntry({ controller, view, onClose }: DriverScreenProps) {
  const [defaults] = useState(() => controller.haulEntryDefaults());
  const [entry, setEntry] = useState(() => (defaults?.tenths != null ? tenthsToEntry(defaults.tenths) : ""));
  // The prefill is replaced by the first key press, so a changed weight needs no backspacing (Req 29.3, 29.6).
  const [prefilled, setPrefilled] = useState(defaults?.tenths != null);
  const [source, setSource] = useState<string | undefined>(defaults?.source != null ? String(defaults.source) : undefined);
  const [loadTicket, setLoadTicket] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [volumeInvalid, setVolumeInvalid] = useState(false);
  const [ticketInvalid, setTicketInvalid] = useState(false);
  const [sourceInvalid, setSourceInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const labelId = useId();
  const errorId = useId();
  const guard = useGhostTapGuard();

  useEffect(() => {
    if (!defaults) onClose();
  }, [defaults, onClose]);
  if (!defaults) return null;

  const clearErrors = () => {
    setErrors([]);
    setVolumeInvalid(false);
    setTicketInvalid(false);
    setSourceInvalid(false);
  };

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    clearErrors();
    const result = await controller.confirmHaulEntry({
      tenths: entryToTenths(entry),
      loadTicket,
      source: source === undefined ? null : Number(source),
    });
    setBusy(false);
    if (result.kind === "sent") {
      onClose();
    } else if (result.kind === "invalid") {
      setErrors([result.volume, result.loadTicket, result.source].filter((m): m is string => !!m));
      setVolumeInvalid(!!result.volume);
      setTicketInvalid(!!result.loadTicket);
      setSourceInvalid(!!result.source);
    } else if (result.kind === "failed") {
      setErrors([result.message]);
    }
  };

  const chosen = SOURCES.find((s) => String(s.code) === source);
  const describedBy = errors.length > 0 ? errorId : undefined;
  const disabled = busy || view.buttonsDisabled;

  return (
    <main className={styles.screen} data-screen="HaulEntry" {...guard}>
      <h1 tabIndex={-1} className={styles.title}>{haulLabels.title}</h1>

      <p className={styles.context} data-part="context">
        <CallSign className={styles["call-sign"]}>{defaults.callSign}</CallSign>
        {chosen ? (
          <>
            <Code className={styles.code}>{chosen.name}</Code>
            <span className={styles.material}>{chosen.material}</span>
          </>
        ) : null}
      </p>

      <div className={styles.value} data-part="value">
        <div className={styles["value-row"]}>
          <span id={labelId} className={styles["value-label"]}>{haulLabels.haulVolume}</span>
          <output
            className={styles.entry}
            aria-labelledby={labelId}
            aria-live="polite"
            aria-describedby={volumeInvalid ? describedBy : undefined}
            aria-invalid={volumeInvalid || undefined}
            data-invalid={volumeInvalid}
            data-prefilled={prefilled}
          >
            <Num value={entry === "" ? "0.0" : entry} unit="yd³" />
          </output>
        </div>
        {errors.length > 0 ? (
          <div id={errorId} className={styles.errors} role="alert">
            {errors.map((m) => (
              <p key={m} className={styles.error}>
                <Icon id="severity-critical" size="sm" />
                <span>{withNumerals(m)}</span>
              </p>
            ))}
          </div>
        ) : null}
      </div>

      <div className={styles.source}>
        <Field label={haulLabels.source}>
          {(control) => (
            <Select
              id={control.id}
              options={SOURCE_OPTIONS}
              value={source}
              label={haulLabels.source}
              invalid={sourceInvalid}
              describedBy={sourceInvalid ? describedBy : undefined}
              onValueChange={(v) => {
                setSource(v);
                clearErrors();
              }}
            />
          )}
        </Field>
      </div>

      <div className={styles.ticket}>
        <Field label={haulLabels.loadTicket} hint={haulLabels.loadTicketHint}>
          {(control) => (
            <TextInput
              id={control.id}
              value={loadTicket}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              aria-invalid={ticketInvalid || undefined}
              aria-describedby={ticketInvalid ? describedBy : undefined}
              onChange={(e) => {
                setLoadTicket(e.target.value);
                clearErrors();
              }}
            />
          )}
        </Field>
      </div>

      <Keypad
        className={styles.keypad}
        label={haulLabels.keypad}
        value={prefilled ? "" : entry}
        onChange={(next) => {
          setPrefilled(false);
          setEntry(next);
          clearErrors();
        }}
      />

      <Button variant="primary" className={styles.confirm} disabled={disabled} onClick={() => void confirm()}>
        {busy ? haulLabels.confirming : haulLabels.confirm}
      </Button>
      <Button className={styles.cancel} disabled={busy} onClick={onClose}>
        {haulLabels.cancel}
      </Button>
    </main>
  );
}
