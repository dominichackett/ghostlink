// Who made a configuration change (ghostlink-admin-maps, Req 11.1, 11.9). The Actor always comes from the Admin Session
// or from the server itself, never from a request body. Task 13 (admin accounts) builds `ACCOUNT` actors from the
// authenticated account; the Host Commands build `HOST_CLI` actors.
import type { ConfigActorKind } from "./config-repo";

export interface Actor {
  kind: ConfigActorKind;
  /** The `admin_accounts` id for an `ACCOUNT` actor, otherwise null. */
  accountId: number | null;
  /** Admin Username for `ACCOUNT`, `system` for `SYSTEM`, `host-cli` with the operating system user name for `HOST_CLI`. */
  username: string;
  /** Remote address of the request, when there is one. */
  remoteAddr?: string | null;
}

/** The actor of seeding (Req 1.5). */
export const SYSTEM_ACTOR: Actor = Object.freeze({ kind: "SYSTEM", accountId: null, username: "system" });
