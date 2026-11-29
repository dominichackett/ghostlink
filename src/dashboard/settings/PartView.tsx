"use client";
// Content of one Configuration Part in the Settings Area: the table of a table part with its Add, Edit, Remove, Retire and
// Restore dialogs, or the form of any other part (ghostlink-admin-maps Req 5.3, 5.10, 5.12, 6.3, 6.6, 7.3, 10.3-10.8, 10.13).
// It shows the designed loading, error, offline and empty state of the form while the configuration is not there. Remove and
// Retire open `ConfirmDialog` with the reference counts the server read (Req 10.8). When the server answers
// `CONFIRM_REQUIRED` the dialog opens again with fresh counts and the open tickets and timers, and the change is sent a
// second time with `confirmed: true` (Req 5.10). A version conflict offers the reload and sends nothing again (Req 10.7).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirmCopy as C, ENTITY_NOUN, formCopy, formLabels as F, stateCopy } from "../../copy/settings-forms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import type { ApiResult, ConfigChangeRequest, ConfigView } from "./admin-api";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  classifyOutcome, classKindsOf, countLines, formEntities, openWorkOf, rowsOf, vehicleClassNames, type EntityRow, type RowAction,
  type TablePartId,
} from "./entity-model";
import type { EntryContext } from "./entry-context";
import { EntityDialog, type EntityChange } from "./EntityDialog";
import { EntityTable } from "./EntityTable";
import { EntryState } from "./EntryState";
import { ConflictNotice, ErrorNote } from "./Notices";
import { partLabel, type PartDescriptor } from "./parts";
import { SingletonForm, type SingletonChange } from "./SingletonForm";
import styles from "./PartView.module.css";

export interface PartViewProps {
  part: PartDescriptor;
  ctx: EntryContext;
}

export function PartView({ part, ctx }: PartViewProps) {
  const label = partLabel(part.id);
  const { meta } = ctx;
  if (meta.state === "loading") return <EntryState kind="loading" message={stateCopy.loading(label)} />;
  if (meta.state === "error") {
    return meta.error.kind === "network"
      ? <EntryState kind="offline" message={stateCopy.offline(label)} onRetry={() => ctx.reload()} />
      : <EntryState kind="error" message={stateCopy.error(label, meta.error.message)} onRetry={() => ctx.reload()} />;
  }
  return part.kind === "table"
    ? <TablePart part={part} ctx={ctx} view={meta.config} />
    : <FormPart part={part} ctx={ctx} view={meta.config} />;
}

function FormPart({ part, ctx, view }: { part: PartDescriptor; ctx: EntryContext; view: ConfigView }) {
  const label = partLabel(part.id);
  const entities = formEntities(part, view);
  const { api, announce, reload, setDirty, onSessionEnded } = ctx;
  const send = useCallback(
    (change: SingletonChange, baseVersion: number) => api.change({ part: part.id, baseVersion, ...change } as ConfigChangeRequest),
    [api, part.id],
  );
  const onSaved = useCallback((version: number, changed: boolean) => {
    announce(changed ? formCopy.saved(version) : formCopy.savedNothing(version));
    reload(true);
  }, [announce, reload]);
  if (entities === null) {
    return <EntryState kind="empty" message={stateCopy.emptyForm(label)} onRetry={() => reload()} />;
  }
  return (
    <SingletonForm
      part={part}
      entities={entities}
      version={view.version}
      send={send}
      onSaved={onSaved}
      onDirtyChange={setDirty}
      onReload={() => reload()}
      onSessionEnded={onSessionEnded}
    />
  );
}

type Pending =
  | { kind: "add" }
  | { kind: "edit"; row: EntityRow }
  /** Remove or Retire: the confirmation with the counts (Req 10.8). `required` is the server's own message after `CONFIRM_REQUIRED`. */
  | { kind: "confirm"; action: "remove" | "retire"; row: EntityRow; required?: string };

function TablePart({ part, ctx, view }: { part: PartDescriptor; ctx: EntryContext; view: ConfigView }) {
  const id = part.id as TablePartId;
  const label = partLabel(part.id);
  const noun = ENTITY_NOUN[id];
  const rows = rowsOf(id, view);
  const { api, announce, reload, onSessionEnded } = ctx;

  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  // The newest version this page knows: the refresh after a save is asynchronous, and a second change must not use the old one.
  const version = useRef(view.version);
  useEffect(() => { version.current = Math.max(version.current, view.version); }, [view.version]);

  const send = useCallback(
    (change: EntityChange): Promise<ApiResult<{ version: number; changed: boolean }>> =>
      api.change({ part: part.id, baseVersion: version.current, ...change } as ConfigChangeRequest),
    [api, part.id],
  );

  const close = (): void => {
    setPending(null);
    setDialogError(null);
    setConflict(null);
  };

  const saved = (v: number, changed: boolean): void => {
    version.current = v;
    close();
    announce(changed ? formCopy.saved(v) : formCopy.savedNothing(v));
    reload(true);
  };

  const reloadAfterConflict = (): void => {
    close();
    setRowError(null);
    reload();
  };

  /** Remove, Retire or Restore of one entry. `confirmed` is sent after the administrator agreed to a warning. */
  const run = async (action: "remove" | "retire" | "restore", row: EntityRow, confirmed: boolean): Promise<void> => {
    setBusy(true);
    setDialogError(null);
    setRowError(null);
    const change: EntityChange = {
      action: action === "remove" ? "delete" : action, key: row.key, ...(confirmed ? { confirmed: true } : {}),
    };
    const o = classifyOutcome(await send(change), { part });
    setBusy(false);
    switch (o.kind) {
      case "saved":
        saved(o.version, o.changed);
        break;
      case "confirm": {
        // Counts may have moved since the page loaded, so read them again for the second dialog (Req 5.10).
        const fresh = await api.config();
        const freshRow = fresh.ok ? rowsOf(id, fresh.data).find((r) => r.key === row.key) ?? row : row;
        setPending({ kind: "confirm", action: action === "remove" ? "remove" : "retire", row: freshRow, required: o.message });
        break;
      }
      case "conflict":
        // In a dialog the notice shows there; after Restore it shows above the table.
        setConflict(o.message);
        break;
      case "session":
        onSessionEnded();
        break;
      default:
        if (pending) setDialogError(o.message);
        else setRowError(o.message);
    }
  };

  const onAction = (action: RowAction, row: EntityRow, el: HTMLElement): void => {
    opener.current = el;
    setRowError(null);
    setConflict(null);
    if (action === "edit") setPending({ kind: "edit", row });
    else if (action === "restore") void run("restore", row, false);
    else setPending({ kind: "confirm", action, row });
  };

  const addButton = part.actions?.includes("add") ? (
    <Button
      variant="primary"
      onClick={(e) => { opener.current = e.currentTarget; setRowError(null); setConflict(null); setPending({ kind: "add" }); }}
      data-part="add"
    >
      <Icon id="plus" size="sm" />
      {F.add} {noun.one.toUpperCase()}
    </Button>
  ) : null;

  const selectOptions = { vehicleClass: vehicleClassNames(view) };
  const classKinds = useMemo(() => classKindsOf(view.config), [view.config]);
  const confirm = pending?.kind === "confirm" ? pending : null;
  const openWork = confirm && id === "callSigns" ? openWorkOf(confirm.row) : [];
  const dialogConflict = pending !== null && conflict !== null ? { message: conflict, onReload: reloadAfterConflict } : null;

  return (
    <div className={styles.table} data-part="table-part" data-entity={part.id}>
      <div className={styles.toolbar}>
        {addButton}
        <span className={styles.count} data-part="count">{rows.length} {rows.length === 1 ? noun.one : noun.many}</span>
      </div>
      {pending === null && conflict !== null ? <ConflictNotice message={conflict} onReload={reloadAfterConflict} /> : null}
      {rowError ? <ErrorNote message={rowError} /> : null}
      {rows.length === 0 ? (
        <EntryState kind="empty" message={stateCopy.emptyTable(label, id)} action={addButton} />
      ) : (
        <EntityTable part={part} rows={rows} classKinds={classKinds} onAction={onAction} />
      )}
      <EntityDialog
        open={pending?.kind === "add" || pending?.kind === "edit"}
        part={part}
        mode={pending?.kind === "edit" ? "edit" : "add"}
        row={pending?.kind === "edit" ? pending.row : undefined}
        selectOptions={selectOptions}
        classKinds={classKinds}
        send={send}
        onSaved={saved}
        onCancel={close}
        onReload={reloadAfterConflict}
        onSessionEnded={onSessionEnded}
        returnFocusTo={opener}
      />
      <ConfirmDialog
        open={confirm !== null}
        title={confirm ? (confirm.action === "remove" ? C.removeTitle(id, confirm.row.key) : C.retireTitle(id, confirm.row.key)) : ""}
        message={confirm
          ? confirm.required ?? (confirm.action === "remove" ? C.removeMessage(id, confirm.row.key) : C.retireMessage(id, confirm.row.key))
          : ""}
        note={confirm
          ? confirm.required ? C.requiredNote : openWork.length > 0 ? C.openWorkNote(confirm.row.key) : undefined
          : undefined}
        references={confirm ? countLines(confirm.row.refs) : null}
        openWork={openWork}
        confirmLabel={confirm?.action === "remove" ? C.confirmRemove : openWork.length > 0 || confirm?.required ? C.confirmAnyway : C.confirmRetire}
        busy={busy}
        error={dialogError}
        conflict={dialogConflict}
        onConfirm={() => {
          if (!confirm) return;
          // The dialog already listed the open work, so the administrator has confirmed it (Req 5.10).
          void run(confirm.action, confirm.row, openWork.length > 0 || confirm.required !== undefined);
        }}
        onCancel={close}
        returnFocusTo={opener}
      />
    </div>
  );
}
