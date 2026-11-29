/**
 * Screen registry for the UI quality gates (Req 50.1, 50.2, 50.3, 50.4, 50.8).
 *
 * Each screen has an id and the path of its module file, relative to the repository root.
 * `scripts/check-ui-review.ts` requires a ticked record `docs/ui-review/<id>.md` for every
 * screen whose module file exists. Axe and visual regression specs iterate this list.
 */

export type ScreenApp = "driver" | "dashboard";

export interface ScreenEntry {
  readonly id: string;
  readonly app: ScreenApp;
  /** Module path relative to the repository root. */
  readonly module: string;
}

export const SCREENS: readonly ScreenEntry[] = [
  // Driver App
  { id: "CallSignSelect", app: "driver", module: "src/driver/ui/CallSignSelect.tsx" },
  { id: "Main", app: "driver", module: "src/driver/ui/Main.tsx" },
  { id: "HaulEntry", app: "driver", module: "src/driver/ui/HaulEntry.tsx" },
  { id: "PlantPicker", app: "driver", module: "src/driver/ui/PlantPicker.tsx" },
  { id: "PourEntry", app: "driver", module: "src/driver/ui/PourEntry.tsx" },
  { id: "NoTicketNotice", app: "driver", module: "src/driver/ui/NoTicketNotice.tsx" },
  { id: "Directions", app: "driver", module: "src/driver/ui/Directions.tsx" },
  { id: "CancelNotice", app: "driver", module: "src/driver/ui/CancelNotice.tsx" },
  { id: "TicketView", app: "driver", module: "src/driver/ui/TicketView.tsx" },
  { id: "MenuSheet", app: "driver", module: "src/driver/ui/MenuSheet.tsx" },
  { id: "AudioFault", app: "driver", module: "src/driver/ui/AudioFault.tsx" },
  // Dispatch Dashboard
  { id: "Console", app: "dashboard", module: "src/dashboard/console/Console.tsx" },
  { id: "TicketForm", app: "dashboard", module: "src/dashboard/panels/TicketForm.tsx" },
  { id: "TicketDetail", app: "dashboard", module: "src/dashboard/panels/TicketDetail.tsx" },
  {
    id: "VolumeCorrectionDialog",
    app: "dashboard",
    module: "src/dashboard/panels/VolumeCorrectionDialog.tsx",
  },
  {
    id: "TonnageCorrectionDialog",
    app: "dashboard",
    module: "src/dashboard/panels/TonnageCorrectionDialog.tsx",
  },
  { id: "ShortcutHelp", app: "dashboard", module: "src/ui/alerts/ShortcutHelp.tsx" },
  // Settings Area (ghostlink-admin-maps tasks 17.3 to 17.5). Reached at /dashboard/settings.
  { id: "SettingsSignIn", app: "dashboard", module: "src/dashboard/settings/SignInForm.tsx" },
  { id: "SettingsPassword", app: "dashboard", module: "src/dashboard/settings/ChangePasswordForm.tsx" },
  { id: "Settings", app: "dashboard", module: "src/dashboard/settings/SettingsArea.tsx" },
  // Remove, Retire, discard and Accounts confirmations of the Settings Area (task 17.6). The add and edit dialog, the
  // Temporary Password dialog and the tables are parts of Settings and are reviewed in its record.
  { id: "SettingsConfirm", app: "dashboard", module: "src/dashboard/settings/ConfirmDialog.tsx" },
];
