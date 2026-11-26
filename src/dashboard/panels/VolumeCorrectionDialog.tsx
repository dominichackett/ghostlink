"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { formatQuantity } from "../../copy/format";
import {
  volumeDialogDescription, volumeDialogHint, volumeDialogLabels as L, volumeMessages,
} from "../../copy/terms";
import type { Wire } from "../../server/sync/messages";
import { Button } from "../../ui/Button";
import { Field, firstInvalid } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { NumberInput } from "../../ui/NumberInput";
import { Dialog } from "../../ui/primitives/Dialog";
import { Select } from "../../ui/primitives/Select";
import { TextInput } from "../../ui/TextInput";
import { defaultVolumeApi, type VolumeApi } from "./api";
import type { VolumeCorrectionTarget } from "./open-actions";
import type { TicketConfig } from "./ticket-config";
import { useTicketConfig } from "./use-ticket-config";
import {
  initialVolumeValues, resolveVolumeSubject, VolumeCorrectionSession, type VolumeFieldErrors, type VolumeFormValues,
  type VolumeRules,
} from "./volume-correction";
import styles from "./VolumeCorrectionDialog.module.css";

// The dispatcher name is kept for the life of the page, so a dispatcher who corrects several tickets types it once.
let rememberedDispatcher = "";

/** Form order of the fields: the first one with an error takes focus. */
const VOLUME_FIELD_ORDER = ["poured", "returned", "reason", "dispatcher"] as const;

export interface VolumeCorrectionFormProps {
  session: VolumeCorrectionSession;
  onApplied: (pour: Wire) => void;
  onCancel: () => void;
  /** Initial values, for a form that is shown again after an error. */
  initialValues?: VolumeFormValues;
}

/**
 * Body of the dialog: Volume Poured and Volume Returned in m³ with a 0.1 m³ resolution, the return reason and the
 * dispatcher name (Req 38.1). The session holds the Correction ID, so a retry from this form sends the same ID (Req 38.4).
 */
export function VolumeCorrectionForm({ session, onApplied, onCancel, initialValues }: VolumeCorrectionFormProps) {
  const [values, setValues] = useState<VolumeFormValues>(
    () => initialValues ?? initialVolumeValues(session.subject, rememberedDispatcher),
  );
  const [errors, setErrors] = useState<VolumeFieldErrors>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const set = (patch: Partial<VolumeFormValues>) => setValues((v) => ({ ...v, ...patch }));

  // The first field in error takes focus, so a keyboard user lands on the message (Req 38.6, 49.2).
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const options = useMemo(
    () => [{ value: "0", label: L.reasonNone }, ...session.rules.reasons.map((r) => ({ value: String(r.code), label: r.label }))],
    [session.rules.reasons],
  );
  // The focused field reads its error as its description, so only the errors of the other fields are live alerts. NVDA
  // read the first error twice before (UI-49.1, Req 49).
  const focused = firstInvalid(VOLUME_FIELD_ORDER, errors);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setGeneral(null);
    setErrors({});
    const out = await session.submit(values);
    setBusy(false);
    switch (out.kind) {
      case "applied":
        rememberedDispatcher = values.dispatcher.trim();
        onApplied(out.pour);
        break;
      case "invalid":
        setErrors(out.errors);
        if (out.general) setGeneral(out.general);
        break;
      default:
        setGeneral(out.message);
    }
  };

  return (
    <form ref={formRef} className={styles.form} onSubmit={submit} noValidate data-correction-id={session.correctionId}>
      <div className={styles.row}>
        <Field label={L.newPoured} hint={volumeDialogHint("poured")} error={errors.poured} errorLive={focused !== "poured"}>
          {(c) => <NumberInput {...c} unit="m³" value={values.poured} onChange={(e) => set({ poured: e.target.value })} />}
        </Field>
        <Field label={L.newReturned} hint={volumeDialogHint("returned")} error={errors.returned} errorLive={focused !== "returned"}>
          {(c) => <NumberInput {...c} unit="m³" value={values.returned} onChange={(e) => set({ returned: e.target.value })} />}
        </Field>
      </div>
      <Field label={L.reason} error={errors.reason} errorLive={focused !== "reason"}>
        {(c) => (
          <div className={styles.select}>
            <Select
              options={options}
              value={values.reason}
              onValueChange={(reason) => set({ reason })}
              id={c.id}
              describedBy={c["aria-describedby"]}
              invalid={c["aria-invalid"] === true}
            />
          </div>
        )}
      </Field>
      <Field label={L.dispatcher} error={errors.dispatcher} errorLive={focused !== "dispatcher"}>
        {(c) => <TextInput {...c} value={values.dispatcher} onChange={(e) => set({ dispatcher: e.target.value })} autoComplete="name" />}
      </Field>
      {general ? (
        <p className={styles.general} role="alert">
          <Icon id="severity-critical" size="sm" />
          <span>{general}</span>
        </p>
      ) : null}
      <div className={styles.actions}>
        <Button onClick={onCancel}>{L.cancel}</Button>
        {/* aria-disabled, not disabled, while applying: a disabled button drops focus to the page (UI-49.1, Req 49.2). */}
        <Button variant="primary" type="submit" aria-disabled={busy || undefined}>
          {busy ? L.applying : L.apply}
        </Button>
      </div>
    </form>
  );
}

export interface VolumeCorrectionDialogProps {
  /** The Volume Review Alert to correct. The dialog is open while this is set. */
  target: VolumeCorrectionTarget | null;
  /** Tickets and Pour Records of the sync snapshot. */
  tickets: readonly Wire[];
  pours: readonly Wire[];
  api?: VolumeApi;
  /** Called with the Pour Record the server returned. The caller closes the dialog. */
  onApplied: (pour: Wire) => void;
  onClose: () => void;
  returnFocusTo?: { current: HTMLElement | null };
}

/** The Volume Tolerance and return reasons of the public config, or null while they are unknown. */
export function rulesFrom(config: TicketConfig): VolumeRules | null {
  const m3 = config.pour.volumeToleranceM3;
  return typeof m3 === "number" ? { toleranceTenths: Math.round(m3 * 10), reasons: config.pour.returnReasons } : null;
}

/**
 * Modal volume correction (Req 36.7, 38.1, 38.4, 38.6). The form is mounted when the dialog opens, and its session makes
 * the Correction ID at that moment, so each opening has its own ID and every retry inside one opening reuses it.
 */
export function VolumeCorrectionDialog({ target, tickets, pours, api, onApplied, onClose, returnFocusTo }: VolumeCorrectionDialogProps) {
  const { load, reload } = useTicketConfig();
  const subject = target ? resolveVolumeSubject(target, tickets, pours) : null;
  const rules = load.status === "ready" ? rulesFrom(load.config) : null;
  const description = target === null ? undefined : subject && rules
    ? volumeDialogDescription(
      subject.ticketId, subject.callSign, formatQuantity(subject.ticketVolumeTenths, "m³"), formatQuantity(rules.toleranceTenths, "m³"),
      subject.pouredTenths === null ? null : formatQuantity(subject.pouredTenths, "m³"),
      subject.returnedTenths === null ? null : formatQuantity(subject.returnedTenths, "m³"),
    )
    : target.ticketId === null ? "The pour names no ticket." : `Ticket ${target.ticketId}.`;

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={L.title}
      description={description}
      returnFocusTo={returnFocusTo}
    >
      {target === null ? null : !subject ? (
        <Notice text={volumeMessages.ticketMissing(target.ticketId ?? 0)} onClose={onClose} />
      ) : load.status === "loading" ? (
        <Notice text={L.loadingConfig} onClose={onClose} />
      ) : !rules ? (
        <Notice text={L.configError} onClose={onClose} onRetry={reload} />
      ) : (
        <OpenForm key={target.alertId} subject={subject} rules={rules} api={api ?? defaultVolumeApi()} onApplied={onApplied} onCancel={onClose} />
      )}
    </Dialog>
  );
}

function Notice({ text, onClose, onRetry }: { text: string; onClose: () => void; onRetry?: () => void }) {
  return (
    <div className={styles.notice}>
      <p className={styles.general} role="status">
        <Icon id="severity-warning" size="sm" />
        <span>{text}</span>
      </p>
      <div className={styles.actions}>
        {onRetry ? <Button onClick={onRetry}>{L.retry}</Button> : null}
        <Button onClick={onClose}>{L.close}</Button>
      </div>
    </div>
  );
}

function OpenForm(props: {
  subject: NonNullable<ReturnType<typeof resolveVolumeSubject>>; rules: VolumeRules; api: VolumeApi;
  onApplied: (p: Wire) => void; onCancel: () => void;
}) {
  // The initialiser runs once per mount, which is once per opening.
  const [session] = useState(() => new VolumeCorrectionSession(props.subject, props.rules, props.api));
  return <VolumeCorrectionForm session={session} onApplied={props.onApplied} onCancel={props.onCancel} />;
}
