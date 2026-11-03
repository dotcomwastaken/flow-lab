import { spawn } from "node:child_process";
import type { Scenario } from "./scenario.js";
import type { GroundTruthResult, Turn, Verdict } from "./ledger.js";
import { renderTurns } from "./ledger.js";

function judgePrompt(
  scenario: Scenario,
  turns: Turn[],
  groundTruth: GroundTruthResult[],
): string {
  const rubric = scenario.rubric.map((r) => `- ${r}`).join("\n");
  const truth =
    groundTruth.length === 0
      ? "(none declared)"
      : groundTruth
          .map(
            (r) =>
              `- ${r.name}: ${r.passed === null ? "could not run" : r.passed ? "passed" : "FAILED"} — ${r.describe}${r.detail ? ` (${r.detail})` : ""}`,
          )
          .join("\n");
  return [
    "You are judging an automated run: a browser agent was given a goal in a web app and used it like a new user. You judge; you did not run it. You have read access to the run directory.",
    "",
    "GOAL GIVEN TO THE AGENT",
    scenario.goal,
    "",
    "CLAIM UNDER TEST",
    scenario.claim,
    `Turn budget: ${scenario.turnBudget} actions.`,
    "",
    "RUBRIC — every item must hold for a pass:",
    rubric,
    "",
    "GROUND TRUTH (read-only checks against the app's own API, run after the agent finished):",
    truth,
    "",
    "THE RUN",
    renderTurns(turns),
    "The agent's screenshots are in ./screenshots/ — Read any of them to see what a person would have seen. The transcript records the agent's stated intent, its actions, and the results it observed.",
    "",
    "Decide:",
    "1. passed — true only if every rubric item holds.",
    "2. violatedRules — each failed rubric item, with evidence quoted from the run.",
    "3. friction — moments where the agent was confused, backtracked, got stuck, or hit a dead end. surface = the page or screen; kind = confused | backtrack | stuck | dead-end; evidence = a short quote from the agent's own words or the transcript. Derive it from the trace; do not ask the agent.",
    "4. agentFrustration — how frustrating the *process* was for the agent itself, regardless of whether it succeeded. level = calm | mild | high. voiced = short quotes from the agent's own intent lines or final message where it expresses friction, resignation, or had to do something a person should never have to (reload, wait on a spinner, retry, type a URL). Quote, do not paraphrase; empty list if the agent never expressed any.",
    "5. summary — two sentences on how the run went.",
    "",
    "Answer with ONLY a fenced json block, no other text:",
    "```json",
    JSON.stringify(
      {
        passed: "boolean",
        violatedRules: [{ rule: "string", evidence: "string" }],
        friction: [{ surface: "string", kind: "confused|backtrack|stuck|dead-end", evidence: "string" }],
        agentFrustration: { level: "calm|mild|high", voiced: ["string"] },
        summary: "string",
      },
      null,
      2,
    ),
    "```",
  ].join("\n");
}

function parseVerdict(raw: string): Verdict | null {
  const fences = [...raw.matchAll(/```json\s*([\s\S]*?)```/g)];
  const last = fences.at(-1)?.[1];
  if (!last) return null;
  try {
    const parsed: unknown = JSON.parse(last);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record["passed"] !== "boolean" || typeof record["summary"] !== "string") return null;
    const violationList = Array.isArray(record["violatedRules"]) ? record["violatedRules"] : [];
    const frictionList = Array.isArray(record["friction"]) ? record["friction"] : [];
    const frustration =
      typeof record["agentFrustration"] === "object" && record["agentFrustration"] !== null
        ? (record["agentFrustration"] as Record<string, unknown>)
        : {};
    const level = frustration["level"];
    return {
      passed: record["passed"],
      summary: record["summary"],
      agentFrustration: {
        level:
          level === "calm" || level === "mild" || level === "high" ? level : "calm",
        voiced: Array.isArray(frustration["voiced"])
          ? frustration["voiced"].filter((v): v is string => typeof v === "string")
          : [],
      },
      violatedRules: violationList.flatMap((v) => {
        if (typeof v !== "object" || v === null) return [];
        const r = v as Record<string, unknown>;
        return typeof r["rule"] === "string" && typeof r["evidence"] === "string"
          ? [{ rule: r["rule"], evidence: r["evidence"] }]
          : [];
      }),
      friction: frictionList.flatMap((f) => {
        if (typeof f !== "object" || f === null) return [];
        const r = f as Record<string, unknown>;
        return typeof r["surface"] === "string" &&
          typeof r["kind"] === "string" &&
          typeof r["evidence"] === "string"
          ? [{ surface: r["surface"], kind: r["kind"] as Verdict["friction"][number]["kind"], evidence: r["evidence"] }]
          : [];
      }),
    };
  } catch {
    return null;
  }
}

export async function judgeRun(
  scenario: Scenario,
  runDir: string,
  opts: { turns: Turn[]; groundTruth: GroundTruthResult[]; timeoutMs: number; model: string },
): Promise<{ verdict: Verdict; raw: string }> {
  const child = spawn(
    "claude",
    [
      "-p",
      judgePrompt(scenario, opts.turns, opts.groundTruth),
      "--model",
      opts.model,
      "--allowedTools",
      "Read,Glob",
      "--disallowedTools",
      "Bash,Edit,Write,WebFetch,WebSearch,Agent,Task",
    ],
    { cwd: runDir, stdio: ["ignore", "pipe", "pipe"] },
  );

  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const timeout = setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs);
  const exit = await new Promise<number | null>((resolve) => {
    child.on("close", (code) => resolve(code));
    child.on("error", () => resolve(-1));
  });
  clearTimeout(timeout);

  const raw = stdout.trim();
  const parsed = parseVerdict(raw);
  if (parsed) return { verdict: parsed, raw };
  return {
    verdict: {
      passed: false,
      violatedRules: [],
      friction: [],
      agentFrustration: { level: "calm", voiced: [] },
      summary: `judge output could not be parsed (exit ${exit}${stderr.trim() ? `: ${stderr.trim().slice(-300)}` : ""})`,
    },
    raw,
  };
}

export function judgeModel(): string {
  return process.env["FLOW_LAB_JUDGE_MODEL"] ?? "claude-opus-5-5";
}
