import type { ExpectSpec } from "./scenario.js";

/** A missing link in the dot path reads as absent — the verb decides what that means. */
function fieldOf(body: unknown, path: string): unknown {
  let current: unknown = body;
  for (const key of path.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/**
 * The database owns the outcome. Total — a check that cannot be evaluated
 * (a missing field, a non-number under gt) is false, and the HTTP fetch
 * around it is what reports "could not run".
 */
export function evaluateExpect(spec: ExpectSpec, body: unknown): boolean {
  const value = fieldOf(body, spec.field);
  if (spec.exists !== undefined) return spec.exists ? value !== undefined && value !== null : value === undefined || value === null;
  if (spec.equals !== undefined) return value === spec.equals;
  if (spec.notEquals !== undefined) return value !== spec.notEquals;
  if (spec.in !== undefined) return spec.in.some((v) => v === value);
  if (spec.gt !== undefined) return typeof value === "number" && value > spec.gt;
  if (spec.gte !== undefined) return typeof value === "number" && value >= spec.gte;
  if (spec.lt !== undefined) return typeof value === "number" && value < spec.lt;
  if (spec.lte !== undefined) return typeof value === "number" && value <= spec.lte;
  if (spec.matches !== undefined) {
    if (typeof value !== "string" && typeof value !== "number") return false;
    return new RegExp(`^(?:${spec.matches})$`).test(String(value));
  }
  return false;
}
