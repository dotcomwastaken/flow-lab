/**
 * One perceive–think–act step. Lives apart from the ledger so the
 * anti-pattern detector can read the trace without importing the store.
 */
export interface Turn {
  n: number;
  at: string;
  /** The actor's own words before the action, per the intent protocol. */
  intent: string | null;
  action: { tool: string; summary: string };
  result: string | null;
}
