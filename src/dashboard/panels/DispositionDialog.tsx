"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatLocalTime, formatQuantity } from "../../copy/format";
import { returnedDialogDescription, returnedLabels as L } from "../../copy/terms";
import { SETTABLE_DISPOSITIONS } from "../../server/agent/disposition-rules";
import type { Wire } from "../../server/sync/messages";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { Dialog } from "../../ui/primitives/Dialog";
import { Select } from "../../ui/primitives/Select";
import { TextInput } from "../../ui/TextInput";
import type { ReturnedApi } from "./api";
import {
  DispositionSession, type DispositionFieldErrors, type DispositionFormValues, type DispositionSubject,
} from "./returned-disposition";
import type { ReturnedRow } from "./returned-model";
import styles from "./DispositionDialog.module.css";

// The dispatcher name is kept for the life of the page, so a dispatcher who settles several loads types it once.
let rememberedDispatcher = "";

const OPTIONS = SETTABLE_DISPOSITIONS.map((d) => ({ value: d, label: d }));

export interface DispositionFormProps {
  session: DispositionSession;
  onApplied: (record: Wire) => void;
  onCancel: () => void;
  initialValues?: DispositionFormValues;
}

/** Body of the dialog: the Disposition and the dispatcher name (Req 37.5). */
export function DispositionForm({ session, onApplied, onCancel, initialValues }: DispositionFormProps) {
  const [values, setValues] = useState<DispositionFormValues>(
    () => initialValues ?? { disposition: "", dispatcher: rememberedDispatcher },
  );
  const [errors, setErrors] = useState<DispositionFieldErrors>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const set = (patch: Partial<DispositionFormValues>) => setValues((v) => ({ ...v, ...patch }));

  // The first field in error takes focus, so a keyboard user lands on the message (Req 37.6, 49.2).
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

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
        onApplied(out.record);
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
    <form ref={formRef} className={styles.form} onSubmit={submit} noValidate>
      <Field label={L.newDisposition} error={errors.disposition}>
        {(c) => (
          <div className={styles.select}>
            <Select
              options={OPTIONS}
              value={values.disposition}
              onValueChange={(disposition) => set({ disposition })}
              emptyText={L.chooseDisposition}
              id={c.id}
              describedBy={c["aria-describedby"]}
              invalid={c["aria-invalid"] === true}
            />
          </div>
        )}
      </Field>
      <Field label={L.dispatcher} error={errors.dispatcher}>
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

export interface DispositionDialogProps {
  /** The record to settle. The dialog is open while this is set. */
  row: ReturnedRow | null;
  api: ReturnedApi;
  /** Called with the record the server returned. The caller closes the dialog. */
  onApplied: (record: Wire) => void;
  onClose: () => void;
  returnFocusTo?: { current: HTMLElement | null };
}

/**
 * Modal Disposition control of one Returned Concrete Record (Req 37.5). A dialog, not an inline control, because the
 * RETURNED tab sits in a 440 px column (304 px compact) where a selector and a name field do not fit a table row.
 */
export function DispositionDialog({ row, api, onApplied, onClose, returnFocusTo }: DispositionDialogProps) {
  const description = row === null ? undefined : returnedDialogDescription(
    row.ticketId, row.plantCode, formatQuantity(row.volumeTenths, "m³"), row.disposition, row.dispositionBy,
    row.dispositionAtMs === null ? null : formatLocalTime(row.dispositionAtMs),
  );
  return (
    <Dialog
      open={row !== null}
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={L.dialogTitle}
      description={description}
      returnFocusTo={returnFocusTo}
    >
      {row === null ? null : <OpenForm key={row.id} subject={{ id: row.id, ticketId: row.ticketId }} api={api} onApplied={onApplied} onCancel={onClose} />}
    </Dialog>
  );
}

function OpenForm(props: { subject: DispositionSubject; api: ReturnedApi; onApplied: (r: Wire) => void; onCancel: () => void }) {
  // The initialiser runs once per mount, which is once per opening.
  const [session] = useState(() => new DispositionSession(props.subject, props.api));
  return <DispositionForm session={session} onApplied={props.onApplied} onCancel={props.onCancel} />;
}
