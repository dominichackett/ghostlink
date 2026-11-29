"use client";
// Add and Edit dialog of the table parts (ghostlink-admin-maps Req 5.3, 5.6, 5.10, 6.2, 6.4, 7.1, 7.3, 10.3, 10.6, 10.7), drawn
// from the part descriptor. A new entry asks for its permanent key (a call sign is converted to upper case as typed,
// Req 5.3); an existing entry shows its key read-only, with no rename (Req 5.6, 6.2, 7.1, 7.3). A refused value shows
// its message on the field it names and moves focus to the first such field, as `TicketForm` does (Req 10.6). A version
// conflict shows who changed the configuration and offers the reload; the change is never resent (Req 10.7). A
// `CONFIRM_REQUIRED` answer belongs to Retire and Remove, which `PartView` sends through `ConfirmDialog` (Req 5.10).
import { useEffect, useRef, useState, type FormEvent } from "react";
import { entityDialogCopy as E, formLabels as F } from "../../copy/settings-forms";
import { PART_COPY } from "../../copy/settings-parts";
import { Button } from "../../ui/Button";
import { Field, firstInvalid } from "../../ui/Field";
import { NumberInput } from "../../ui/NumberInput";
import { Dialog } from "../../ui/primitives/Dialog";
import { TextInput } from "../../ui/TextInput";
import type { ApiResult, ConfigChangeRequest } from "./admin-api";
import {
  blankDraft, classifyOutcome, draftOf, keyFromText, normaliseKeyText, valueFromDraft, type Draft,
  type EntityRow, type FieldErrors, type TablePartId,
} from "./entity-model";
import { EntityFields } from "./EntityFields";
import { ConflictNotice, ErrorNote, InfoNote } from "./Notices";
import { type ClassKinds, type PartDescriptor } from "./parts";
import styles from "./SettingsFields.module.css";

/** What the dialog asks the caller to send. The caller adds the part and `baseVersion`. */
export type EntityChange = Pick<ConfigChangeRequest, "action" | "key" | "value" | "confirmed">;
export type SendChange = (change: EntityChange) => Promise<ApiResult<{ version: number; changed: boolean }>>;

export interface EntityFormViewProps {
  part: PartDescriptor;
  mode: "add" | "edit";
  /** Permanent key of the entry being edited. */
  entityKey: string;
  protocol: boolean;
  keyText: string;
  onKeyChange: (text: string) => void;
  draft: Draft;
  onChange: (key: string, value: string) => void;
  errors: FieldErrors & { key?: string };
  selectOptions: Readonly<Record<string, readonly string[]>>;
  /** Kind of each vehicle class, for the unit of a call sign nominal volume (Req 8.10). */
  classKinds?: ClassKinds;
  busy: boolean;
  conflict: { message: string; onReload: () => void } | null;
  error: string | null;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Markup of the dialog body, driven by props so each state renders without a browser. */
export function EntityFormView({
  part, mode, entityKey, protocol, keyText, onKeyChange, draft, onChange, errors, selectOptions, classKinds, busy, conflict, error, onSubmit, onCancel,
}: EntityFormViewProps) {
  const id = part.identity!;
  const copy = PART_COPY[part.id];
  const keyLabel = copy.identityLabel ?? F.keyField;
  const noun = part.id as TablePartId;
  const fields = mode === "add" ? part.fields.filter((f) => !f.readOnly) : part.fields;
  const keyError = mode === "add" ? (errors.key ?? errors.fields[id.key]) : undefined;
  const merged: Record<string, string | undefined> = { ...errors.fields, __key: keyError };
  const focused = firstInvalid(["__key", ...part.fields.map((f) => f.key)], merged);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit();
  };
  return (
    <form className={styles.stack} onSubmit={submit} noValidate data-part="entity-form" data-mode={mode} data-entity={part.id}>
      {protocol ? <InfoNote>{F.protocolSiteNote}</InfoNote> : null}
      {mode === "edit" ? (
        <Field label={keyLabel} hint={F.permanentKey}>
          {(c) => <TextInput {...c} name={id.key} value={entityKey} readOnly aria-readonly="true" />}
        </Field>
      ) : (
        <Field label={keyLabel} hint={E.keyHint[noun]} error={keyError} errorLive={focused !== "__key"}>
          {(c) =>
            id.input === "number" ? (
              <NumberInput {...c} name={id.key} decimals={0} min={id.min} max={id.max} value={keyText} onChange={(e) => onKeyChange(e.target.value)} />
            ) : (
              <TextInput
                {...c}
                name={id.key}
                value={keyText}
                maxLength={id.maxLength}
                onChange={(e) => onKeyChange(normaliseKeyText(noun, e.target.value))}
                autoComplete="off"
                autoCapitalize={noun === "callSigns" || noun === "sites" ? "characters" : "none"}
                spellCheck={false}
              />
            )
          }
        </Field>
      )}
      <EntityFields
        part={part.id}
        fields={fields}
        draft={draft}
        errors={errors.fields}
        onChange={onChange}
        selectOptions={selectOptions}
        classKinds={classKinds}
        focusField={focused}
        disabled={busy}
      />
      {errors.form.map((m) => <ErrorNote key={m} message={m} kind="invalid" />)}
      {conflict ? <ConflictNotice message={conflict.message} onReload={conflict.onReload} /> : null}
      {error ? <ErrorNote message={error} /> : null}
      <div className={styles["actions-end"]}>
        <Button onClick={onCancel} data-part="cancel">{F.cancel}</Button>
        {/* aria-disabled, not disabled, while saving: a disabled button drops focus to the page (UI-49.1, Req 49.2). */}
        <Button variant="primary" type="submit" aria-disabled={busy || conflict !== null || undefined} data-part="save">
          {busy ? F.saving : F.save}
        </Button>
      </div>
    </form>
  );
}

export interface EntityFormProps {
  part: PartDescriptor;
  mode: "add" | "edit";
  row?: EntityRow;
  selectOptions: Readonly<Record<string, readonly string[]>>;
  classKinds?: ClassKinds;
  send: SendChange;
  /** The change committed at `version`. The caller closes the dialog and refreshes. */
  onSaved: (version: number, changed: boolean) => void;
  onCancel: () => void;
  onReload: () => void;
  onSessionEnded: () => void;
}

function EntityForm({ part, mode, row, selectOptions, classKinds, send, onSaved, onCancel, onReload, onSessionEnded }: EntityFormProps) {
  const noun = part.id as TablePartId;
  const editable = part.fields.filter((f) => !f.readOnly);
  const [keyText, setKeyText] = useState("");
  const [draft, setDraft] = useState<Draft>(() => {
    if (mode === "edit" && row) return draftOf(part.fields, row.values);
    const blank = blankDraft(part.fields);
    if (noun === "sites") blank.kind = "POUR_SITE";
    return blank;
  });
  const [errors, setErrors] = useState<FieldErrors & { key?: string }>({ fields: {}, form: [] });
  const [conflict, setConflict] = useState<{ message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLDivElement | null>(null);

  // The first field in error takes focus (Req 10.6, 49.2).
  useEffect(() => {
    if (Object.keys(errors.fields).length === 0 && !errors.key) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);


  const submit = async (): Promise<void> => {
    const idLabel = PART_COPY[part.id].identityLabel ?? F.keyField;
    const local: FieldErrors & { key?: string } = { fields: {}, form: [] };
    let key = row?.key ?? "";
    if (mode === "add") {
      const k = keyFromText(noun, keyText, idLabel);
      if ("error" in k) local.key = k.error;
      else key = k.key;
    }
    const { value, errors: fieldErrors } = valueFromDraft(part.id, editable, draft, classKinds);
    local.fields = fieldErrors;
    if (local.key || Object.keys(fieldErrors).length > 0) {
      setErrors(local);
      return;
    }
    setErrors({ fields: {}, form: [] });
    setConflict(null);
    setError(null);
    setBusy(true);
    const change: EntityChange = { action: mode === "add" ? "create" : "update", key, value };
    const o = classifyOutcome(await send(change), { part, entity: key });
    setBusy(false);
    // An add or an edit needs no confirmation; Retire and Remove do, and `PartView` handles them (Req 5.10, 10.8).
    switch (o.kind) {
      case "saved": onSaved(o.version, o.changed); break;
      case "invalid": setErrors({ fields: o.errors.fields, form: o.errors.form }); break;
      case "conflict": setConflict({ message: o.message }); break;
      case "session": onSessionEnded(); break;
      default: setError(o.message);
    }
  };

  return (
    <div ref={formRef}>
      <EntityFormView
        part={part}
        mode={mode}
        entityKey={row?.key ?? ""}
        protocol={row?.protocol === true}
        keyText={keyText}
        onKeyChange={setKeyText}
        draft={draft}
        onChange={(k, v) => setDraft((d) => ({ ...d, [k]: v }))}
        errors={errors}
        selectOptions={selectOptions}
        classKinds={classKinds}
        busy={busy}
        conflict={conflict ? { message: conflict.message, onReload } : null}
        error={error}
        onSubmit={() => void submit()}
        onCancel={onCancel}
      />
    </div>
  );
}

export interface EntityDialogProps extends Omit<EntityFormProps, "mode" | "part"> {
  open: boolean;
  part: PartDescriptor;
  mode: "add" | "edit";
  returnFocusTo?: { current: HTMLElement | null };
}

export function EntityDialog({ open, part, mode, row, returnFocusTo, ...rest }: EntityDialogProps) {
  const noun = part.id as TablePartId;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => { if (!o) rest.onCancel(); }}
      title={mode === "add" ? E.addTitle(noun) : E.editTitle(noun, row?.key ?? "")}
      description={mode === "add" ? E.addDescription(noun) : E.editDescription(noun, row?.key ?? "")}
      returnFocusTo={returnFocusTo}
    >
      {open ? <EntityForm key={`${mode}-${row?.key ?? "new"}`} part={part} mode={mode} row={row} {...rest} /> : null}
    </Dialog>
  );
}
