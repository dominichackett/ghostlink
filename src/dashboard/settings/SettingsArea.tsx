"use client";
// Shell of the signed-in Settings Area, screen `Settings` (ghostlink-admin-maps Req 10.2, 10.9, 10.16, 10.17, 25.11). A
// vertical tab list names the 15 Configuration Parts plus Accounts and Audit, and the panel beside it shows the selected
// entry and scrolls inside its own frame, so the page never scrolls. The bar above shows the Configuration Version, the
// Config Source, the latest change, the signed-in Admin Username, Change password and Sign out. The forms of the parts, the
// Accounts section and the audit view plug in through `renderEntry`; an entry without one shows that its form is not part
// of this version.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { formatLocalDateTime } from "../../copy/format";
import { PART_COPY } from "../../copy/settings-parts";
import { passwordLabels, settingsLabels as L } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import { Dialog } from "../../ui/primitives/Dialog";
import { Tabs, type TabSpec } from "../../ui/primitives/Tabs";
import { AdminApi, type AdminError, type AuditEntry, type ConfigSource } from "./admin-api";
import { ChangePasswordForm } from "./ChangePasswordForm";
import { PART_IDS, partLabel, type PartId } from "./parts";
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

/** Audit rows read to find the latest configuration change: five pages of 200 (Req 11.5). */
const LAST_CHANGE_PAGES = 5;
const AUDIT_PAGE = 200;

type Meta =
  | { state: "loading" }
  | { state: "error"; error: AdminError }
  | { state: "ready"; version: number; source: ConfigSource | null; last: AuditEntry | null | "older" };

async function loadMeta(api: AdminApi): Promise<Meta> {
  const config = await api.config();
  if (!config.ok) return { state: "error", error: config.error };
  let cursor: number | undefined;
  for (let page = 0; page < LAST_CHANGE_PAGES; page += 1) {
    const audit = await api.audit({ limit: AUDIT_PAGE, ...(cursor !== undefined ? { cursor } : {}) });
    if (!audit.ok) return { state: "error", error: audit.error };
    const last = latestConfigChange(audit.data.entries);
    if (last) return { state: "ready", version: config.data.version, source: config.data.source, last };
    if (audit.data.nextCursor === null) return { state: "ready", version: config.data.version, source: config.data.source, last: null };
    cursor = audit.data.nextCursor;
  }
  return { state: "ready", version: config.data.version, source: config.data.source, last: "older" };
}

export interface SettingsAreaProps {
  api: AdminApi;
  /** The signed-in Admin Username (Req 10.9). */
  username: string;
  /** The session ended by Sign out. */
  onSignedOut: () => void;
  /** A request answered 401, so the page returns to the sign-in form (Req 9.13). */
  onSessionEnded: () => void;
  /** The form or view of an entry. Without it the entry shows that its form is not part of this version. */
  renderEntry?: (entry: EntryId, meta: { version: number | null; reload: () => void }) => ReactNode;
}

export function SettingsArea({ api, username, onSignedOut, onSessionEnded, renderEntry }: SettingsAreaProps) {
  const [entry, setEntry] = useState<EntryId>(ENTRY_IDS[0]!);
  const [meta, setMeta] = useState<Meta>({ state: "loading" });
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const passwordOpener = useRef<HTMLElement | null>(null);

  const reload = useCallback(() => {
    setMeta({ state: "loading" });
    void loadMeta(api).then((m) => {
      if (m.state === "error" && m.error.kind === "session") onSessionEnded();
      else setMeta(m);
    });
  }, [api, onSessionEnded]);

  useEffect(() => { reload(); }, [reload]);

  const signOut = async () => {
    setSigningOut(true);
    setError(null);
    const r = await api.signOut();
    setSigningOut(false);
    // A 401 means the session was gone already, which is what Sign out wants.
    if (r.ok || r.error.kind === "session") onSignedOut();
    else setError(L.signOutFailed(r.error.message));
  };

  const version = meta.state === "ready" ? meta.version : null;
  const tabs: TabSpec[] = ENTRY_IDS.map((id) => ({
    id,
    label: entryLabel(id),
    content: (
      <div className={styles.pane} data-entry={id}>
        <header className={styles["pane-header"]}>
          <h2 className={styles["pane-title"]}>{entryLabel(id)}</h2>
          <p className={styles["pane-summary"]}>{entrySummary(id)}</p>
        </header>
        {renderEntry?.(id, { version, reload }) ?? (
          <p className={styles.state} role="status" data-state="missing">
            <Icon id="severity-info" size="md" />
            <span>{L.entryMissing(entryLabel(id))}</span>
          </p>
        )}
      </div>
    ),
  }));

  return (
    <div className={styles.area} data-screen="Settings">
      <div className={styles.bar} data-part="settings-meta">
        {meta.state === "error" ? (
          <p className={styles["meta-error"]} role="alert">
            <Icon id="severity-critical" size="md" />
            <span>{L.metaErrorMessage(meta.error.message)}</span>
            <Button onClick={reload}>{L.retry}</Button>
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
          {notice ? <span className={styles.notice} role="status" data-part="notice">{notice}</span> : null}
          {error ? <span className={styles["action-error"]} role="alert">{error}</span> : null}
          <Button
            onClick={(e) => { passwordOpener.current = e.currentTarget; setNotice(null); setPasswordOpen(true); }}
            data-part="change-password"
          >
            <Icon id="key-round" size="sm" />
            {L.changePassword}
          </Button>
          <Button onClick={() => void signOut()} aria-disabled={signingOut || undefined} data-part="sign-out">
            <Icon id="log-out" size="sm" />
            {L.signOut}
          </Button>
        </div>
      </div>
      <div className={styles.body}>
        <Tabs tabs={tabs} value={entry} onValueChange={(id) => setEntry(ENTRY_IDS.find((e) => e === id) ?? entry)} label={L.navLabel} orientation="vertical" />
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
    </div>
  );
}
