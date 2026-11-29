import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { adminMessages, passwordLabels, settingsLabels, signInLabels } from "../../src/copy/terms";
import type { AdminError, AdminStatus, ApiResult, AuditEntry } from "../../src/dashboard/settings/admin-api";
import {
  ChangePasswordFormView, validatePasswordChange, type ChangePasswordFormViewProps,
} from "../../src/dashboard/settings/ChangePasswordForm";
import { latestConfigChange, passwordErrorFields, rootView } from "../../src/dashboard/settings/settings-model";
import { SignInFormView, validateSignIn, type SignInFormViewProps } from "../../src/dashboard/settings/SignInForm";
import { describeFailure } from "../../src/dashboard/settings/admin-api";
import { REFERENCE_NAMES } from "../../src/copy/settings-forms";
import { SCREENS } from "../../src/design/screens";
import { existsSync } from "node:fs";

// Markup of the sign-in and password forms and the decisions of the Settings Area (ghostlink-admin-maps tasks 17.3, 17.4, 17.5).

const NOW = Date.parse("2025-03-12T18:32:07Z");
const noop = () => undefined;

function signIn(over: Partial<SignInFormViewProps> = {}): string {
  return renderToStaticMarkup(createElement(SignInFormView, {
    username: "", password: "", onUsernameChange: noop, onPasswordChange: noop, onSubmit: noop, ...over,
  }));
}

function password(over: Partial<ChangePasswordFormViewProps> = {}): string {
  return renderToStaticMarkup(createElement(ChangePasswordFormView, {
    values: { current: "", next: "", repeat: "" }, onChange: noop, onSubmit: noop, ...over,
  }));
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("sign-in form (task 17.3)", () => {
  it("shows the Admin username and password fields and the SIGN IN button", () => {
    const html = signIn();
    expect(html).toContain('data-screen="SettingsSignIn"');
    expect(html).toContain(`>${signInLabels.username}<`);
    expect(html).toContain(`>${signInLabels.password}<`);
    expect(html.toLowerCase()).toContain('autocomplete="username"');
    expect(html).toMatch(/<input[^>]*type="password"/);
    expect(html).toMatch(/<input[^>]*name="password"/);
    expect(text(html)).toContain(signInLabels.submit);
    expect(html).not.toContain('role="alert"');
  });

  it("shows the same generic message for every 401, so the form does not tell which part was wrong", () => {
    const messages = [{ error: "Unknown user" }, { error: "Disabled" }, { error: "Bad password" }].map((b) => {
      const error = describeFailure(401, b, null, "signin", NOW);
      const html = signIn({ error, username: "someone" });
      expect(html).toContain('data-part="form-error"');
      expect(html).toContain('role="alert"');
      return text(html.slice(html.indexOf('data-part="form-error"')));
    });
    expect(new Set(messages).size).toBe(1);
    expect(messages[0]).toContain(adminMessages.signInFailed);
    expect(messages[0]).not.toMatch(/Unknown user|Disabled|Bad password/);
  });

  it("shows the Lockout end in 24-hour America/Port_of_Spain time (Req 9.22)", () => {
    const error = describeFailure(429, { lockedUntil: "2025-03-12T22:05:09Z", code: "LOCKED" }, "900", "signin", NOW);
    const html = signIn({ error });
    expect(html).toContain('data-kind="locked"');
    expect(text(html)).toContain("18:05:09 AST (UTC-4)");
    expect(text(html)).not.toMatch(/\b(AM|PM)\b/);
  });

  it("sets the Lockout end time in the monospace face, not the body font (UI-43.4)", () => {
    const error = describeFailure(429, { lockedUntil: "2025-03-12T22:05:09Z", code: "LOCKED" }, "900", "signin", NOW);
    const html = signIn({ error });
    expect(html).toMatch(/<span[^>]*data-part="time"[^>]*>18:05:09 AST \(UTC-4\)<\/span>/);
    // The sentence around the time stays in the body font.
    expect(text(html)).toContain("Try again at 18:05:09 AST (UTC-4) , or ask another administrator");
  });

  it("shows the instruction to run npm run admin:create and no form when no account exists (Req 8.17)", () => {
    const html = signIn({ noAccount: true });
    expect(html).toContain('data-state="no-account"');
    expect(html).toContain("<code");
    expect(html).toContain("npm run admin:create");
    expect(text(html)).toContain("on the server PC");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<button");
  });

  it("marks an empty field invalid, with its message, and reads the other messages as alerts", () => {
    const errors = validateSignIn("", "");
    expect(errors).toEqual({ username: signInLabels.usernameEmpty, password: signInLabels.passwordEmpty });
    expect(validateSignIn("admin", "x")).toEqual({});
    const html = signIn({ fieldErrors: errors });
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(text(html)).toContain(signInLabels.usernameEmpty);
    // The first field in error is focused and reads its message as a description, so only the later one is a live alert.
    expect(html.match(/role="alert"/g)).toHaveLength(1);
  });

  it("keeps focus on the button while signing in, and shows a notice above the form", () => {
    const html = signIn({ busy: true, notice: adminMessages.sessionEnded });
    expect(html).toMatch(/<button[^>]*aria-disabled="true"/);
    expect(html).not.toMatch(/<button[^>]*\sdisabled=/);
    expect(text(html)).toContain(signInLabels.submitting);
    expect(html).toContain('role="status"');
    expect(text(html)).toContain(adminMessages.sessionEnded);
  });

  it("shows a lost connection on the form and keeps the fields", () => {
    const error: AdminError = { status: 0, kind: "network", message: adminMessages.network };
    const html = signIn({ error, username: "admin" });
    expect(text(html)).toContain(adminMessages.network);
    expect(html).toContain('value="admin"');
  });

  it("is registered as screen SettingsSignIn with its module", () => {
    const entry = SCREENS.find((s) => s.id === "SettingsSignIn");
    expect(entry).toEqual({ id: "SettingsSignIn", app: "dashboard", module: "src/dashboard/settings/SignInForm.tsx" });
    expect(existsSync(entry!.module)).toBe(true);
  });
});

describe("password change form (task 17.4)", () => {
  it("shows three password fields with the policy hint and autocomplete values", () => {
    const html = password();
    expect(html).toContain('data-screen="SettingsPassword"');
    for (const label of [passwordLabels.current, passwordLabels.next, passwordLabels.repeat]) expect(html).toContain(`>${label}<`);
    expect(html.match(/type="password"/g)).toHaveLength(3);
    expect(html.toLowerCase()).toContain('autocomplete="current-password"');
    expect(html.toLowerCase().match(/autocomplete="new-password"/g)).toHaveLength(2);
    expect(text(html)).toContain(passwordLabels.policy);
  });

  it("forced: shows only this form and Sign out, with no Cancel (Req 25.11)", () => {
    const html = password({ forced: true, onSignOut: noop, onCancel: noop });
    expect(html).toContain('data-mode="forced"');
    expect(text(html)).toContain(passwordLabels.titleForced);
    expect(text(html)).toContain(passwordLabels.introForced);
    expect(text(html)).toContain(passwordLabels.signOut);
    expect(text(html)).not.toContain(passwordLabels.cancel);
    // Three fields and two buttons: nothing else of the Settings Area.
    expect(html.match(/<input/g)).toHaveLength(3);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).not.toContain(settingsLabels.title);
  });

  it("voluntary: shows Cancel and no Sign out", () => {
    const html = password({ forced: false, onSignOut: noop, onCancel: noop });
    expect(html).toContain('data-mode="voluntary"');
    expect(text(html)).toContain(passwordLabels.cancel);
    expect(text(html)).not.toContain(passwordLabels.signOut);
  });

  it("in a dialog drops its own title and intro, which the dialog supplies", () => {
    const html = password({ showTitle: false });
    expect(html).not.toContain("<h2");
    expect(html).toContain('data-embedded="true"');
    expect(html).toContain(`aria-label="${passwordLabels.titleVoluntary}"`);
  });

  it("puts the 422 message on the new password field and a wrong current password on its field", () => {
    const policy = describeFailure(422, { error: "The password is on the list of common passwords. Choose a different password.", field: "newPassword", rule: "common", code: "PASSWORD_POLICY" }, null, "other", NOW);
    const fields = passwordErrorFields(policy);
    expect(fields).toEqual({ fields: { next: policy.message } });
    const htmlNext = password({ errors: fields });
    expect(htmlNext.match(/aria-invalid="true"/g)).toHaveLength(1);
    expect(text(htmlNext)).toContain("common passwords");

    const wrong = describeFailure(403, { error: "The current password is not correct. Enter the current password again.", code: "CURRENT_PASSWORD_WRONG" }, null, "other", NOW);
    expect(passwordErrorFields(wrong)).toEqual({ fields: { current: wrong.message } });
    expect(passwordErrorFields(describeFailure(422, { error: "The new password equals the current password.", field: "newPassword", rule: "same" }, null, "other", NOW)).fields.next).toContain("equals");
  });

  it("shows a message that belongs to no field on the form", () => {
    const e = describeFailure(503, {}, null, "other", NOW);
    const errors = passwordErrorFields(e);
    expect(errors).toEqual({ fields: {}, form: adminMessages.databaseUnavailable });
    const html = password({ errors });
    expect(html).toContain('data-part="form-error"');
    expect(html).not.toContain('aria-invalid="true"');
  });

  it("checks empty fields and a mismatch before sending anything", () => {
    expect(validatePasswordChange({ current: "", next: "", repeat: "" })).toEqual({
      current: passwordLabels.currentEmpty, next: passwordLabels.nextEmpty, repeat: passwordLabels.repeatEmpty,
    });
    expect(validatePasswordChange({ current: "a", next: "b", repeat: "c" })).toEqual({ repeat: passwordLabels.mismatch });
    expect(validatePasswordChange({ current: "a", next: "b", repeat: "b" })).toEqual({});
  });

  it("keeps focus on the button while changing", () => {
    const html = password({ busy: true });
    expect(html).toMatch(/<button[^>]*aria-disabled="true"/);
    expect(text(html)).toContain(passwordLabels.submitting);
  });

  it("is registered as screen SettingsPassword with its module", () => {
    const entry = SCREENS.find((s) => s.id === "SettingsPassword");
    expect(entry).toEqual({ id: "SettingsPassword", app: "dashboard", module: "src/dashboard/settings/ChangePasswordForm.tsx" });
    expect(existsSync(entry!.module)).toBe(true);
  });
});

describe("Settings root view (task 17.5)", () => {
  const ok = (s: Partial<AdminStatus>): ApiResult<AdminStatus> =>
    ({ ok: true, data: { accountsExist: true, authenticated: false, databaseAvailable: true, ...s } });

  it("selects one view for each state of the status answer", () => {
    expect(rootView(null)).toEqual({ kind: "loading" });
    expect(rootView(ok({ databaseAvailable: false }))).toMatchObject({ kind: "unavailable" });
    expect(rootView(ok({ accountsExist: false }))).toEqual({ kind: "no-account" });
    expect(rootView(ok({}))).toEqual({ kind: "sign-in" });
    expect(rootView(ok({ authenticated: true, username: "ann", mustChangePassword: true }))).toEqual({ kind: "change-password", username: "ann" });
    expect(rootView(ok({ authenticated: true, username: "ann", mustChangePassword: false }))).toEqual({ kind: "area", username: "ann" });
  });

  it("shows only the unavailable message while MySQL is down, even for a signed-in session (Req 10.11)", () => {
    expect(rootView(ok({ databaseAvailable: false, accountsExist: false, authenticated: true, username: "ann" }))).toEqual({
      kind: "unavailable", message: settingsLabels.unavailable,
    });
    expect(settingsLabels.unavailable).toContain("needs the database");
    expect(settingsLabels.unavailable).toContain("Dispatch Dashboard continues");
    const down = rootView({ ok: false, error: describeFailure(503, {}, null, "other", NOW) });
    expect(down.kind).toBe("unavailable");
  });

  it("shows a lost connection as the offline state, with the message of the failure otherwise", () => {
    expect(rootView({ ok: false, error: { status: 0, kind: "network", message: adminMessages.network } })).toEqual({
      kind: "offline", message: settingsLabels.offline,
    });
    expect(rootView({ ok: false, error: describeFailure(500, {}, null, "other", NOW) })).toEqual({ kind: "offline", message: adminMessages.server });
  });

  it("finds the latest configuration change among sign-in and account entries", () => {
    const row = (id: number, part: string): AuditEntry => ({
      id, version: 3, part, entityKey: "x", action: "UPDATE", actorKind: "ACCOUNT", actorName: "ann", at: "2025-03-12T18:00:00Z",
      oldValue: null, newValue: null, remoteAddr: null,
    });
    expect(latestConfigChange([row(9, "AUTH"), row(8, "ACCOUNT"), row(7, "map"), row(6, "tickets")])?.id).toBe(7);
    expect(latestConfigChange([row(9, "AUTH"), row(8, "ACCOUNT")])).toBeNull();
    expect(latestConfigChange([])).toBeNull();
  });

  it("registers the Settings screen with its module", () => {
    const entry = SCREENS.find((s) => s.id === "Settings");
    expect(entry).toEqual({ id: "Settings", app: "dashboard", module: "src/dashboard/settings/SettingsArea.tsx" });
    expect(existsSync(entry!.module)).toBe(true);
    expect(existsSync("src/app/dashboard/settings/page.tsx")).toBe(true);
  });
});

describe("reference count names (haul-cubic-yards Req 10.5)", () => {
  it("keep the internal table name tonnage_log and say haul in the operator wording (Req 10.7)", () => {
    expect(REFERENCE_NAMES.tonnage_log).toBe("haul log entries");
  });
});
