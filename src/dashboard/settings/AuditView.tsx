"use client";
// Audit view of the Settings Area (ghostlink-admin-maps Req 11.5-11.7, 10.13): the Configuration Audit Entries newest first,
// in pages of 100 (the Admin API allows 200), with the filters Configuration Part, entity key, Actor and date range. Times
// are 24-hour America/Port_of_Spain and the header says so. Old and new values carry the labels and units of the Settings
// forms. It has its own designed loading, error, offline and empty states.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { formatLocalDateTimeSeconds } from "../../copy/format";
import { auditCopy as A } from "../../copy/settings-forms";
import { Button } from "../../ui/Button";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Field, firstInvalid } from "../../ui/Field";
import { Select } from "../../ui/primitives/Select";
import { TextInput } from "../../ui/TextInput";
import type { AdminApi, AuditEntry } from "./admin-api";
import { describeAuditValue, EMPTY_FILTER, queryOf, validateFilter, type AuditFilterText } from "./audit-model";
import { classKindsOf } from "./entity-model";
import { EntryState } from "./EntryState";
import { PART_IDS, partLabel, type ClassKinds } from "./parts";
import styles from "./AuditView.module.css";

export const AUDIT_PAGE_SIZE = 100;
const ALL = "__all";

type Load =
  | { state: "loading" }
  | { state: "error"; message: string; offline: boolean }
  | { state: "ready"; entries: AuditEntry[]; next: number | null };

export interface AuditViewProps {
  api: AdminApi;
  onSessionEnded: () => void;
}

export interface AuditFiltersProps {
  filter: AuditFilterText;
  errors: { from?: string; to?: string };
  onChange: (key: keyof AuditFilterText, value: string) => void;
  onApply: () => void;
  onClear: () => void;
}

const FIELD_ORDER = ["from", "to"] as const;

/** Markup of the four filters, driven by props. */
export function AuditFilters({ filter, errors, onChange, onApply, onClear }: AuditFiltersProps) {
  const focused = firstInvalid(FIELD_ORDER, errors);
  const partOptions = [
    { value: ALL, label: A.filters.allParts },
    ...PART_IDS.map((id) => ({ value: id, label: partLabel(id) })),
    { value: "ACCOUNT", label: A.accountPart },
    { value: "AUTH", label: A.authPart },
  ];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onApply();
  };
  return (
    <form className={styles.filters} onSubmit={submit} noValidate aria-label={A.filters.label} data-part="audit-filters">
      <Field label={A.filters.part}>
        {(c) => (
          <Select
            id={c.id}
            options={partOptions}
            value={filter.part === "" ? ALL : filter.part}
            onValueChange={(v) => onChange("part", v === ALL ? "" : v)}
          />
        )}
      </Field>
      <Field label={A.filters.entity}>
        {(c) => <TextInput {...c} name="entity" value={filter.entity} onChange={(e) => onChange("entity", e.target.value)} autoComplete="off" spellCheck={false} />}
      </Field>
      <Field label={A.filters.actor}>
        {(c) => <TextInput {...c} name="actor" value={filter.actor} onChange={(e) => onChange("actor", e.target.value)} autoComplete="off" spellCheck={false} />}
      </Field>
      <Field label={A.filters.from} hint={A.filters.dateHint} error={errors.from} errorLive={focused !== "from"}>
        {(c) => <TextInput {...c} name="from" value={filter.from} onChange={(e) => onChange("from", e.target.value)} autoComplete="off" />}
      </Field>
      <Field label={A.filters.to} hint={A.filters.dateHint} error={errors.to} errorLive={focused !== "to"}>
        {(c) => <TextInput {...c} name="to" value={filter.to} onChange={(e) => onChange("to", e.target.value)} autoComplete="off" />}
      </Field>
      <div className={styles["filter-actions"]}>
        <Button variant="primary" type="submit" data-part="apply">{A.filters.apply}</Button>
        <Button onClick={onClear} data-part="clear">{A.filters.clear}</Button>
      </div>
    </form>
  );
}

export function AuditView({ api, onSessionEnded }: AuditViewProps) {
  const [draft, setDraft] = useState<AuditFilterText>(EMPTY_FILTER);
  const [applied, setApplied] = useState<AuditFilterText>(EMPTY_FILTER);
  const [errors, setErrors] = useState<{ from?: string; to?: string }>({});
  /** Cursor of each page shown so far: pages[0] is the newest page. */
  const [cursors, setCursors] = useState<Array<number | undefined>>([undefined]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const page = cursors.length - 1;
  const cursor = cursors[page];

  const fetchPage = useCallback(async (filter: AuditFilterText, at: number | undefined) => {
    setLoad({ state: "loading" });
    const r = await api.audit({ ...queryOf(filter), limit: AUDIT_PAGE_SIZE, ...(at !== undefined ? { cursor: at } : {}) });
    if (r.ok) setLoad({ state: "ready", entries: r.data.entries, next: r.data.nextCursor });
    else if (r.error.kind === "session") onSessionEnded();
    else setLoad({ state: "error", message: r.error.message, offline: r.error.kind === "network" });
  }, [api, onSessionEnded]);

  useEffect(() => { void fetchPage(applied, cursor); }, [fetchPage, applied, cursor]);

  // The unit of a call sign nominal volume follows its class, so the audit view reads the kinds once. When the read fails the
  // values show in yd³, and the page still lists the entries (haul-cubic-yards Req 8.9, 8.10).
  const [classKinds, setClassKinds] = useState<ClassKinds>({});
  useEffect(() => {
    let live = true;
    void api.config().then((r) => { if (live && r.ok) setClassKinds(classKindsOf(r.data.config)); }, () => undefined);
    return () => { live = false; };
  }, [api]);

  // The first field in error takes focus (Req 10.6, 49.2).
  useEffect(() => {
    if (!errors.from && !errors.to) return;
    rootRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const apply = (): void => {
    const e = validateFilter(draft);
    setErrors(e);
    if (e.from || e.to) return;
    setCursors([undefined]);
    setApplied(draft);
  };
  const clear = (): void => {
    setDraft(EMPTY_FILTER);
    setErrors({});
    setCursors([undefined]);
    setApplied(EMPTY_FILTER);
  };

  const columns = useMemo<DataTableColumn<AuditEntry>[]>(() => [
    { id: "version", header: A.columns.version, kind: "number", value: (r) => r.version, weight: 0.9 },
    {
      id: "at", header: A.columns.at, kind: "time", value: (r) => Date.parse(r.at),
      render: (r) => formatLocalDateTimeSeconds(Date.parse(r.at)), weight: 2,
    },
    { id: "part", header: A.columns.part, kind: "text", value: (r) => r.part, weight: 1 },
    { id: "entity", header: A.columns.entity, kind: "code", value: (r) => r.entityKey, weight: 1.2 },
    { id: "action", header: A.columns.action, kind: "text", value: (r) => r.action, weight: 0.9 },
    { id: "actor", header: A.columns.actor, kind: "text", value: (r) => r.actorName, weight: 1 },
    {
      id: "old", header: A.columns.old, kind: "text", sortable: false, value: (r) => describeAuditValue(r.part, r.oldValue, classKinds),
      render: (r) => <span title={describeAuditValue(r.part, r.oldValue, classKinds)}>{describeAuditValue(r.part, r.oldValue, classKinds)}</span>, weight: 2.5,
    },
    {
      id: "new", header: A.columns.new, kind: "text", sortable: false, value: (r) => describeAuditValue(r.part, r.newValue, classKinds),
      render: (r) => <span title={describeAuditValue(r.part, r.newValue, classKinds)}>{describeAuditValue(r.part, r.newValue, classKinds)}</span>, weight: 2.5,
    },
  ], [classKinds]);

  const filtered = Object.keys(queryOf(applied)).length > 0;
  return (
    <div className={styles.view} data-part="audit-view" ref={rootRef}>
      <p className={styles.zone} data-part="audit-zone">{A.zoneHeader}</p>
      <AuditFilters
        filter={draft}
        errors={errors}
        onChange={(k, v) => setDraft((d) => ({ ...d, [k]: v }))}
        onApply={apply}
        onClear={clear}
      />
      <div className={styles.results}>
        {load.state === "loading" ? <EntryState kind="loading" message={A.loading} /> : null}
        {load.state === "error" ? (
          <EntryState kind={load.offline ? "offline" : "error"} message={load.offline ? A.offline : A.error(load.message)} onRetry={() => void fetchPage(applied, cursor)} />
        ) : null}
        {load.state === "ready" && load.entries.length === 0 ? (
          <EntryState kind="empty" message={filtered || page > 0 ? A.empty : A.emptyNone} />
        ) : null}
        {load.state === "ready" && load.entries.length > 0 ? (
          <>
            <div className={styles.table}>
              <DataTable label="Audit" columns={columns} rows={load.entries} getRowId={(r) => String(r.id)} />
            </div>
            <div className={styles.pager} data-part="audit-pager">
              <span className={styles["page-note"]} data-part="page-note">{A.pageNote(load.entries.length, load.next !== null, page + 1)}</span>
              <Button onClick={() => { if (page > 0) setCursors((c) => c.slice(0, -1)); }} aria-disabled={page === 0 || undefined} data-part="newer">{A.previous}</Button>
              <Button onClick={() => { if (load.next !== null) setCursors((c) => [...c, load.next!]); }} aria-disabled={load.next === null || undefined} data-part="older">{A.next}</Button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
