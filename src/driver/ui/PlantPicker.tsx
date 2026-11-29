"use client";
// Plant Picker (haul-cubic-yards Req 11.1-11.3, 11.5, 11.7, 13.1, 13.5). Opens when DUMPED AT HOPPER is tapped and the
// stored route has no Destination Plant, or its source is not a quarry. The frame is withheld until Confirm. Cancel
// closes the screen and changes nothing. The route is stored by the controller only after the frame was handed to the
// Transport Selector, so a failed send leaves it as it was.
//
// The choices are two groups of large toggle buttons, not Select menus. A Select list item is 32 px high, below the
// 64 px target of Req 11.7, and it hides the plant names behind a second tap. Six toggle buttons show every plant name
// at once, and each button is 64 px high. Plant and quarry names are the `sites` names of the runtime config.

import { useEffect, useId, useRef, useState } from "react";
import { plantPickerLabels } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { CallSign } from "../../ui/CallSign";
import { Icon } from "../../ui/icons/Icon";
import { ToggleGroup, type ToggleGroupOption } from "../../ui/primitives/ToggleGroup";
import type { DriverScreenProps } from "./screen-router";
import { useGhostTapGuard } from "./use-ghost-tap-guard";
import styles from "./PlantPicker.module.css";

export function PlantPicker({ controller, view, onClose }: DriverScreenProps) {
  const [defaults] = useState(() => controller.plantPickerDefaults());
  const [plant, setPlant] = useState<string | undefined>(
    defaults?.destination != null ? String(defaults.destination) : undefined,
  );
  const [quarry, setQuarry] = useState<string | undefined>(defaults?.source != null ? String(defaults.source) : undefined);
  const [errors, setErrors] = useState<string[]>([]);
  const [plantInvalid, setPlantInvalid] = useState(false);
  const [quarryInvalid, setQuarryInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  // A second activation before the first one has finished must not send a second frame (UI-49.1 double-tap).
  const sending = useRef(false);
  const plantLabelId = useId();
  const quarryLabelId = useId();
  const errorId = useId();
  const guard = useGhostTapGuard();

  useEffect(() => {
    if (!defaults) onClose();
  }, [defaults, onClose]);
  if (!defaults) return null;

  const optionOf = (code: number): ToggleGroupOption => ({
    value: String(code),
    label: defaults.names[code] ?? String(code),
  });
  const plantOptions = defaults.plants.map(optionOf);
  const quarryOptions = defaults.quarries.map(optionOf);

  const clearErrors = () => {
    setErrors([]);
    setPlantInvalid(false);
    setQuarryInvalid(false);
  };

  const ready = plant !== undefined && (!defaults.needsSource || quarry !== undefined);
  const dumpLabel = view.buttons.find((b) => b.key === "DUMPED_AT_HOPPER")?.label;
  const describedBy = errors.length > 0 ? errorId : undefined;

  const confirm = async () => {
    if (sending.current || !ready) return;
    sending.current = true;
    setBusy(true);
    clearErrors();
    const result = await controller.confirmPlantPicker({
      source: defaults.needsSource ? (quarry === undefined ? null : Number(quarry)) : defaults.source,
      destination: plant === undefined ? null : Number(plant),
    });
    sending.current = false;
    setBusy(false);
    if (result.kind === "sent") {
      onClose();
    } else if (result.kind === "invalid") {
      setErrors([result.destination, result.source].filter((m): m is string => !!m));
      setPlantInvalid(!!result.destination);
      setQuarryInvalid(!!result.source);
    } else if (result.kind === "failed") {
      setErrors([result.message]);
    }
  };

  return (
    <main className={styles.screen} data-screen="PlantPicker" {...guard}>
      <h1 tabIndex={-1} className={styles.title}>{plantPickerLabels.title}</h1>

      <p className={styles.context} data-part="context">
        <CallSign className={styles["call-sign"]}>{defaults.callSign}</CallSign>
        {dumpLabel ? <span className={styles.status}>{dumpLabel}</span> : null}
      </p>

      <div className={styles.choices} data-part="choices">
        {defaults.needsSource ? (
          <section className={styles.group} data-part="quarry" aria-labelledby={quarryLabelId}>
            <h2 id={quarryLabelId} className={styles.label}>{plantPickerLabels.quarries}</h2>
            <div className={styles.quarries}>
              <ToggleGroup
                options={quarryOptions}
                value={quarry}
                label={plantPickerLabels.quarries}
                invalid={quarryInvalid}
                describedBy={quarryInvalid ? describedBy : undefined}
                onValueChange={(v) => {
                  setQuarry(v);
                  clearErrors();
                }}
              />
            </div>
          </section>
        ) : null}
        <section className={styles.group} data-part="plant" aria-labelledby={plantLabelId}>
          <h2 id={plantLabelId} className={styles.label}>{plantPickerLabels.plants}</h2>
          <div className={styles.plants}>
            <ToggleGroup
              options={plantOptions}
              value={plant}
              label={plantPickerLabels.plants}
              invalid={plantInvalid}
              describedBy={plantInvalid ? describedBy : undefined}
              onValueChange={(v) => {
                setPlant(v);
                clearErrors();
              }}
            />
          </div>
        </section>
      </div>

      {errors.length > 0 ? (
        <div id={errorId} className={styles.errors} role="alert">
          {errors.map((m) => (
            <p key={m} className={styles.error}>
              <Icon id="severity-critical" size="sm" />
              <span>{m}</span>
            </p>
          ))}
        </div>
      ) : null}

      <Button
        variant="primary"
        className={styles.confirm}
        disabled={busy || !ready || view.buttonsDisabled}
        onClick={() => void confirm()}
      >
        {busy ? plantPickerLabels.confirming : plantPickerLabels.confirm}
      </Button>
      <Button className={styles.cancel} disabled={busy} onClick={onClose}>
        {plantPickerLabels.cancel}
      </Button>
    </main>
  );
}
