"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ticketFormLabels as L } from "../../copy/terms";
import { PLANT_CODES } from "../../protocol/plant-codes";
import type { Wire } from "../../server/sync/messages";
import { Button } from "../../ui/Button";
import { Field, firstInvalid } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { NumberInput } from "../../ui/NumberInput";
import { Dialog } from "../../ui/primitives/Dialog";
import { Select, type SelectOption } from "../../ui/primitives/Select";
import { TextInput } from "../../ui/TextInput";
import type { TicketApi } from "./api";
import { readyMixCallSigns, type TicketConfigLoad } from "./ticket-config";
import {
  emptyFormValues, FORM_FIELD_ORDER, updateBody, validateTicketForm, valuesFromRow,
  type TicketFormErrors, type TicketFormValues,
} from "./ticket-form-model";
import type { TicketListRow } from "./ticket-model";
import styles from "./TicketForm.module.css";

/** Select value for "no plant", because a Select item cannot have an empty value. */
const NO_PLANT = "NONE";

const PLANT_OPTIONS: readonly SelectOption[] = [
  { value: NO_PLANT, label: L.batchingPlantNone },
  ...PLANT_CODES.map((c) => ({ value: c, label: c })),
];

export interface TicketFormBodyProps {
  /** The ticket to edit, or null to create one. */
  editing: TicketListRow | null;
  config: TicketConfigLoad;
  onRetryConfig?: () => void;
  api: TicketApi;
  /** Time the form opened, UTC ms. It fills the batch time of a new ticket. */
  nowMs: number;
  /** Called with the stored ticket the server returned. The caller closes the dialog. */
  onSaved: (ticket: Wire) => void;
  onClose: () => void;
}

/**
 * Body of the dialog: every Req 31.1 field, validated with the Ticket Service's own rules before the request goes out
 * (Req 31.2). The first failing rule is shown on its field and takes focus. A rejection from the server shows on the
 * field it names.
 */
export function TicketFormBody({ editing, config, onRetryConfig, api, nowMs, onSaved, onClose }: TicketFormBodyProps) {
  const [values, setValues] = useState<TicketFormValues>(() => (editing ? valuesFromRow(editing) : emptyFormValues(nowMs)));
  const [errors, setErrors] = useState<TicketFormErrors>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  // The first field in error takes focus, so a keyboard user lands on the message (Req 49.2).
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const text = (key: keyof TicketFormValues) => ({
    value: values[key],
    onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value })),
  });
  // The field that takes focus reads its error as its description, so its error is not also a live alert. NVDA read it
  // twice before (UI-49.1, Req 49).
  const focused = firstInvalid(FORM_FIELD_ORDER, errors);
  const live = (field: (typeof FORM_FIELD_ORDER)[number]) => field !== focused;

  if (config.status === "loading") return <p className={styles.note} role="status">{L.configLoading}</p>;
  if (config.status === "error") {
    return (
      <div className={styles.form}>
        <p className={styles.general} role="alert"><Icon id="severity-critical" size="sm" /><span>{L.configError}</span></p>
        <div className={styles.actions}>
          <Button onClick={onClose}>{L.close}</Button>
          {onRetryConfig ? <Button variant="primary" onClick={onRetryConfig}>{L.retryConfig}</Button> : null}
        </div>
      </div>
    );
  }

  const callSigns = readyMixCallSigns(config.config);
  const callSignOptions: SelectOption[] = callSigns.map((c) => ({ value: c, label: c }));
  // An edited ticket keeps its call sign in the list even when the configuration no longer provisions it.
  if (values.callSign && !callSigns.includes(values.callSign)) callSignOptions.push({ value: values.callSign, label: values.callSign });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const checked = validateTicketForm(values, config.config, editing !== null, editing ?? undefined);
    if (!checked.ok) {
      setGeneral(null);
      setErrors({ [checked.field]: checked.message });
      return;
    }
    setErrors({});
    setGeneral(null);
    setBusy(true);
    const res = editing
      ? await api.updateTicket(editing.ticketId, updateBody(checked.input))
      : await api.createTicket(checked.input);
    setBusy(false);
    if (res.ok) {
      onSaved(res.body);
      return;
    }
    const field = FORM_FIELD_ORDER.find((f) => f === res.field);
    if (field) setErrors({ [field]: res.message });
    else setGeneral(res.message);
  };

  return (
    <form ref={formRef} className={styles.form} onSubmit={submit} noValidate>
      {callSigns.length === 0 ? (
        <p className={styles.general} role="alert"><Icon id="severity-critical" size="sm" /><span>{L.noReadyMix}</span></p>
      ) : null}
      <div className={styles.grid}>
        <Field label={L.ticketId} hint={editing ? undefined : L.ticketIdHint} error={errors.ticketId} errorLive={live("ticketId")}>
          {(c) => <NumberInput {...c} name="ticketId" decimals={0} disabled={editing !== null} {...text("ticketId")} />}
        </Field>
        <Field label={L.callSign} error={errors.callSign} errorLive={live("callSign")}>
          {(c) => (
            <Select
              id={c.id}
              describedBy={c["aria-describedby"]}
              invalid={c["aria-invalid"] === true}
              options={callSignOptions}
              value={values.callSign}
              onValueChange={(v) => setValues((s) => ({ ...s, callSign: v }))}
            />
          )}
        </Field>
        <Field label={L.customer} error={errors.customer} errorLive={live("customer")}>
          {(c) => <TextInput {...c} name="customer" autoComplete="off" {...text("customer")} />}
        </Field>
        <Field label={L.jobSite} error={errors.jobSite} errorLive={live("jobSite")}>
          {(c) => <TextInput {...c} name="jobSite" autoComplete="off" {...text("jobSite")} />}
        </Field>
        <Field label={L.siteLat} error={errors.siteLat} errorLive={live("siteLat")}>
          {(c) => <NumberInput {...c} name="siteLat" unit="deg" decimals={6} {...text("siteLat")} />}
        </Field>
        <Field label={L.siteLon} error={errors.siteLon} errorLive={live("siteLon")}>
          {(c) => <NumberInput {...c} name="siteLon" unit="deg" decimals={6} {...text("siteLon")} />}
        </Field>
        <Field label={L.mixDesign} error={errors.mixDesign} errorLive={live("mixDesign")}>
          {(c) => <TextInput {...c} name="mixDesign" autoComplete="off" {...text("mixDesign")} />}
        </Field>
        <Field label={L.volume} error={errors.volumeM3} errorLive={live("volumeM3")}>
          {(c) => <NumberInput {...c} name="volume" unit="m³" decimals={1} {...text("volume")} />}
        </Field>
        <Field label={L.batchTime} hint={L.batchTimeHint} error={errors.batchTime} errorLive={live("batchTime")}>
          {(c) => <TextInput {...c} name="batchTime" autoComplete="off" {...text("batchTime")} />}
        </Field>
        <Field label={L.batchingPlant} error={errors.batchingPlant} errorLive={live("batchingPlant")}>
          {(c) => (
            <Select
              id={c.id}
              describedBy={c["aria-describedby"]}
              invalid={c["aria-invalid"] === true}
              options={PLANT_OPTIONS}
              value={values.batchingPlant === "" ? NO_PLANT : values.batchingPlant}
              onValueChange={(v) => setValues((s) => ({ ...s, batchingPlant: v === NO_PLANT ? "" : v }))}
            />
          )}
        </Field>
        <div className={styles.wide}>
          <Field label={L.notes} error={errors.notes} errorLive={live("notes")}>
            {(c) => <TextInput {...c} name="notes" autoComplete="off" {...text("notes")} />}
          </Field>
        </div>
      </div>
      {general ? (
        <p className={styles.general} role="alert"><Icon id="severity-critical" size="sm" /><span>{general}</span></p>
      ) : null}
      <div className={styles.actions}>
        <Button onClick={onClose}>{L.close}</Button>
        {/* While saving the button is aria-disabled, not disabled: a disabled button loses focus to the page, and NVDA then
            read "document" instead of staying on the button (UI-49.1, Req 49.2). `submit` ignores a press while busy. */}
        <Button variant="primary" type="submit" disabled={callSigns.length === 0} aria-disabled={busy || undefined}>
          {busy ? L.saving : editing ? L.save : L.create}
        </Button>
      </div>
    </form>
  );
}

export interface TicketFormProps extends Omit<TicketFormBodyProps, "onClose"> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus returns on close, the control that opened the form (WCAG 2.4.3). */
  returnFocusTo?: { current: HTMLElement | null };
}

/**
 * Modal ticket form on `Dialog`: create (opened with `N`) and update (Req 31.1, 31.2, 31.9). Radix Dialog traps focus
 * while it is open and returns it to `returnFocusTo` on close. The body mounts when the dialog opens, so each opening
 * starts from the ticket's current values.
 */
export function TicketForm({ open, onOpenChange, returnFocusTo, ...body }: TicketFormProps) {
  const { editing } = body;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? L.titleEdit(editing.ticketId) : L.titleNew}
      description={editing ? L.descriptionEdit(editing.ticketId, editing.revision) : L.descriptionNew}
      returnFocusTo={returnFocusTo}
    >
      {open ? <TicketFormBody {...body} onClose={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}
