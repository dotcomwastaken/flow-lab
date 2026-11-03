import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadScenarios } from "./loader.js";

async function scenarioDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "flow-lab-scenarios-"));
  for (const [name, body] of Object.entries(files)) await writeFile(path.join(dir, name), body);
  return dir;
}

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

describe("loadScenarios", () => {
  it("loads, validates and indexes by id", async () => {
    const dir = await scenarioDir({
      "a.yaml": ["id: a", "title: A", "claim: c", "slot: 1", "goal: g", "turnBudget: 3", "rubric:", "  - r1", ""].join("\n"),
      "b.yml": ["id: b", "title: B", "claim: c", "slot: 2", "goal: g", "turnBudget: 4", "rubric:", "  - r1", ""].join("\n"),
      "notes.md": "not a scenario",
    });
    dirs.push(dir);
    const scenarios = await loadScenarios(dir);
    expect(Object.keys(scenarios).sort()).toEqual(["a", "b"]);
    expect(scenarios["a"]?.turnBudget).toBe(3);
  });

  it("names the file and the issue on an invalid scenario", async () => {
    const dir = await scenarioDir({
      "bad.yaml": ["id: bad", "title: B", "claim: c", "slot: 1", "goal: g", "turnBudget: 0", "rubric: []", ""].join("\n"),
    });
    dirs.push(dir);
    await expect(loadScenarios(dir)).rejects.toThrow(/bad\.yaml.*turnBudget/);
  });

  it("rejects an expect with zero or two verbs", async () => {
    const dir = await scenarioDir({
      "x.yaml": [
        "id: x",
        "title: X",
        "claim: c",
        "slot: 1",
        "goal: g",
        "turnBudget: 3",
        "rubric:",
        "  - r1",
        "outcomeChecks:",
        "  - name: check",
        "    path: /p",
        "    describe: d",
        "    expect: { field: stage, equals: plan, in: [plan] }",
        "",
      ].join("\n"),
    });
    dirs.push(dir);
    await expect(loadScenarios(dir)).rejects.toThrow(/exactly one verb/);
  });

  it("rejects a duplicate id across files", async () => {
    const body = ["id: dup", "title: D", "claim: c", "slot: 1", "goal: g", "turnBudget: 3", "rubric:", "  - r1", ""].join("\n");
    const dir = await scenarioDir({ "one.yaml": body, "two.yaml": body });
    dirs.push(dir);
    await expect(loadScenarios(dir)).rejects.toThrow(/already defined by one\.yaml/);
  });
});
