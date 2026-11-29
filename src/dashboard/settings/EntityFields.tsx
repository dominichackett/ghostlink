"use client";
// The inputs of one entity, drawn from its field descriptors (ghostlink-admin-maps Req 7.6, 7.7, 7.10, design "parts.ts").
// `EntityDialog` (one entry of a table) and `SingletonForm` (one block, or one block per fixed entity) share it, so a unit,
// a range hint and an error message look the same in every part. A number has its unit beside it and a range hint under it;
// an error names the field and carries an icon and text. The field in error that takes focus reads its message as its
// description and is not also a live alert, as in `TicketForm` (UI-49.1).
import { PART_COPY } from "../../copy/settings-parts";
import { formLabels } from "../../copy/settings-forms";
import { Field } from "../../ui/Field";
import { NumberInput } from "../../ui/NumberInput";
import { Select } from "../../ui/primitives/Select";
import { Switch } from "../../ui/primitives/Switch";
import { TextInput } from "../../ui/TextInput";
import { fieldLabel, rangeText, resolveUnit, type ClassKinds, type FieldDescriptor, type PartId } from "./parts";
import type { Draft, FieldErrorMap } from "./entity-model";
import { UNIT_SPECS, unitSymbol } from "./units";
import styles from "./SettingsFields.module.css";

export interface EntityFieldsProps {
  part: PartId;
  fields: readonly FieldDescriptor[];
  draft: Draft;
  errors?: FieldErrorMap;
  onChange: (key: string, value: string) => void;
  /** Options of a select that the descriptor leaves to the live configuration (the vehicle class of a call sign). */
  selectOptions?: Readonly<Record<string, readonly string[]>>;
  /** Replaces the label of a field, for a form that has one field per fixed entity. */
  labelFor?: (field: FieldDescriptor) => string;
  /** The field that takes focus on an error: its message is its description, so it is not a live alert. */
  focusField?: string;
  /** Kind of each vehicle class, so a call sign nominal field shows the unit of its class (haul-cubic-yards Req 8.10). */
  classKinds?: ClassKinds;
  /** Prefix of the `name` attributes, for a form with several entities. */
  scope?: string;
  disabled?: boolean;
  /** Draw the fields with no grid of their own, for a form that lays out several entities in one grid. */
  bare?: boolean;
}

/** Hint of a field: its meaning, then the allowed range in its unit (Req 7.10). */
export function hintOf(part: PartId, field: FieldDescriptor): string | undefined {
  const own = PART_COPY[part].fields[field.key]?.hint;
  const range = rangeText(field);
  const parts = [own, range ? `Allowed: ${range}.` : undefined].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function EntityFields({
  part, fields, draft, errors = {}, onChange, selectOptions = {}, classKinds, labelFor, focusField, scope = "", disabled = false, bare = false,
}: EntityFieldsProps) {
  const content = (
    <>
      {fields.map((descriptor) => {
        const f = resolveUnit(descriptor, draft, classKinds);
        const label = labelFor ? labelFor(f) : fieldLabel(part, f.key);
        const error = errors[f.key];
        const live = f.key !== focusField;
        const value = draft[f.key] ?? "";
        const name = `${scope}${f.key}`;
        const hint = hintOf(part, f);
        if (f.readOnly) {
          return (
            <Field key={f.key} label={label} hint={hint}>
              {(c) => <TextInput {...c} name={name} value={value} readOnly aria-readonly="true" />}
            </Field>
          );
        }
        switch (f.input) {
          case "boolean":
            return (
              <Field key={f.key} label={label} hint={hint} error={error} errorLive={live}>
                {(c) => (
                  <Switch
                    id={c.id}
                    checked={value === "true"}
                    onCheckedChange={(on) => onChange(f.key, on ? "true" : "false")}
                    disabled={disabled}
                    label={label}
                    onText={formLabels.on}
                    offText={formLabels.off}
                  />
                )}
              </Field>
            );
          case "select": {
            const options = (f.options ?? selectOptions[f.key] ?? []).map((v) => ({ value: v, label: v }));
            return (
              <Field key={f.key} label={label} hint={hint} error={error} errorLive={live}>
                {(c) => (
                  <Select
                    id={c.id}
                    options={options}
                    value={value}
                    onValueChange={(v) => onChange(f.key, v)}
                    invalid={c["aria-invalid"] === true}
                    describedBy={c["aria-describedby"]}
                    disabled={disabled}
                    emptyText="Choose"
                  />
                )}
              </Field>
            );
          }
          case "number": {
            const unit = f.unit ? unitSymbol(f.unit) : "";
            return (
              <Field key={f.key} label={label} hint={hint} error={error} errorLive={live}>
                {(c) => (
                  <NumberInput
                    {...c}
                    name={name}
                    unit={unit || undefined}
                    decimals={f.unit ? UNIT_SPECS[f.unit].decimals : 0}
                    min={f.min}
                    max={f.max}
                    value={value}
                    onChange={(e) => onChange(f.key, e.target.value)}
                    disabled={disabled}
                  />
                )}
              </Field>
            );
          }
          default:
            return (
              <Field key={f.key} label={label} hint={hint} error={error} errorLive={live}>
                {(c) => (
                  <TextInput
                    {...c}
                    name={name}
                    value={value}
                    onChange={(e) => onChange(f.key, e.target.value)}
                    disabled={disabled}
                    autoComplete="off"
                    spellCheck={false}
                  />
                )}
              </Field>
            );
        }
      })}
    </>
  );
  return bare ? content : <div className={styles.grid} data-part="fields">{content}</div>;
}
