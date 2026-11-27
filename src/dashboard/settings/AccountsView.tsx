"use client";
// Accounts section of the Settings Area (ghostlink-admin-maps Req 25.1, 25.3-25.8, 25.10): the Admin Accounts with their
// enabled state, must-change-password state, Lockout end time, last sign-in time and creating actor, and dialogs to create an
// account, enable or disable it, reset its password and delete it. A Temporary Password comes back once, in
// `TempPasswordDialog`, and is dropped when that dialog closes. Disabling or deleting the own account names the
// consequence that the administrator is signed out. A refusal to remove the last enabled administrator shows on the dialog.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { formatLocalDateTimeSeconds } from "../../copy/format";
import { accountsCopy as A, formLabels as F } from "../../copy/settings-forms";
import { Button } from "../../ui/Button";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Field } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { Dialog } from "../../ui/primitives/Dialog";
import { TextInput } from "../../ui/TextInput";
import { validateUsername } from "../../server/admin/username";
import type { AccountRow, AdminApi, AdminError } from "./admin-api";
import { ConfirmDialog } from "./ConfirmDialog";
import { EntryState } from "./EntryState";
import { ErrorNote } from "./Notices";
import { TempPasswordDialog } from "./TempPasswordDialog";
import styles from "./AccountsView.module.css";

type RowAction = "enable" | "disable" | "delete" | "reset";

type Dialogs =
  | { kind: "create" }
  | { kind: RowAction; row: AccountRow }
  | null;

type Load =
  | { state: "loading" }
  | { state: "error"; error: AdminError }
  | { state: "ready"; rows: AccountRow[] };

export interface AccountsViewProps {
  api: AdminApi;
  /** The signed-in Admin Username. */
  username: string;
  /** Says through the live region what happened. */
  announce: (message: string) => void;
  /** A request answered 401, or the own account was disabled or deleted: the page returns to the sign-in form. */
  onSessionEnded: () => void;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The Lockout end time as text, or `not locked` when none is set or it has passed. */
export function lockoutText(row: AccountRow, nowMs: number): string {
  const ms = row.lockedUntil ? Date.parse(row.lockedUntil) : NaN;
  return Number.isFinite(ms) && ms > nowMs ? formatLocalDateTimeSeconds(ms) : A.notLocked;
}

/** The message and button of the confirmation of a row action. The own account names the sign-out (Req 25.10). */
export function confirmFor(action: RowAction, name: string, own: boolean): { title: string; message: string; label: string; danger: boolean } {
  switch (action) {
    case "disable":
      return { title: A.disableTitle(name), message: own ? A.ownDisableMessage(name) : A.disableMessage(name), label: own ? A.confirmOwnDisable : A.confirmDisable, danger: true };
    case "delete":
      return { title: A.deleteTitle(name), message: own ? A.ownDeleteMessage(name) : A.deleteMessage(name), label: own ? A.confirmOwnDelete : A.confirmDelete, danger: true };
    case "reset":
      return { title: A.resetTitle(name), message: A.resetMessage(name), label: A.confirmReset, danger: true };
    case "enable":
      return { title: A.enableTitle(name), message: A.enableMessage(name), label: A.confirmEnable, danger: false };
  }
}

export interface CreateFormViewProps {
  username: string;
  onUsernameChange: (v: string) => void;
  error?: string;
  formError?: string | null;
  busy: boolean;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Markup of the create dialog body. */
export function CreateFormView({ username, onUsernameChange, error, formError, busy, onSubmit, onCancel }: CreateFormViewProps) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit();
  };
  return (
    <form className={styles.form} onSubmit={submit} noValidate data-part="create-form">
      <Field label={A.usernameLabel} hint={A.usernameHint} error={error} errorLive={false}>
        {(c) => (
          <TextInput
            {...c}
            name="username"
            value={username}
            onChange={(e) => onUsernameChange(e.target.value.toLowerCase())}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={32}
          />
        )}
      </Field>
      {formError ? <ErrorNote message={formError} /> : null}
      <div className={styles.actions}>
        <Button onClick={onCancel} data-part="cancel">{F.cancel}</Button>
        <Button variant="primary" type="submit" aria-disabled={busy || undefined} data-part="create">{busy ? A.creating : A.create}</Button>
      </div>
    </form>
  );
}

function CreateDialogBody({ api, onCreated, onCancel, onSessionEnded }: {
  api: AdminApi;
  onCreated: (account: AccountRow, password: string) => void;
  onCancel: () => void;
  onSessionEnded: () => void;
}) {
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // The field in error takes focus (Req 10.6, 49.2).
  useEffect(() => {
    if (error) rootRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [error]);

  const submit = async (): Promise<void> => {
    setFormError(null);
    const name = username.trim();
    if (name === "") { setError(A.usernameEmpty); return; }
    const v = validateUsername(name);
    if (!v.ok && v.rule === "pattern") { setError(A.usernameInvalid); return; }
    setError(undefined);
    setBusy(true);
    const r = await api.createAccount(v.ok ? v.username : name);
    setBusy(false);
    if (r.ok) { onCreated(r.data.account, r.data.temporaryPassword); return; }
    const e = r.error;
    if (e.kind === "session") { onSessionEnded(); return; }
    if (e.field === "username" || e.code === "DUPLICATE" || e.code === "RESERVED" || e.code === "USERNAME_INVALID") setError(e.message);
    else setFormError(e.message);
  };

  return (
    <div ref={rootRef}>
      <CreateFormView
        username={username}
        onUsernameChange={setUsername}
        error={error}
        formError={formError}
        busy={busy}
        onSubmit={() => void submit()}
        onCancel={onCancel}
      />
    </div>
  );
}

export function AccountsView({ api, username, announce, onSessionEnded }: AccountsViewProps) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // The Temporary Password lives here only while its dialog is open. `closeSecret` drops it.
  const [secret, setSecret] = useState<{ username: string; kind: "created" | "reset"; password: string } | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const fetchRows = useCallback(async (silent: boolean): Promise<void> => {
    if (!silent) setLoad({ state: "loading" });
    const r = await api.listAccounts();
    if (r.ok) setLoad({ state: "ready", rows: r.data });
    else if (r.error.kind === "session") onSessionEnded();
    else setLoad({ state: "error", error: r.error });
  }, [api, onSessionEnded]);

  useEffect(() => { void fetchRows(false); }, [fetchRows]);

  const closeDialog = (): void => {
    setDialog(null);
    setDialogError(null);
  };
  const closeSecret = (): void => setSecret(null);

  const open = (kind: Dialogs, el: HTMLElement): void => {
    opener.current = el;
    setDialogError(null);
    setDialog(kind);
  };

  const run = async (action: RowAction, row: AccountRow): Promise<void> => {
    setBusy(true);
    setDialogError(null);
    const own = same(row.username, username);
    const r =
      action === "reset" ? await api.resetPassword(row.username)
        : action === "delete" ? await api.deleteAccount(row.username)
          : await api.setEnabled(row.username, action === "enable");
    setBusy(false);
    if (!r.ok) {
      if (r.error.kind === "session") onSessionEnded();
      else setDialogError(r.error.message); // the 409 of the last enabled administrator is shown here (Req 25.8)
      return;
    }
    closeDialog();
    if (own && (action === "disable" || action === "delete")) {
      // The server ended every session of the account.
      onSessionEnded();
      return;
    }
    if (action === "reset" && typeof r.data === "object" && "temporaryPassword" in r.data) {
      setSecret({ username: row.username, kind: "reset", password: r.data.temporaryPassword });
      announce(A.resetNotice(row.username));
    } else {
      announce(action === "disable" ? A.disabledNotice(row.username) : action === "enable" ? A.enabledNotice(row.username) : A.deletedNotice(row.username));
    }
    void fetchRows(true);
  };

  const columns = useMemo<DataTableColumn<AccountRow>[]>(() => {
    const act = (action: RowAction, label: string, row: AccountRow) => (
      <Button
        key={action}
        className={styles["row-action"]}
        data-action={action}
        aria-label={`${label} ${row.username}`}
        onClick={(e) => open({ kind: action, row }, e.currentTarget)}
      >
        {label}
      </Button>
    );
    return [
      {
        id: "username", header: A.columns.username, kind: "code", value: (r) => r.username, weight: 1.6,
        render: (r) => (
          <span className={styles.name}>
            {r.username}
            {same(r.username, username) ? <span className={styles.you} data-part="you">{A.you}</span> : null}
          </span>
        ),
      },
      { id: "enabled", header: A.columns.enabled, kind: "text", value: (r) => (r.enabled ? F.yes : F.no), weight: 0.8 },
      { id: "mustChange", header: A.columns.mustChange, kind: "text", value: (r) => (r.mustChangePassword ? F.yes : F.no), weight: 1.3 },
      {
        id: "lockout", header: A.columns.lockout, kind: "time", value: (r) => lockoutText(r, Date.now()), weight: 1.5,
      },
      {
        id: "lastSignIn", header: A.columns.lastSignIn, kind: "time", weight: 1.5,
        value: (r) => (r.lastSignInAt ? Date.parse(r.lastSignInAt) : null),
        render: (r) => (r.lastSignInAt ? formatLocalDateTimeSeconds(Date.parse(r.lastSignInAt)) : A.never),
      },
      { id: "createdBy", header: A.columns.createdBy, kind: "text", value: (r) => r.createdBy, weight: 1.1 },
      {
        id: "actions", header: A.columns.actions, kind: "text", sortable: false, value: () => "", weight: 2.8,
        render: (r) => (
          <span className={styles.actions}>
            {act(r.enabled ? "disable" : "enable", r.enabled ? A.disable : A.enable, r)}
            {same(r.username, username) ? null : act("reset", A.resetPassword, r)}
            {act("delete", A.delete, r)}
          </span>
        ),
      },
    ];
  }, [username]);

  const confirm = dialog && dialog.kind !== "create" ? dialog : null;
  const info = confirm ? confirmFor(confirm.kind, confirm.row.username, same(confirm.row.username, username)) : null;

  return (
    <div className={styles.view} data-part="accounts-view">
      {load.state === "loading" ? <EntryState kind="loading" message={A.loading} /> : null}
      {load.state === "error" ? (
        <EntryState
          kind={load.error.kind === "network" ? "offline" : "error"}
          message={load.error.kind === "network" ? A.offline : A.error(load.error.message)}
          onRetry={() => void fetchRows(false)}
        />
      ) : null}
      {load.state === "ready" ? (
        <>
          <div className={styles.toolbar}>
            <Button variant="primary" onClick={(e) => open({ kind: "create" }, e.currentTarget)} data-part="create-account">
              <Icon id="plus" size="sm" />
              {A.create}
            </Button>
            <span className={styles.count} data-part="count">{load.rows.length} {load.rows.length === 1 ? "account" : "accounts"}</span>
          </div>
          {load.rows.length === 0 ? (
            <EntryState kind="empty" message={A.empty} />
          ) : (
            <div className={styles.table}>
              <DataTable label="Accounts" columns={columns} rows={load.rows} getRowId={(r) => r.username} initialSort={{ id: "username" }} />
            </div>
          )}
        </>
      ) : null}

      <Dialog
        open={dialog?.kind === "create"}
        onOpenChange={(o) => { if (!o) closeDialog(); }}
        title={A.createTitle}
        description={A.createDescription}
        returnFocusTo={opener}
      >
        {dialog?.kind === "create" ? (
          <CreateDialogBody
            api={api}
            onCancel={closeDialog}
            onSessionEnded={onSessionEnded}
            onCreated={(account, password) => {
              closeDialog();
              setSecret({ username: account.username, kind: "created", password });
              announce(A.createdNotice(account.username));
              void fetchRows(true);
            }}
          />
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={confirm !== null}
        title={info?.title ?? ""}
        message={info?.message ?? ""}
        confirmLabel={info?.label ?? ""}
        variant={info?.danger === false ? "primary" : "danger"}
        busy={busy}
        error={dialogError}
        onConfirm={() => { if (confirm) void run(confirm.kind, confirm.row); }}
        onCancel={closeDialog}
        returnFocusTo={opener}
      />

      <TempPasswordDialog secret={secret} onClose={closeSecret} returnFocusTo={opener} />
    </div>
  );
}
