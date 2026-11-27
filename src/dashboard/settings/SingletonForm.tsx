"use client";
// Edit form of the parts that are not tables: Loading Sites, Low Stock Thresholds, Hydration, Transport, Beacon, Tickets,
// Pour, Status Labels, Theme, Server and Map (ghostlink-admin-maps Req 7.6-7.8, 10.4-10.7, 10.14). One form, one field per
// value, the unit beside it and the allowed range as a hint, with Save and Revert. A form over fixed entities (the two
// quarries, the twelve plant and aggregate pairs, the eight status keys) sends one change per entity that differs, in
// order, each with the version the previous one returned. A refused value shows on its field and focus moves to the first
// such field (Req 10.6). A version conflict names who changed the configuration and offers the reload, and nothing is
// overwritten (Req 10.7). Unsaved changes are reported to the Settings Area, which asks before leaving (Req 10.14).
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { entityDialogCopy as E, formCopy, formLabels as F, stateCopy } from "../../copy/settings-forms";
import { partLabel } from "./parts";
import { Button } from "../../ui/Button";
import type { ApiResult, ConfigChangeRequest } from "./admin-api";
import {
  changedEntities, classifyOutcome, draftOf, SINGLETON_ENTITY, valueFromDraft, type Draft, type FieldErrorMap,
} from "./entity-model";
import { EntityFields } from "./EntityFields";
import { ConflictNotice, ErrorNote } from "./Notices";
import type { PartDescriptor } from "./parts";
import styles from "./SettingsFields.module.css";

type Rec = Record<string, unknown>;

export interface SingletonChange extends Pick<ConfigChangeRequest, "action" | "value"> {
  /** Entity key, absent for a block with one row. */
  key?: string;
}

export interface SingletonFormProps {
  part: PartDescriptor;
  /** The values loaded from the server, by entity key (`1` for a block with one row). */
  entities: Record<string, Rec>;
  /** Sends one change. The caller adds the part and the version the form passes. */
  send: (change: SingletonChange, baseVersion: number) => Promise<ApiResult<{ version: number; changed: boolean }>>;
  /** The Configuration Version the values were loaded from. */
  version: number;
  /** All changes committed. The caller announces the version and refreshes the header. */
  onSaved: (version: number, changed: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
  /** Reload after a version conflict. */
  onReload: () => void;
  onSessionEnded: () => void;
}

export interface SingletonFormViewProps {
  part: PartDescriptor;
  order: readonly string[];
  draft: Record<string, Draft>;
  errors: Record<string, FieldErrorMap>;
  formErrors: readonly string[];
  onChange: (entity: string, key: string, value: string) => void;
  onSubmit: () => void;
  onRevert: () => void;
  dirty: boolean;
  busy: boolean;
  conflict: { message: string; onReload: () => void } | null;
  error: string | null;
  /** Text of a save that stopped part way or changed nothing. */
  status: string | null;
}

/** The first field in error, by entity order and field order: the field that takes focus. */
export function firstErrorField(
  part: PartDescriptor, order: readonly string[], errors: Record<string, FieldErrorMap>,
): { entity: string; field: string } | undefined {
  for (const entity of order) {
    for (const f of part.fields) if (errors[entity]?.[f.key]) return { entity, field: f.key };
  }
  return undefined;
}

/** Markup of the form, driven by props so every state renders without a browser. */
export function SingletonFormView({
  part, order, draft, errors, formErrors, onChange, onSubmit, onRevert, dirty, busy, conflict, error, status,
}: SingletonFormViewProps) {
  const multi = part.entityKeys !== undefined;
  const oneField = part.fields.length === 1;
  const first = firstErrorField(part, order, errors);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit();
  };
  return (
    <form className={styles.stack} onSubmit={submit} noValidate data-part="singleton-form" data-entity={part.id} data-dirty={dirty ? "true" : "false"}>
      {multi && oneField ? (
        // One value per entity, for example one threshold per plant and aggregate: all the fields share one grid.
        <div className={styles.grid} data-part="fields">
          {order.map((entity) => (
            <EntityFields
              key={entity}
              bare
              part={part.id}
              fields={part.fields}
              draft={draft[entity] ?? {}}
              errors={errors[entity]}
              onChange={(k, v) => onChange(entity, k, v)}
              labelFor={() => formCopy.entityLegend(part.id, entity)}
              focusField={first?.entity === entity ? first.field : undefined}
              scope={`${entity}.`}
              disabled={busy}
            />
          ))}
        </div>
      ) : multi ? (
        order.map((entity) => (
          <fieldset key={entity} className={styles.fieldset} data-entity-key={entity}>
            <legend className={styles.legend}>{formCopy.entityLegend(part.id, entity)}</legend>
            <EntityFields
              part={part.id}
              fields={part.fields}
              draft={draft[entity] ?? {}}
              errors={errors[entity]}
              onChange={(k, v) => onChange(entity, k, v)}
              focusField={first?.entity === entity ? first.field : undefined}
              scope={`${entity}.`}
              disabled={busy}
            />
          </fieldset>
        ))
      ) : (
        <EntityFields
          part={part.id}
          fields={part.fields}
          draft={draft[SINGLETON_ENTITY] ?? {}}
          errors={errors[SINGLETON_ENTITY]}
          onChange={(k, v) => onChange(SINGLETON_ENTITY, k, v)}
          focusField={first?.field}
          disabled={busy}
        />
      )}
      {formErrors.map((m) => <ErrorNote key={m} message={m} kind="invalid" />)}
      {conflict ? <ConflictNotice message={conflict.message} onReload={conflict.onReload} /> : null}
      {error ? <ErrorNote message={error} /> : null}
      {status ? <p className={styles.note} role="status" data-part="status">{status}</p> : null}
      <div className={styles.actions} data-part="form-actions">
        {/* aria-disabled, not disabled, while saving: a disabled button drops focus to the page (UI-49.1, Req 49.2). */}
        <Button variant="primary" type="submit" aria-disabled={busy || conflict !== null || undefined} data-part="save">
          {busy ? F.saving : F.save}
        </Button>
        <Button onClick={onRevert} aria-disabled={busy || !dirty || undefined} data-part="revert">{F.revert}</Button>
        <span className={styles.dirty} data-part="dirty">{dirty ? F.unsavedChanges : F.noChanges}</span>
      </div>
    </form>
  );
}

export function SingletonForm({ part, entities, send, version, onSaved, onDirtyChange, onReload, onSessionEnded }: SingletonFormProps) {
  const order = useMemo(() => part.entityKeys ?? [SINGLETON_ENTITY], [part]);
  const initial = useMemo(() => {
    const out: Record<string, Draft> = {};
    for (const k of order) out[k] = draftOf(part.fields, entities[k] ?? {});
    return out;
  }, [part, entities, order]);
  const [original, setOriginal] = useState<Record<string, Draft>>(initial);
  const [draft, setDraft] = useState<Record<string, Draft>>(initial);
  const [errors, setErrors] = useState<Record<string, FieldErrorMap>>({});
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [conflict, setConflict] = useState<{ message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = useRef(version);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const dirty = changedEntities(original, draft, order).length > 0;
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // The first field in error takes focus (Req 10.6, 49.2).
  useEffect(() => {
    if (Object.values(errors).every((e) => Object.keys(e).length === 0)) return;
    rootRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const label = partLabel(part.id);

  const submit = async (): Promise<void> => {
    const changed = changedEntities(original, draft, order);
    setStatus(null);
    setError(null);
    setConflict(null);
    setFormErrors([]);
    if (changed.length === 0) {
      setErrors({});
      setStatus(formCopy.savedNothing(base.current));
      return;
    }
    // Read every changed entity first, so one message per bad field shows at once and nothing is sent half valid.
    const values: Record<string, Rec> = {};
    const local: Record<string, FieldErrorMap> = {};
    for (const entity of changed) {
      const r = valueFromDraft(part.id, part.fields, draft[entity] ?? {});
      if (Object.keys(r.errors).length > 0) local[entity] = r.errors;
      else values[entity] = r.value;
    }
    if (Object.keys(local).length > 0) {
      setErrors(local);
      setFormErrors([E.formError]);
      return;
    }
    setErrors({});
    setBusy(true);
    let done = 0;
    let lastVersion = base.current;
    let anyChanged = false;
    const savedNow: Record<string, Draft> = {};
    for (const entity of changed) {
      const key = part.entityKeys ? entity : undefined;
      const outcome = classifyOutcome(
        await send({ action: "update", ...(key !== undefined ? { key } : {}), value: values[entity] }, base.current),
        { part, entity: key },
      );
      if (outcome.kind === "saved") {
        base.current = outcome.version;
        lastVersion = outcome.version;
        anyChanged = anyChanged || outcome.changed;
        savedNow[entity] = draft[entity]!;
        done += 1;
        continue;
      }
      // Stopped: what was saved stays saved, the rest keeps its entries.
      if (Object.keys(savedNow).length > 0) setOriginal((o) => ({ ...o, ...savedNow }));
      setBusy(false);
      const where = done > 0 ? formCopy.partial(done, changed.length, part.entityKeys ? formCopy.entityLegend(part.id, entity) : label) : null;
      if (outcome.kind === "invalid") {
        setErrors({ [entity]: outcome.errors.fields });
        setFormErrors(outcome.errors.form);
      } else if (outcome.kind === "conflict") setConflict({ message: outcome.message });
      else if (outcome.kind === "session") { onSessionEnded(); return; }
      else if (outcome.kind === "offline") setError(stateCopy.saveOffline(label));
      else setError(outcome.message);
      if (where) setStatus(where);
      if (done > 0) onSaved(lastVersion, true);
      return;
    }
    setOriginal((o) => ({ ...o, ...savedNow }));
    setBusy(false);
    onSaved(lastVersion, anyChanged);
  };

  const revert = (): void => {
    setDraft(original);
    setErrors({});
    setFormErrors([]);
    setError(null);
    setConflict(null);
    setStatus(null);
  };

  return (
    <div ref={rootRef}>
      <SingletonFormView
        part={part}
        order={order}
        draft={draft}
        errors={errors}
        formErrors={formErrors}
        onChange={(entity, key, value) => setDraft((d) => ({ ...d, [entity]: { ...d[entity], [key]: value } }))}
        onSubmit={() => void submit()}
        onRevert={revert}
        dirty={dirty}
        busy={busy}
        conflict={conflict ? { message: conflict.message, onReload } : null}
        error={error}
        status={status}
      />
    </div>
  );
}
