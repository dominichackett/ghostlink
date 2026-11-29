"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatQuantity } from "../../copy/format";
import {
  haulVolumeDialogDescription, haulVolumeDialogHint, haulVolumeDialogLabels,
} from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Field, firstInvalid } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { NumberInput } from "../../ui/NumberInput";
import { Dialog } from "../../ui/primitives/Dialog";
import { TextInput } from "../../ui/TextInput";
import type { Wire } from "../../server/sync/messages";
import type { DashboardApi } from "./api";
import { TonnageCorrectionSession, type CorrectionTarget, type FieldErrors } from "./tonnage-correction";
import styles from "./TonnageCorrectionDialog.module.css";

// The dispatcher name is kept for the life of the page, so a dispatcher who corrects several entries types it once.
let rememberedDispatcher = "";

export interface TonnageCorrectionFormProps {
  session: TonnageCorrectionSession;
  onApplied: (entry: Wire) => void;
  onCancel: () => void;
  /** Initial values, for a dialog that is shown again after an error. */
  initialDispatcher?: string;
}

/**
 * Body of the dialog: a 0.1 yd³ input and the dispatcher name (Req 30.4). The session holds the Correction ID, so a
 * retry from this form sends the same ID (Req 30.7).
 */
export function TonnageCorrectionForm({ session, onApplied, onCancel, initialDispatcher }: TonnageCorrectionFormProps) {
  const { target } = session;
  const [text, setText] = useState(target.currentTenths === null ? "" : (target.currentTenths / 10).toFixed(1));
  const [dispatcher, setDispatcher] = useState(initialDispatcher ?? rememberedDispatcher);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  // The first field in error takes focus, so a keyboard user lands on the message (Req 49.2).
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
    const out = await session.submit(text, dispatcher);
    setBusy(false);
    switch (out.kind) {
      case "applied":
        rememberedDispatcher = dispatcher.trim();
        onApplied(out.entry);
        break;
      case "invalid":
        setErrors(out.errors);
        break;
      default:
        setGeneral(out.message);
    }
  };

  const focused = firstInvalid(["tonnage", "dispatcher"] as const, errors);
  const { minTenths, maxTenths } = target.bounds;
  const hint = haulVolumeDialogHint(
    minTenths == null ? null : formatQuantity(minTenths, "yd³"),
    maxTenths == null ? null : formatQuantity(maxTenths, "yd³"),
  );

  return (
    <form ref={formRef} className={styles.form} onSubmit={submit} noValidate data-correction-id={session.correctionId}>
      {/* The focused field reads its error as its description, so it is not also a live alert (UI-49.1, Req 49). */}
      <Field label={haulVolumeDialogLabels.newVolume} hint={hint} error={errors.tonnage} errorLive={focused !== "tonnage"}>
        {(c) => <NumberInput {...c} unit="yd³" value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
      <Field label={haulVolumeDialogLabels.dispatcher} error={errors.dispatcher} errorLive={focused !== "dispatcher"}>
        {(c) => <TextInput {...c} value={dispatcher} onChange={(e) => setDispatcher(e.target.value)} autoComplete="name" />}
      </Field>
      {general ? (
        <p className={styles.general} role="alert">
          <Icon id="severity-critical" size="sm" />
          <span>{general}</span>
        </p>
      ) : null}
      <div className={styles.actions}>
        <Button onClick={onCancel}>{haulVolumeDialogLabels.cancel}</Button>
        {/* aria-disabled, not disabled, while applying: a disabled button drops focus to the page (UI-49.1, Req 49.2). */}
        <Button variant="primary" type="submit" aria-disabled={busy || undefined}>
          {busy ? haulVolumeDialogLabels.applying : haulVolumeDialogLabels.apply}
        </Button>
      </div>
    </form>
  );
}

export interface TonnageCorrectionDialogProps {
  /** The entry to correct. The dialog is open while this is set. */
  target: CorrectionTarget | null;
  api: DashboardApi;
  /** Called with the corrected entry the server returned. The caller closes the dialog. */
  onApplied: (entry: Wire) => void;
  onClose: () => void;
  returnFocusTo?: { current: HTMLElement | null };
}

/**
 * Modal haul volume correction (Req 30.4, 30.7, 30.14, 30.19). The form is mounted when the dialog opens, and its session
 * makes the Correction ID at that moment, so each opening has its own ID and every retry inside one opening reuses it.
 */
export function TonnageCorrectionDialog({ target, api, onApplied, onClose, returnFocusTo }: TonnageCorrectionDialogProps) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={haulVolumeDialogLabels.title}
      description={target ? haulVolumeDialogDescription(
        target.id, target.callSign, target.currentTenths === null ? null : formatQuantity(target.currentTenths, "yd³"),
      ) : undefined}
      returnFocusTo={returnFocusTo}
    >
      {target ? <OpenForm key={target.id} target={target} api={api} onApplied={onApplied} onCancel={onClose} /> : null}
    </Dialog>
  );
}

function OpenForm({ target, api, onApplied, onCancel }: { target: CorrectionTarget; api: DashboardApi; onApplied: (e: Wire) => void; onCancel: () => void }) {
  // The initialiser runs once per mount, which is once per opening.
  const [session] = useState(() => new TonnageCorrectionSession(target, api));
  return <TonnageCorrectionForm session={session} onApplied={onApplied} onCancel={onCancel} />;
}
