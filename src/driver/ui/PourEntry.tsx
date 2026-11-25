"use client";
// Pour Complete Entry Screen (task 18.5; Req 5.13, 35.1-35.18, 43.4, 45.1, 45.2, 45.8, 45.14, 48.4, 48.6, 49.3, 49.7).
// Opens only for a ready-mix driver's POUR_COMPLETE, from Main, the status dock and the ALL STATUSES sheet. The frame is
// withheld until Confirm. The controller supplies the target ticket and the prefill (the persisted entry or the ticket
// volume), validates with `validatePourEntry` and sends. Beacons keep running because the scheduler does not depend on
// this screen. Portrait stacks the title, the two volumes and the reasons, then the keypad beside the signee name and the
// buttons. Landscape puts the volumes on the left, the reasons and the signee name in the middle and the keypad on the right.

import { useEffect, useId, useState } from "react";
import { formatQuantity } from "../../copy/format";
import { pourLabels, pourVolumeName } from "../../copy/terms";
import { defaultReturned, effectiveReasonCode, shownReturned, type PourEntryError } from "../pour-validation";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { entryToTenths } from "../../ui/keypad-input";
import { Keypad } from "../../ui/Keypad";
import { Num } from "../../ui/Num";
import { ToggleGroup } from "../../ui/primitives/ToggleGroup";
import { TextInput } from "../../ui/TextInput";
import type { DriverScreenProps } from "./screen-router";
import { useGhostTapGuard } from "./use-ghost-tap-guard";
import styles from "./PourEntry.module.css";

/** Shows each quantity in a message (`6.0 m³`) in the tabular monospace face (Req 43.4). */
function withNumerals(message: string) {
  return message.split(/(\d+(?:\.\d+)?[\s\u00A0]m³)/).map((part, i) => {
    const m = /^(\d+(?:\.\d+)?)[\s\u00A0]m³$/.exec(part);
    return m ? <Num key={i} value={m[1]} unit="m³" /> : part;
  });
}

/** Tenths to the keypad entry string: 60 is `6.0`. */
const tenthsToEntry = (tenths: number) => `${Math.floor(tenths / 10)}.${tenths % 10}`;

type Target = "poured" | "returned";

export function PourEntry({ controller, onClose }: DriverScreenProps) {
  const [d] = useState(() => controller.pourEntryDefaults());
  const [pouredEntry, setPouredEntry] = useState(() => (d ? tenthsToEntry(d.prefill.pouredTenths) : ""));
  const [returnedEntry, setReturnedEntry] = useState(() => (d ? tenthsToEntry(d.prefill.returnedTenths) : ""));
  // The prefill is replaced by the first key press, so a changed volume needs no backspacing.
  const [pouredPrefilled, setPouredPrefilled] = useState(true);
  const [returnedPrefilled, setReturnedPrefilled] = useState(true);
  // A persisted Volume Returned that differs from the ticket minus the Volume Poured counts as overridden (Req 35.14).
  const [overridden, setOverridden] = useState(
    () => !!d && d.prefill.persisted && d.prefill.returnedTenths !== defaultReturned(d.ticketTenths, d.prefill.pouredTenths),
  );
  const [target, setTarget] = useState<Target>("poured");
  const [reason, setReason] = useState<number | null>(() =>
    d && d.prefill.reasonCode !== 0 ? d.prefill.reasonCode : null,
  );
  const [signee, setSignee] = useState(() => d?.prefill.signee ?? "");
  const [error, setError] = useState<{ code: PourEntryError | null; message: string; valuesLine?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pouredStateId = useId();
  const stateId = useId();
  const errorId = useId();
  const guard = useGhostTapGuard();

  useEffect(() => {
    if (!d) onClose();
  }, [d, onClose]);
  if (!d) return null;

  const pouredTenths = entryToTenths(pouredEntry) ?? 0;
  // Follows the Volume Poured until the driver overrides it (Req 35.5). Computed in the render, so it is current at once.
  const returnedTenths = shownReturned(d.ticketTenths, pouredTenths, { active: overridden, tenths: entryToTenths(returnedEntry) });
  const showReasons = returnedTenths > 0;
  const volumeInvalid = error?.code === "VOLUME" || error?.code === "TOTAL";

  const clearError = () => setError(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    clearError();
    const result = await controller.confirmPourEntry({
      pouredTenths,
      returnedTenths,
      reasonCode: effectiveReasonCode(returnedTenths, reason),
      signee,
    });
    setBusy(false);
    if (result.kind === "sent") onClose();
    else if (result.kind === "invalid") setError({ code: result.error, message: result.message, valuesLine: result.valuesLine });
    else if (result.kind === "failed") setError({ code: null, message: result.message });
  };

  const selectReturned = () => {
    if (!overridden) {
      // Overriding keeps the value shown now and lets the keypad replace it (Req 35.6).
      setReturnedEntry(tenthsToEntry(returnedTenths));
      setReturnedPrefilled(true);
      setOverridden(true);
    }
    setTarget("returned");
    clearError();
  };

  const keypadEntry = target === "poured" ? (pouredPrefilled ? "" : pouredEntry) : returnedPrefilled ? "" : returnedEntry;
  const describedBy = error ? errorId : undefined;
  const disabled = busy;

  return (
    <main className={styles.screen} data-screen="PourEntry" {...guard}>
      <header className={styles.head} data-part="head">
        <h1 tabIndex={-1} className={styles.title}>{pourLabels.title}</h1>
        <p className={styles.context} data-part="context">
          <span className={styles["context-label"]}>{pourLabels.ticketVolume}</span>
          <Num className={styles["context-value"]} value={tenthsToEntry(d.ticketTenths)} unit="m³" />
        </p>
      </header>

      <div className={styles.values} data-part="values" data-editing={target}>
        <button
          type="button"
          className={styles.row}
          aria-label={pourVolumeName(pourLabels.volumePouredName, formatQuantity(pouredTenths, "m³"))}
          aria-pressed={target === "poured"}
          aria-describedby={[volumeInvalid ? describedBy : null, pouredStateId].filter(Boolean).join(" ")}
          data-target={target === "poured"}
          data-invalid={volumeInvalid}
          data-severity={volumeInvalid ? "critical" : undefined}
          onClick={() => {
            setTarget("poured");
            clearError();
          }}
        >
          <span className={styles["row-label"]}>{pourLabels.volumePoured}</span>
          <span className={styles["row-line"]}>
            <output className={styles.entry} aria-live="polite" data-prefilled={pouredPrefilled}>
              <Num value={pouredEntry === "" ? "0.0" : pouredEntry} unit="m³" />
            </output>
            <span id={pouredStateId} className={styles["row-state"]}>
              {target === "poured" ? <Icon id="check" size="sm" /> : null}
              {target === "poured" ? pourLabels.editing : pourLabels.edit}
            </span>
          </span>
        </button>

        <button
          type="button"
          className={styles.row}
          aria-label={pourVolumeName(pourLabels.volumeReturnedName, formatQuantity(returnedTenths, "m³"))}
          aria-pressed={target === "returned"}
          aria-describedby={[volumeInvalid ? describedBy : null, stateId].filter(Boolean).join(" ")}
          data-target={target === "returned"}
          data-overridden={overridden}
          data-invalid={volumeInvalid}
          data-severity={volumeInvalid ? "critical" : undefined}
          onClick={selectReturned}
        >
          <span className={styles["row-label"]}>{pourLabels.volumeReturned}</span>
          <span className={styles["row-line"]}>
            <output className={styles.entry} aria-live="polite">
              <Num value={overridden ? (returnedEntry === "" ? "0.0" : returnedEntry) : tenthsToEntry(returnedTenths)} unit="m³" />
            </output>
            <span id={stateId} className={styles["row-state"]}>
              {target === "returned" ? <Icon id="check" size="sm" /> : null}
              {!overridden ? pourLabels.override : target === "returned" ? pourLabels.editing : pourLabels.edit}
            </span>
          </span>
        </button>
      </div>

      {showReasons ? (
        <ToggleGroup
          className={styles.reasons}
          label={pourLabels.returnReason}
          options={d.reasons.map((r) => ({ value: String(r.code), label: r.label }))}
          value={reason === null ? undefined : String(reason)}
          invalid={error?.code === "REASON"}
          describedBy={error?.code === "REASON" ? describedBy : undefined}
          onValueChange={(v) => {
            setReason(Number(v));
            clearError();
          }}
        />
      ) : null}
      {error ? (
        <p id={errorId} className={styles.error} role="alert" data-code={error.code ?? "FAILED"}>
          <Icon id="severity-critical" size="sm" />
          <span className={styles["error-text"]}>
            <span data-part="error-message">{withNumerals(error.message)}</span>
            {error.valuesLine ? (
              <span className={styles["error-values"]} data-part="error-values">{withNumerals(error.valuesLine)}</span>
            ) : null}
          </span>
        </p>
      ) : null}

      <div className={styles.body}>
        <Keypad
          className={styles.keypad}
          label={target === "poured" ? pourLabels.keypadPoured : pourLabels.keypadReturned}
          value={keypadEntry}
          onChange={(next) => {
            if (target === "poured") {
              setPouredPrefilled(false);
              setPouredEntry(next);
            } else {
              setReturnedPrefilled(false);
              setReturnedEntry(next);
            }
            clearError();
          }}
        />

        <div className={styles.signee}>
          <Field label={pourLabels.signee}>
            {(control) => (
              <TextInput
                id={control.id}
                value={signee}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={error?.code === "SIGNEE" ? true : undefined}
                aria-describedby={error?.code === "SIGNEE" ? describedBy : undefined}
                onChange={(e) => {
                  setSignee(e.target.value);
                  clearError();
                }}
              />
            )}
          </Field>
        </div>

        <Button className={styles.cancel} disabled={busy} onClick={onClose}>
          {pourLabels.cancel}
        </Button>
        <Button variant="primary" className={styles.confirm} disabled={disabled} onClick={() => void confirm()}>
          {busy ? pourLabels.confirming : pourLabels.confirm}
        </Button>
      </div>
    </main>
  );
}
