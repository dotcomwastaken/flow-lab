/**
 * The seam between the engine (actor, judge, ledger) and the subject under
 * test. A `Target` is where the app is and how to check it — the product's
 * unit of address ("point at a URL"). A `Provisioner` is the optional
 * lifecycle around one: it stands a Target up (and tears it down). Everything
 * that knows how a particular app is stood up lives behind `Provisioner`;
 * nothing else in the engine learns what app it is driving.
 */

export interface PreflightReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Session bootstrap for the actor's browser. A Playwright storage state the
 * MCP browser opens with, plus query params for magic-link-style entries.
 * Most subjects grant nothing (the app itself carries dev auth); a real-app
 * product fills this with a login flow or pre-baked state.
 */
export interface SessionGrant {
  storageState?: string | undefined;
  urlParams?: Record<string, string> | undefined;
}

export interface Target {
  readonly name: string;
  webUrl: string;
  /** Where outcome checks go, when the subject exposes an API. */
  apiUrl: string | null;
  /** Auth for outcome checks (Finn: `Bearer dev-<slot>`; a product: a token per subject). */
  outcomeAuth(): Record<string, string>;
  /** Substitutions for `{{name}}` in check paths, resolved per run. */
  outcomeVars(): Promise<Record<string, string>>;
  session(): Promise<SessionGrant>;
}

export interface Provisioner {
  readonly name: string;
  /** Whatever "ready" means for this subject, before anything is booted. */
  probe(opts: { slot: number; attached: boolean }): Promise<PreflightReport>;
  /**
   * Stand the subject up (or, attached, find the already-running one) and
   * apply the scenario's setup. The setup string is the provisioner's
   * vocabulary. When `logsDir` is given, the provisioner writes each booted
   * process's output there — the post-mortem telescope for a stalled run.
   */
  start(opts: {
    slot: number;
    attached: boolean;
    setup?: string | undefined;
    skipSetup: boolean;
    logsDir?: string | undefined;
  }): Promise<Target>;
  teardown(): Promise<void>;
}
