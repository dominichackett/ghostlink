import { SettingsRoot } from "../../../dashboard/settings/SettingsRoot";

/** A page title of its own, so the tab and a screen reader tell Settings from the console (WCAG 2.4.2). */
export const metadata = { title: "Settings - GhostLink" };

export default function SettingsPage() {
  return <SettingsRoot />;
}
