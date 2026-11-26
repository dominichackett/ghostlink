// Reference rules of the Admin API (ghostlink-admin-maps, Req 5.10 to 5.13, 6.2 to 6.5, 7.2, 7.5).
// Pure: the service reads the counts with `ConfigRepoTransaction.countReferences` inside the change transaction
// and passes them here, so the decision and the write see the same data. `referenceKindFor` says which counts an
// operation needs, so a caller cannot forget to read them.
import type { SavedSite, SystemConfig } from "../../../config/config-schema";
import { referenceMessages } from "../../copy/terms";
import type { ReferenceCounts, ReferenceKind } from "./config-repo";

export type ReferencePart = "callSigns" | "vehicleClasses" | "sites" | "savedSites" | "returnReasons";
export type ReferenceAction = "create" | "update" | "delete" | "retire" | "restore";
/** Fields of an entity that an update tries to change and that carry rules: the permanent code, the kind, the vehicle class. */
export type ChangedField = "code" | "kind" | "vehicleClass";

/**
 * The part of a change operation that the reference rules need. It is a stand-in until `ChangeOp` of
 * `config-changes.ts` (task 5.1) lands: any `ChangeOp` should be mapped to it by `toReferenceOp` in the service.
 * `key` is the entity key as stored: call sign, class name, site code, or the decimal return reason code.
 * `changed` lists the fields an update changes (compare the stored entity with `value`).
 */
export interface ReferenceOp {
  part: ReferencePart;
  action: ReferenceAction;
  key: string;
  changed?: readonly ChangedField[];
}

export type ReferenceVerdict =
  | { ok: true; /** Set when the change is allowed only after an explicit confirmation (Req 5.10). */ confirm?: string }
  | { ok: false; status: 409 | 422; code: ReferenceRefusal; message: string; counts?: ReferenceCounts };

export type ReferenceRefusal =
  | "CALL_SIGN_REFERENCED"
  | "CALL_SIGN_OPEN_WORK"
  | "VEHICLE_CLASS_REFERENCED"
  | "PROTOCOL_SITE_FIXED"
  | "SITE_CODE_TAKEN"
  | "SITE_NAME_TAKEN"
  | "RETURN_REASON_REFERENCED";

/** The `countReferences` kind an operation needs, or undefined when the operation needs no counts. */
export function referenceKindFor(op: ReferenceOp): ReferenceKind | undefined {
  const changed = op.changed ?? [];
  switch (op.part) {
    case "callSigns":
      if (op.action === "delete") return "CALL_SIGN";
      if (op.action === "retire") return "CALL_SIGN_OPEN";
      if (op.action === "update" && changed.includes("vehicleClass")) return "CALL_SIGN_OPEN";
      return undefined;
    case "vehicleClasses":
      if (op.action === "delete" || (op.action === "update" && changed.includes("kind"))) return "VEHICLE_CLASS";
      return undefined;
    case "returnReasons":
      return op.action === "delete" ? "RETURN_REASON" : undefined;
    default:
      return undefined;
  }
}

const n = (counts: ReferenceCounts, key: string): number => counts[key] ?? 0;
const nonZero = (counts: ReferenceCounts): [string, number][] => Object.entries(counts).filter(([, v]) => v > 0);
const refuse = (
  status: 409 | 422,
  code: ReferenceRefusal,
  message: string,
  counts?: ReferenceCounts,
): ReferenceVerdict => (counts ? { ok: false, status, code, message, counts } : { ok: false, status, code, message });

/**
 * Decides whether an operation is blocked, allowed, or allowed after confirmation. A missing count is zero.
 * `referencing` optionally lists the call signs that use a vehicle class, so the message can name them (Req 7.2).
 */
export function checkReferences(
  op: ReferenceOp,
  counts: ReferenceCounts = {},
  referencing: readonly string[] = [],
): ReferenceVerdict {
  const changed = op.changed ?? [];
  switch (op.part) {
    case "callSigns": {
      if (op.action === "delete") {
        const used = nonZero(counts);
        return used.length > 0
          ? refuse(409, "CALL_SIGN_REFERENCED", referenceMessages.callSignReferenced(op.key, used), counts)
          : { ok: true };
      }
      const tickets = n(counts, "open_tickets");
      const timers = n(counts, "active_hydration_timers");
      const loads = n(counts, "open_loads");
      if (op.action === "update" && changed.includes("vehicleClass")) {
        // Req 5.13: an open load or a ticket that is not COMPLETED or CANCELLED. A timer alone does not block.
        return tickets + loads > 0
          ? refuse(409, "CALL_SIGN_OPEN_WORK", referenceMessages.callSignClassLocked(op.key, tickets, loads), counts)
          : { ok: true };
      }
      if (op.action === "retire" && tickets + timers > 0) {
        return { ok: true, confirm: referenceMessages.callSignRetireConfirm(op.key, tickets, timers) };
      }
      return { ok: true };
    }
    case "vehicleClasses": {
      const signs = n(counts, "cfg_call_signs");
      if (op.action === "delete" && signs > 0) {
        return refuse(409, "VEHICLE_CLASS_REFERENCED", referenceMessages.vehicleClassRemove(op.key, signs, referencing), counts);
      }
      if (op.action === "update" && changed.includes("kind") && signs > 0) {
        return refuse(409, "VEHICLE_CLASS_REFERENCED", referenceMessages.vehicleClassKind(op.key, signs, referencing), counts);
      }
      return { ok: true };
    }
    case "sites": {
      // The eight Protocol Sites are fixed by Frame Protocol v0x02 (Req 6.2, 6.3, 6.10).
      if (op.action === "delete") return refuse(409, "PROTOCOL_SITE_FIXED", referenceMessages.protocolSiteRemove(op.key));
      if (op.action === "create") return refuse(409, "PROTOCOL_SITE_FIXED", referenceMessages.protocolSiteAdd(op.key));
      if (op.action === "update" && (changed.includes("code") || changed.includes("kind"))) {
        return refuse(422, "PROTOCOL_SITE_FIXED", referenceMessages.protocolSiteIdentity(op.key));
      }
      return { ok: true };
    }
    case "returnReasons": {
      if (op.action === "update" && changed.includes("code")) {
        return refuse(422, "RETURN_REASON_REFERENCED", referenceMessages.returnReasonCodeFixed(op.key));
      }
      if (op.action === "delete") {
        const used = nonZero(counts);
        return used.length > 0
          ? refuse(409, "RETURN_REASON_REFERENCED", referenceMessages.returnReasonReferenced(op.key, used), counts)
          : { ok: true };
      }
      return { ok: true };
    }
    case "savedSites":
      // Saved Pour Sites carry no references: tickets store their own copy (Req 6.6). Uniqueness is `checkSavedSiteUnique`.
      return { ok: true };
  }
}

/**
 * Req 6.4 and 6.5: a Saved Pour Site code must not exist in the Sites Config Table (Protocol Sites and Saved Pour Sites),
 * and a site name must not equal the name of another site when compared without case. For `update`, the site `code`
 * itself is skipped, so an update may keep its own name. Pure: the config is not changed.
 */
export function checkSavedSiteUnique(
  config: Pick<SystemConfig, "sites" | "savedSites">,
  code: string,
  site: Pick<SavedSite, "name">,
  mode: "create" | "update" = "create",
): ReferenceVerdict {
  if (mode === "create" && (code in config.sites || code in config.savedSites)) {
    return refuse(409, "SITE_CODE_TAKEN", referenceMessages.siteCodeTaken(code));
  }
  const wanted = site.name.trim().toLowerCase();
  const others: [string, string][] = [
    ...Object.entries(config.sites).map(([c, s]): [string, string] => [c, s.name]),
    ...Object.entries(config.savedSites).map(([c, s]): [string, string] => [c, s.name]),
  ];
  const clash = others.find(([c, name]) => c !== code && name.trim().toLowerCase() === wanted);
  return clash ? refuse(409, "SITE_NAME_TAKEN", referenceMessages.siteNameTaken(site.name, clash[0])) : { ok: true };
}
