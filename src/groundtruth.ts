import { evaluateExpect } from "./assertions.js";
import type { OutcomeCheck } from "./scenario.js";
import type { GroundTruthResult } from "./ledger.js";

/** `{{name}}` in a check path becomes the variable's value; unknowns are named. */
export function resolvePath(
  path: string,
  vars: Record<string, string>,
): { path: string; missing: string[] } {
  const missing: string[] = [];
  const resolved = path.replaceAll(/\{\{(\w+)\}\}/g, (whole, key: string) => {
    const value = vars[key];
    if (value === undefined) {
      missing.push(key);
      return whole;
    }
    return value;
  });
  return { path: resolved, missing };
}

/**
 * The database owns the outcome. These checks ask the subject's own API,
 * read-only, with whatever auth and variables the target prescribes — run
 * after the actor finishes, so no judgment about whether the goal "looks"
 * done.
 */
export async function runOutcomeChecks(
  checks: OutcomeCheck[],
  opts: { apiUrl: string | null; headers: Record<string, string>; vars: Record<string, string> },
): Promise<GroundTruthResult[]> {
  if (opts.apiUrl === null) {
    return checks.map((check) => ({
      name: check.name,
      describe: check.describe,
      passed: null,
      detail: "the environment exposed no API URL",
    }));
  }
  const results: GroundTruthResult[] = [];
  for (const check of checks) {
    const { path, missing } = resolvePath(check.path, opts.vars);
    if (missing.length > 0) {
      results.push({
        name: check.name,
        describe: check.describe,
        passed: null,
        detail: `unresolved variable(s): ${missing.join(", ")}`,
      });
      continue;
    }
    try {
      const response = await fetch(`${opts.apiUrl}${path}`, { headers: opts.headers });
      if (!response.ok) {
        results.push({
          name: check.name,
          describe: check.describe,
          passed: null,
          detail: `HTTP ${response.status}`,
        });
        continue;
      }
      const body: unknown = await response.json();
      results.push({
        name: check.name,
        describe: check.describe,
        passed: evaluateExpect(check.expect, body),
        detail: "",
      });
    } catch (error) {
      results.push({
        name: check.name,
        describe: check.describe,
        passed: null,
        detail: `request failed: ${String(error).slice(0, 200)}`,
      });
    }
  }
  return results;
}
