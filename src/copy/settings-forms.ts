// Text of the Settings forms, tables, dialogs, Accounts and audit views (ghostlink-admin-maps Req 5.3, 5.6, 5.10, 6.10,
// 7.1, 7.3, 10.5-10.8, 10.13, 10.14, 11.5-11.7, 25.1, 25.4-25.10). Button labels are upper case. Messages follow object,
// condition, action. One term per concept: `call sign`, `vehicle class`, `return reason`, `Temporary Password`.
// Part and field labels are in `settings-parts.ts`; the sign-in, password and Admin API messages are in `terms.ts`.
import type { PartId } from "../dashboard/settings/parts";

export const formLabels = {
  add: "ADD",
  edit: "EDIT",
  remove: "REMOVE",
  retire: "RETIRE",
  restore: "RESTORE",
  save: "SAVE",
  saving: "SAVING",
  revert: "REVERT",
  cancel: "CANCEL",
  close: "CLOSE",
  retry: "RETRY",
  reload: "RELOAD CURRENT VALUES",
  discard: "DISCARD CHANGES",
  keepEditing: "KEEP EDITING",
  working: "WORKING",
  actions: "ACTIONS",
  status: "STATUS",
  statusActive: "ACTIVE",
  statusRetired: "RETIRED",
  usedBy: "USED BY",
  yes: "YES",
  no: "NO",
  on: "ON",
  off: "OFF",
  none: "none",
  keyField: "Permanent key",
  permanentKey: "The key is permanent. To use another key, add a new entry.",
  unitTime: "HH:mm",
  protocolSiteNote: "This is a Protocol Site. Its code and type are fixed by Frame Protocol v0x02. Name, latitude and longitude can change.",
  noChanges: "No unsaved changes.",
  unsavedChanges: "Unsaved changes.",
  rowActionsLabel: (what: string, key: string) => `${what} ${key}`,
} as const;

/** Noun of the entries of a table part, for titles and empty states. */
export const ENTITY_NOUN: Readonly<Record<"vehicleClasses" | "callSigns" | "sites" | "returnReasons", { one: string; many: string }>> = {
  vehicleClasses: { one: "vehicle class", many: "vehicle classes" },
  callSigns: { one: "call sign", many: "call signs" },
  sites: { one: "site", many: "sites" },
  returnReasons: { one: "return reason", many: "return reasons" },
};

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Names of the tables and counters of a reference count, in the words of the operator. */
export const REFERENCE_NAMES: Readonly<Record<string, string>> = {
  frames: "frames",
  trucks: "trucks",
  positions: "positions",
  tonnage_log: "haul log entries", // the table keeps its name (haul-cubic-yards Req 10.5), the words say haul (Req 10.7)
  tickets: "tickets",
  pour_records: "pour records",
  hydration_timers: "hydration timers",
  alerts: "alerts",
  returned_concrete: "returned concrete records",
  volume_audit: "volume audit entries",
  cfg_call_signs: "call signs",
  open_tickets: "open tickets",
  active_hydration_timers: "active hydration timers",
  open_loads: "open loads",
};

export const stateCopy = {
  loading: (form: string) => `${form}: loading the current values. Wait a moment.`,
  error: (form: string, why: string) => `${form}: the current values could not be read. ${why}`,
  offline: (form: string) =>
    `${form}: no connection to the GhostLink server, so no values are shown. Check the network connection, then retry.`,
  emptyTable: (form: string, part: keyof typeof ENTITY_NOUN) =>
    `${form}: no ${ENTITY_NOUN[part].many} are stored. Add a ${ENTITY_NOUN[part].one}.`,
  emptyForm: (form: string) =>
    `${form}: the configuration holds no values for this form. Reload the current values. If this stays empty, check the server log.`,
  saveOffline: (form: string) =>
    `${form}: no connection to the GhostLink server, so nothing was saved. Your entries are kept. Check the network connection, then save again.`,
} as const;

export const entityDialogCopy = {
  addTitle: (part: keyof typeof ENTITY_NOUN) => `ADD ${ENTITY_NOUN[part].one.toUpperCase()}`,
  editTitle: (part: keyof typeof ENTITY_NOUN, key: string) => `EDIT ${ENTITY_NOUN[part].one.toUpperCase()} ${key}`,
  addDescription: (part: keyof typeof ENTITY_NOUN) =>
    `Enter the ${ENTITY_NOUN[part].one} and its values. The key cannot change after it is saved.`,
  editDescription: (part: keyof typeof ENTITY_NOUN, key: string) =>
    `Change the values of ${ENTITY_NOUN[part].one} ${key}. The key is permanent.`,
  /** Hint under the key field of a new entry. */
  keyHint: {
    vehicleClasses: "Any name. Names are compared exactly.",
    callSigns: "1 to 8 characters of A to Z, 0 to 9 and hyphen. Lowercase letters become uppercase.",
    sites: "1 to 32 characters of A to Z, 0 to 9 and underscore. Lowercase letters become uppercase.",
    returnReasons: "A whole number from 1 to 255 (0x01 to 0xFF). It is the code the frame carries.",
  } as const,
  keyEmpty: (label: string) => `${label} is empty. Enter a ${label.toLowerCase()}.`,
  keyInvalid: (label: string, rule: string) => `${label} is not accepted. ${rule}`,
  fieldEmpty: (label: string, unit: string | undefined) =>
    `${label} is empty. Enter a value${unit ? ` in ${unit}` : ""}.`,
  numberInvalid: (label: string, unit: string | undefined, decimals: number) =>
    `${label} is not a number${unit ? ` in ${unit}` : ""}. Enter ${decimals > 0 ? `digits with at most ${decimals} after the point, for example ${(18.5).toFixed(Math.min(decimals, 1))}` : "a whole number"}.`,
  numberRange: (label: string, range: string) => `${label} is outside the range ${range}. Enter a value in that range.`,
  textTooLong: (label: string, max: number) => `${label} is longer than ${max} characters. Shorten it.`,
  timeInvalid: (label: string) => `${label} is not a time. Enter 24-hour time as HH:mm, for example 05:45.`,
  selectEmpty: (label: string) => `${label} is not chosen. Choose one.`,
  formError: "Some values are not accepted. Correct the marked fields, then save again.",
  sessionEnded: "The administrator session ended. Sign in again.",
  notSaved: "Nothing was saved.",
} as const;

export const confirmCopy = {
  removeTitle: (part: keyof typeof ENTITY_NOUN, key: string) => `REMOVE ${ENTITY_NOUN[part].one.toUpperCase()} ${key}?`,
  retireTitle: (part: keyof typeof ENTITY_NOUN, key: string) => `RETIRE ${ENTITY_NOUN[part].one.toUpperCase()} ${key}?`,
  removeMessage: (part: keyof typeof ENTITY_NOUN, key: string) =>
    `${cap(ENTITY_NOUN[part].one)} ${key} is deleted from the configuration. This cannot be undone. Stored records are not changed.`,
  retireMessage: (part: keyof typeof ENTITY_NOUN, key: string) =>
    part === "callSigns"
      ? `Call sign ${key} leaves the call sign list of the Driver App and the ticket target list. Stored records keep it, and the Kiro Crew Agent still processes its frames. Restore brings it back.`
      : `Return reason ${key} leaves the selection lists. Stored records keep its label. Restore brings it back.`,
  /** Heading of the list of counted references. */
  referencesHeading: "References counted by the server",
  openWorkHeading: "Open work of this call sign",
  noReferences: "No stored record refers to it.",
  openWorkNote: (key: string) =>
    `Call sign ${key} has open work. Retiring it does not cancel the tickets or stop the timers. Confirm to retire it anyway.`,
  requiredNote: "The server asks for a confirmation before it applies this change.",
  confirmRemove: "REMOVE",
  confirmRetire: "RETIRE",
  confirmAnyway: "RETIRE ANYWAY",
  cancel: "CANCEL",
  working: "WORKING",
  countsAre: "Counts are read from the server when this page loads or reloads.",
  discardTitle: "DISCARD UNSAVED CHANGES?",
  discardMessage: (form: string) => `${form} has changes that are not saved. Leaving discards them.`,
  discardConfirm: "DISCARD CHANGES",
  discardCancel: "KEEP EDITING",
} as const;

export const conflictCopy = {
  heading: "THE CONFIGURATION CHANGED",
  reload: "RELOAD CURRENT VALUES",
  reloadNote: "Nothing was saved. Reloading replaces the values on screen with the current ones.",
} as const;

export const formCopy = {
  saved: (version: number) => `Configuration changed. Version ${version} is active.`,
  savedNothing: (version: number) => `No value changed. Version ${version} stays active.`,
  partial: (done: number, total: number, failedLabel: string) =>
    `${done} of ${total} changes were saved. ${failedLabel} was not saved. Correct it and save again.`,
  entityLegend: (part: PartId, key: string): string => {
    if (part === "lowStock") return key.replace("|", ", ");
    return key;
  },
  validationSummary: "Some values are not accepted. Correct the marked fields, then save again.",
  booleanOn: "ON",
  booleanOff: "OFF",
  hintRange: (range: string) => `Allowed: ${range}.`,
  hintNone: "",
} as const;

export const accountsCopy = {
  create: "CREATE ACCOUNT",
  columns: {
    username: "ADMIN USERNAME",
    enabled: "ENABLED",
    mustChange: "MUST CHANGE PASSWORD",
    lockout: "LOCKED UNTIL",
    lastSignIn: "LAST SIGN-IN",
    createdBy: "CREATED BY",
    actions: "ACTIONS",
  },
  never: "never",
  notLocked: "not locked",
  you: "YOU",
  enable: "ENABLE",
  disable: "DISABLE",
  resetPassword: "RESET PASSWORD",
  delete: "DELETE",
  // States
  loading: "Accounts: loading the administrator accounts. Wait a moment.",
  error: (why: string) => `Accounts: the administrator accounts could not be read. ${why}`,
  offline: "Accounts: no connection to the GhostLink server, so no accounts are shown. Check the network connection, then retry.",
  empty: "Accounts: no administrator account exists. Run npm run admin:create on the server PC.",
  // Create dialog
  createTitle: "CREATE ACCOUNT",
  createDescription: "The new account starts with a Temporary Password that you give to the administrator. They must change it at the first sign-in.",
  usernameLabel: "Admin username",
  usernameHint: "3 to 32 characters of a to z, 0 to 9, dot, underscore and hyphen, starting with a letter or digit. Not system or host-cli. Uppercase letters become lowercase.",
  usernameEmpty: "Admin username is empty. Enter an admin username.",
  usernameInvalid: "Admin username is not accepted. Use 3 to 32 characters of a to z, 0 to 9, dot, underscore and hyphen, starting with a letter or digit.",
  creating: "CREATING",
  // Enable/disable
  disableTitle: (name: string) => `DISABLE ACCOUNT ${name}?`,
  enableTitle: (name: string) => `ENABLE ACCOUNT ${name}?`,
  deleteTitle: (name: string) => `DELETE ACCOUNT ${name}?`,
  resetTitle: (name: string) => `RESET PASSWORD OF ${name}?`,
  disableMessage: (name: string) =>
    `Account ${name} can no longer sign in, and its sessions end now. Enable it again to restore access.`,
  enableMessage: (name: string) => `Account ${name} can sign in again with its current password.`,
  deleteMessage: (name: string) =>
    `Account ${name} and its sessions are deleted. Its name stays in the audit entries. This cannot be undone.`,
  resetMessage: (name: string) =>
    `A new Temporary Password replaces the password of ${name}. Its sessions end and its lockout is cleared. The administrator must change the password at the next sign-in.`,
  /** The own account: the confirmation names the sign-out (Req 25.10). */
  ownDisableMessage: (name: string) =>
    `Account ${name} is the account you are signed in with. Disabling it signs you out now, and you cannot sign in with it again until another administrator enables it.`,
  ownDeleteMessage: (name: string) =>
    `Account ${name} is the account you are signed in with. Deleting it signs you out now, and it cannot be used again. Its name stays in the audit entries.`,
  confirmDisable: "DISABLE",
  confirmEnable: "ENABLE",
  confirmDelete: "DELETE",
  confirmReset: "RESET PASSWORD",
  confirmOwnDisable: "DISABLE AND SIGN OUT",
  confirmOwnDelete: "DELETE AND SIGN OUT",
  lastAdmin: "At least one enabled administrator must remain. Enable or create another account first.",
  saved: (what: string) => what,
  createdNotice: (name: string) => `Account ${name} created. Hand over the Temporary Password.`,
  disabledNotice: (name: string) => `Account ${name} disabled.`,
  enabledNotice: (name: string) => `Account ${name} enabled.`,
  deletedNotice: (name: string) => `Account ${name} deleted.`,
  resetNotice: (name: string) => `Password of ${name} reset.`,
} as const;

export const tempPasswordCopy = {
  titleCreated: (name: string) => `TEMPORARY PASSWORD FOR ${name}`,
  titleReset: (name: string) => `NEW TEMPORARY PASSWORD FOR ${name}`,
  description: (name: string) =>
    `Give this Temporary Password to ${name}. They must change it at the first sign-in.`,
  label: "Temporary Password",
  once: "This Temporary Password is shown once. It cannot be shown again after you close this dialog. Copy it now.",
  copy: "COPY",
  copied: "Copied to the clipboard.",
  copyFailed: "The browser did not allow copying. Select the Temporary Password and copy it by hand.",
  /** Named differently from the Close control of the dialog frame, so two buttons do not share one name. */
  close: "DONE",
} as const;

export const auditCopy = {
  zoneHeader: "Times are 24-hour, America/Port_of_Spain (UTC-4).",
  columns: {
    version: "VERSION",
    at: "TIME (AST)",
    part: "PART",
    entity: "ENTITY",
    action: "ACTION",
    actor: "ACTOR",
    old: "OLD VALUE",
    new: "NEW VALUE",
  },
  filters: {
    label: "Audit filters",
    part: "Part",
    entity: "Entity key",
    actor: "Actor",
    from: "From date",
    to: "To date",
    allParts: "All parts",
    apply: "APPLY FILTERS",
    clear: "CLEAR FILTERS",
    dateHint: "YYYY-MM-DD in America/Port_of_Spain.",
    dateInvalid: (label: string) => `${label} is not a date. Enter it as YYYY-MM-DD, for example 2025-03-12.`,
    dateOrder: "From date is after To date. Enter a From date that is the same day or earlier.",
  },
  next: "OLDER ENTRIES",
  previous: "NEWER ENTRIES",
  pageNote: (shown: number, more: boolean, page: number) =>
    `Page ${page}: ${shown} ${shown === 1 ? "entry" : "entries"}, newest first${more ? ". Older entries follow." : ". No older entries."}`,
  loading: "Audit: loading the audit entries. Wait a moment.",
  error: (why: string) => `Audit: the audit entries could not be read. ${why}`,
  offline: "Audit: no connection to the GhostLink server, so no entries are shown. Check the network connection, then retry.",
  empty: "Audit: no audit entry matches the filters. Change or clear the filters.",
  emptyNone: "Audit: no change has been recorded yet.",
  noValue: "none",
  accountPart: "ACCOUNT",
  authPart: "AUTH",
} as const;

export const sourceBanner = {
  SNAPSHOT: "The active configuration was loaded from the Last Known Configuration Snapshot, not from the database tables. Check the server log for the reason before you change anything.",
  SEED_FILE: "The active configuration was loaded from the Seed File config/system-config.ts, not from the database tables. No usable snapshot existed. Check the server log for the reason before you change anything.",
  heading: (source: string) => `CONFIG SOURCE ${source}`,
} as const;
