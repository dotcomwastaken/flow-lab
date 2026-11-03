#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { describeAntiPatterns } from "./anti-patterns.js";
import { judgeModel } from "./judge.js";
import { loadScenarios } from "./loader.js";
import { runOne, type Subject } from "./run-one.js";
import type { Scenario } from "./scenario.js";
import type { Provisioner, Target } from "./target.js";

/**
 * The engine never learns which subject it drives. A subject contributes its
 * own module via `--provisioner <path>` — its default export is a function
 * `(cwd: string) => Provisioner` (how the app is stood up, probed, torn
 * down) — and a directory of scenario files via `--scenarios <dir>` (its own
 * goals and rubrics). A plain `--target <url>` needs neither.
 */
async function loadProvisioner(modulePath: string): Promise<Provisioner> {
  const resolved = path.resolve(process.cwd(), modulePath);
  const mod: unknown = await import(pathToFileURL(resolved).href);
  const make = (mod as { default?: unknown }).default;
  if (typeof make !== "function") {
    throw new Error(`${resolved} has no default export — expected \`(cwd: string) => Provisioner\``);
  }
  return (make as (cwd: string) => Provisioner)(process.cwd());
}

/** `--target <url>`: nothing booted, no API, no auth — the app as a stranger sees it. */
function plainTarget(url: string): Target {
  return {
    name: "target",
    webUrl: url,
    apiUrl: null,
    outcomeAuth: () => ({}),
    outcomeVars: async () => ({}),
    session: async () => ({}),
  };
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      scenario: { type: "string" },
      scenarios: { type: "string" },
      target: { type: "string" },
      provisioner: { type: "string" },
      slot: { type: "string" },
      "runs-root": { type: "string" },
      attached: { type: "boolean" },
      "skip-seed": { type: "boolean" },
      "skip-judge": { type: "boolean" },
    },
  });

  if (values.scenarios === undefined) {
    console.error(
      "--scenarios <dir> is required — the engine ships no scenarios of its own; point it at a directory of scenario YAML files",
    );
    return 1;
  }
  let scenarios: Record<string, Scenario>;
  try {
    scenarios = await loadScenarios(values.scenarios);
  } catch (error) {
    console.error(String(error));
    return 1;
  }

  const id = values.scenario;
  if (!id) {
    console.error(
      `usage: flow-lab --scenario <${Object.keys(scenarios).join("|")}> --scenarios <dir> (--provisioner <path> | --target <url>) [--slot n] [--runs-root <dir>] [--attached] [--skip-seed] [--skip-judge]`,
    );
    return 1;
  }
  const scenario = scenarios[id];
  if (!scenario) {
    console.error(`unknown scenario "${id}" — known: ${Object.keys(scenarios).join(", ")}`);
    return 1;
  }
  if (values.target !== undefined && values.provisioner !== undefined) {
    console.error("--target and --provisioner are exclusive — one names where the app already is, the other stands it up");
    return 1;
  }

  const slot = values.slot ? Number(values.slot) : scenario.slot;
  const runsRoot = values["runs-root"] ?? path.join(process.cwd(), ".flow-lab", "runs");
  const timeoutMs = Number(process.env["FLOW_LAB_TIMEOUT_MS"] ?? 20 * 60_000);
  const judge = values["skip-judge"] === true ? null : { model: judgeModel() };

  let subject: Subject;
  if (values.target !== undefined) {
    subject = { kind: "target", target: plainTarget(values.target) };
  } else if (values.provisioner !== undefined) {
    let provisioner: Provisioner;
    try {
      provisioner = await loadProvisioner(values.provisioner);
    } catch (error) {
      console.error(String(error));
      return 1;
    }
    subject = {
      kind: "provisioner",
      provisioner,
      attached: values["attached"] === true,
      skipSetup: values["skip-seed"] === true,
    };
  } else {
    console.error("one of --target <url> or --provisioner <path> is required — one names where the app already is, the other stands it up");
    return 1;
  }

  let teardown: () => Promise<void> = async () => {};
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void teardown().finally(() => process.exit(130));
    });
  }

  try {
    const { runDir, meta, turns, verdict, antiPatterns } = await runOne({
      scenario,
      subject,
      slot,
      runsRoot,
      timeoutMs,
      judge,
      onTeardown: (fn) => {
        teardown = fn;
      },
    });

    console.log(
      [
        "",
        `— ${scenario.title} —`,
        `turns: ${turns.length}/${scenario.turnBudget} · cost: ${meta.costUsd === null ? "n/a" : `$${meta.costUsd.toFixed(4)}`} · outcome: ${meta.goalAchieved === null ? "unknown" : meta.goalAchieved ? "GOAL ACHIEVED" : "gave up / budget exhausted"}`,
        verdict === null ? "verdict: (skipped)" : `verdict: ${verdict.passed ? "PASS" : "FAIL"} — ${verdict.summary}`,
        `agent frustration: ${antiPatterns.level} — ${describeAntiPatterns(antiPatterns)}${
          verdict === null ? "" : ` · judge: ${verdict.agentFrustration.level}`
        }`,
        verdict !== null && verdict.friction.length > 0
          ? `friction: ${verdict.friction.map((f) => `[${f.kind}] ${f.surface}`).join(", ")}`
          : "",
        `trace: ${path.join(runDir, "transcript.md")}`,
      ]
        .filter((line) => line !== "")
        .join("\n"),
    );
    return 0;
  } catch (error) {
    console.error(String(error));
    return 1;
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
