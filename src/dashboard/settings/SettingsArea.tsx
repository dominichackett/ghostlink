"use client";
// Shell of the signed-in Settings Area, screen `Settings` (ghostlink-admin-maps Req 10.2, 10.5, 10.9, 10.12-10.14, 10.16,
// 10.17, 25.11). A vertical tab list names the 15 Configuration Parts plus Accounts and Audit, and the panel beside it shows the
// selected entry and scrolls inside its own frame, so the page never scrolls. The bar above shows the Configuration Version,
// the Config Source, the latest change, the signed-in Admin Username, Change password and Sign out. A banner names the Config
// Source while it is `SNAPSHOT` or `SEED_FILE`. A polite live region announces a saved change and the active version. The
// entry content is `PartView` for a part, `AccountsView` and `AuditView`. Leaving a form with unsaved changes asks first.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { formatLocalDateTime } from "../../copy/format";
import { confirmCopy as C, sourceBanner } from "../../copy/settings-forms";
import { PART_COPY } from "../../copy/settings-parts";
import { passwordLabels, settingsLabels as L } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import { Dialog } from "../../ui/primitives/Dialog";
import { Tabs, type TabSpec } from "../../ui/primitives/Tabs";
import { AdminApi, type AuditEntry } from "./admin-api";
import { AccountsView } from "./AccountsView";
import { AuditView } from "./AuditView";
import { ChangePasswordForm } from "./ChangePasswordForm";
import { ConfirmDialog } from "./ConfirmDialog";
import type { EntryContext, MetaState } from "./entry-context";
import { PART_IDS, partLabel, partOf, type PartId } from "./parts";
import { PartView } from "./PartView";
import { latestConfigChange } from "./settings-model";
import styles from "./SettingsArea.module.css";

export type EntryId = PartId | "accounts" | "audit";

/** Navigation order: the 15 parts, then Accounts and Audit (Req 10.2). */
export const ENTRY_IDS: readonly EntryId[] = [...PART_IDS, "accounts", "audit"];

export function entryLabel(id: EntryId): string {
  if (id === "accounts") return L.accountsEntry;
  if (id === "audit") return L.auditEntry;
  return partLabel(id);
}

function entrySummary(id: EntryId): string {
  if (id === "accounts") return L.accountsSummary;
  if (id === "audit") return L.auditSummary;
  return PART_COPY[id].summary;
}

/** Entries whose pane holds a table that fills the pane and scrolls inside it. */
function fills(id: EntryId): boolean {
  return id === "accounts" || id === "audit" || partOf(id)?.kind === "table";
}

/** Audit rows read to find the latest configuration change: five pages of 200 (Req 11.5). */
const LAST_CHANGE_PAGES = 5;
const AUDIT_PAGE = 200;

async function loadMeta(api: AdminApi): Promise<MetaState> {
  const config = await api.config();
  if (!config.ok) return { state: "error", error: config.error };
  const ready = (last: AuditEntry | null | "older"): MetaState => ({
    state: "ready", version: config.data.version, source: config.data.source, last, config: config.data,
  });
  let cursor: number | undefined;
  for (let page = 0; page < LAST_CHANGE_PAGES; page += 1) {
    const audit = await api.audit({ limit: AUDIT_PAGE, ...(cursor !== undefined ? { cursor } : {}) });
    if (!audit.ok) return { state: "error", error: audit.error };
    const last = latestConfigChange(audit.data.entries);
    if (last) return ready(last);
    if (audit.data.nextCursor === null) return ready(null);
    cursor = audit.data.nextCursor;
  }
  return ready("older");
}

export interface SettingsAreaProps {
  api: AdminApi;
  /** The signed-in Admin Username (Req 10.9). */
  username: string;
  /** The session ended by Sign out. */
  onSignedOut: () => void;
  /** A request answered 401, so the page returns to the sign-in form (Req 9.13). */
  onSessionEnded: () => void;
  /** Reports whether a form holds unsaved changes, so the page can ask before it leaves (Req 10.14). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Replaces the content of an entry. Tests and previews use it; the page does not. */
  renderEntry?: (entry: EntryId, ctx: EntryContext) => ReactNode;
}

type Navigation = { kind: "entry"; id: EntryId } | { kind: "sign-out" } | null;

export function SettingsArea({ api, username, onSignedOut, onSessionEnded, onDirtyChange, renderEntry }: SettingsAreaProps) {
  const [entry, setEntry] = useState<EntryId>(ENTRY_IDS[0]!);
  const [meta, setMeta] = useState<MetaState>({ state: "loading" });
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [notice, setNotice] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [dirty, setDirtyState] = useState(false);
  const [leaving, setLeaving] = useState<Navigation>(null);
  const passwordOpener = useRef<HTMLElement | null>(null);
  const leaveOpener = useRef<HTMLElement | null>(null);

  const reload = useCallback((silent?: boolean) => {
    if (!silent) setMeta({ state: "loading" });
    void loadMeta(api).then((m) => {
      if (m.state === "error" && m.error.kind === "session") onSessionEnded();
      else setMeta(m);
    });
  }, [api, onSessionEnded]);

  useEffect(() => { reload(); }, [reload]);

  const setDirty = useCallback((d: boolean) => {
    setDirtyState(d);
    onDirtyChange?.(d);
  }, [onDirtyChange]);

  // A reload or a closed tab would drop unsaved changes too (Req 10.14).
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const announce = useCallback((message: string) => setNotice(message), []);

  const doSignOut = async () => {
    setSigningOut(true);
    setError(null);
    const r = await api.signOut();
    setSigningOut(false);
    // A 401 means the session was gone already, which is what Sign out wants.
    if (r.ok || r.error.kind === "session") onSignedOut();
    else setError(L.signOutFailed(r.error.message));
  };

  const requestSignOut = (el: HTMLElement) => {
    if (dirty) {
      leaveOpener.current = el;
      setLeaving({ kind: "sign-out" });
    } else void doSignOut();
  };

  const selectEntry = (id: EntryId) => {
    if (id === entry) return;
    if (dirty) {
      // Focus goes back to the tab of the form that stays. Returning it to the tab that was pressed would select that tab
      // again, because focus selects a tab, and the question would come back.
      leaveOpener.current = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      setLeaving({ kind: "entry", id });
    } else setEntry(id);
  };

  const discard = () => {
    const target = leaving;
    // After a discard focus stays on the tab that was pressed, which is now the selected one. Sending it back to the tab of the
    // form that was left would select that tab again.
    if (target?.kind === "entry") leaveOpener.current = null;
    setLeaving(null);
    setDirty(false);
    if (target?.kind === "entry") setEntry(target.id);
    else if (target?.kind === "sign-out") void doSignOut();
  };

  const ctx: EntryContext = { api, meta, username, reload, announce, setDirty, onSessionEnded };
  const version = meta.state === "ready" ? meta.version : null;

  const content = (id: EntryId): ReactNode => {
    if (renderEntry) return renderEntry(id, ctx);
    if (id === "accounts") return <AccountsView api={api} username={username} announce={announce} onSessionEnded={onSessionEnded} />;
    if (id === "audit") return <AuditView api={api} onSessionEnded={onSessionEnded} />;
    const part = partOf(id);
    return part ? <PartView part={part} ctx={ctx} /> : null;
  };

  const tabs: TabSpec[] = ENTRY_IDS.map((id) => ({
    id,
    label: entryLabel(id),
    content: (
      <div className={styles.pane} data-entry={id} data-fill={fills(id) ? "true" : undefined}>
        <header className={styles["pane-header"]}>
          <h2 className={styles["pane-title"]}>{entryLabel(id)}</h2>
          <p className={styles["pane-summary"]}>{entrySummary(id)}</p>
        </header>
        {content(id)}
      </div>
    ),
  }));

  const source = meta.state === "ready" ? meta.source : null;
  const banner = source === "SNAPSHOT" || source === "SEED_FILE" ? source : null;

  return (
    <div className={styles.area} data-screen="Settings" data-version={version ?? undefined}>
      <div className={styles.top}>
        {banner ? (
          <p className={styles.banner} role="status" data-part="source-banner" data-source={banner}>
            <Icon id="severity-warning" size="md" />
            <span><strong>{sourceBanner.heading(banner)}</strong> {sourceBanner[banner]}</span>
          </p>
        ) : null}
        <div className={styles.bar} data-part="settings-meta">
          {meta.state === "error" ? (
            <p className={styles["meta-error"]} role="alert">
              <Icon id="severity-critical" size="md" />
              <span>{L.metaErrorMessage(meta.error.message)}</span>
              <Button onClick={() => reload()}>{L.retry}</Button>
            </p>
          ) : (
            <dl className={styles.meta}>
              <div><dt>{L.version}</dt><dd data-part="version">{meta.state === "ready" ? meta.version : L.metaLoading}</dd></div>
              <div><dt>{L.source}</dt><dd data-part="source">{meta.state === "ready" ? (meta.source ?? L.metaError) : L.metaLoading}</dd></div>
              <div>
                <dt>{L.lastChange}</dt>
                <dd data-part="last-change">
                  {meta.state !== "ready" ? L.metaLoading
                    : meta.last === "older" ? L.lastChangeOlder
                    : meta.last === null ? L.lastChangeNone
                    : `${meta.last.actorName} ${formatLocalDateTime(Date.parse(meta.last.at))}`}
                </dd>
              </div>
              <div><dt>{L.signedInAs}</dt><dd data-part="username">{username}</dd></div>
            </dl>
          )}
          <div className={styles.actions}>
            {/* The live region is always in the page, so a change of its text is announced politely (Req 10.5). */}
            <span className={styles.notice} role="status" aria-live="polite" data-part="notice">{notice}</span>
            {error ? <span className={styles["action-error"]} role="alert">{error}</span> : null}
            <Button
              onClick={(e) => { passwordOpener.current = e.currentTarget; setNotice(""); setPasswordOpen(true); }}
              data-part="change-password"
            >
              <Icon id="key-round" size="sm" />
              {L.changePassword}
            </Button>
            <Button onClick={(e) => requestSignOut(e.currentTarget)} aria-disabled={signingOut || undefined} data-part="sign-out">
              <Icon id="log-out" size="sm" />
              {L.signOut}
            </Button>
          </div>
        </div>
      </div>
      <div className={styles.body}>
        <Tabs
          tabs={tabs}
          value={entry}
          onValueChange={(id) => selectEntry(ENTRY_IDS.find((e) => e === id) ?? entry)}
          label={L.navLabel}
          orientation="vertical"
        />
      </div>
      <Dialog
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        title={passwordLabels.titleVoluntary}
        description={passwordLabels.introVoluntary}
        returnFocusTo={passwordOpener}
      >
        <ChangePasswordForm
          api={api}
          showTitle={false}
          onChanged={() => { setPasswordOpen(false); setNotice(passwordLabels.changed); }}
          onCancel={() => setPasswordOpen(false)}
          onSessionEnded={() => { setPasswordOpen(false); onSessionEnded(); }}
        />
      </Dialog>
      <ConfirmDialog
        open={leaving !== null}
        title={C.discardTitle}
        message={C.discardMessage(entryLabel(entry))}
        confirmLabel={C.discardConfirm}
        cancelLabel={C.discardCancel}
        onConfirm={discard}
        onCancel={() => setLeaving(null)}
        returnFocusTo={leaveOpener}
      />
    </div>
  );
}
