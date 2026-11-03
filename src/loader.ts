import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { ScenarioSchema, type Scenario } from "./scenario.js";

/**
 * Scenarios arrive as data: one YAML file per scenario in `dir`, validated
 * against `ScenarioSchema` at load. A file that fails validation names
 * itself and its issues; a duplicate id is a load error, not a silent
 * shadowing.
 */
export async function loadScenarios(dir: string): Promise<Record<string, Scenario>> {
  const files = (await readdir(dir).catch((error: unknown) => {
    throw new Error(`could not read the scenarios directory ${dir}: ${String(error)}`);
  }))
    .filter((n) => n.endsWith(".yaml") || n.endsWith(".yml"))
    .sort();

  const scenarios: Record<string, Scenario> = {};
  const byId = new Map<string, string>();
  for (const name of files) {
    const file = path.join(dir, name);
    const parsed: unknown = parse(await readFile(file, "utf8"));
    const result = ScenarioSchema.safeParse(parsed);
    if (!result.success) {
      const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new Error(`${name} is not a valid scenario — ${issues}`);
    }
    const scenario = result.data;
    const heldBy = byId.get(scenario.id);
    if (heldBy !== undefined) throw new Error(`${name}: scenario id "${scenario.id}" is already defined by ${heldBy}`);
    byId.set(scenario.id, name);
    scenarios[scenario.id] = scenario;
  }
  return scenarios;
}
