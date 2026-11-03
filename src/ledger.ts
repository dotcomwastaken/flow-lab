import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Turn } from "./turn.js";

export type { Turn } from "./turn.js";
import {
  describeAntiPatterns,
  detectAntiPatterns,
  type AntiPatternEvent,
  type FrustrationLevel,
} from "./anti-patterns.js";

export type FrictionKind = "confused" | "backtrack" | "stuck" | "dead-end";

export interface RunMeta {
  scenarioId: string;
  slot: number;
  seedStage: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  turns: number;
  turnBudget: number;
  costUsd: number | null;
  goalAchieved: boolean | null;
  finalMessage: string | null;
}

export interface GroundTruthResult {
  name: string;
  describe: string;
  /** null = the check could not run (API down, non-200). */
  passed: boolean | null;
  detail: string;
}

export interface FrictionFinding {
  surface: string;
  kind: FrictionKind;
  evidence: string;
}

export interface Verdict {
  passed: boolean;
  violatedRules: { rule: string; evidence: string }[];
  friction: FrictionFinding[];
  /** How frustrating the process was for the agent itself, in the judge's read. */
  agentFrustration: { level: FrustrationLevel; voiced: string[] };
  summary: string;
}

export async function createRunDir(runsRoot: string, scenarioId: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(runsRoot, `${stamp}-${scenarioId}`);
  await mkdir(path.join(dir, "screenshots"), { recursive: true });
  return dir;
}

/** The ledger is rewritten whole on every change: ≤ a budget's worth of lines. */
export async function saveTurns(runDir: string, turns: Turn[]): Promise<void> {
  const body = turns.map((t) => JSON.stringify(t)).join("\n");
  await writeFile(path.join(runDir, "turns.jsonl"), turns.length > 0 ? `${body}\n` : "");
}

export async function saveMeta(runDir: string, meta: RunMeta): Promise<void> {
  await writeFile(path.join(runDir, "run.json"), `${JSON.stringify(meta, null, 2)}\n`);
}

export async function saveVerdict(runDir: string, verdict: Verdict, raw: string): Promise<void> {
  await writeFile(path.join(runDir, "verdict.json"), `${JSON.stringify(verdict, null, 2)}\n`);
  await writeFile(path.join(runDir, "judge-raw.txt"), raw);
}

export async function listScreenshots(runDir: string): Promise<string[]> {
  const dir = path.join(runDir, "screenshots");
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.filter((n) => n.endsWith(".png") || n.endsWith(".jpg"));
}

export function renderTurns(turns: Turn[]): string {
  if (turns.length === 0) return "(no actions recorded)\n";
  return turns
    .map((t) => {
      const intent = t.intent ? t.intent : "(no intent recorded)";
      const result = t.result ? `> ${t.result.replaceAll("\n", "\n> ")}` : "(no result recorded)";
      return `### Turn ${t.n} — ${t.at}\n\nIntent: ${intent}\n\nAction: \`${t.action.tool}\` — ${t.action.summary}\n\n${result}\n`;
    })
    .join("\n");
}

function renderGroundTruth(results: GroundTruthResult[]): string {
  if (results.length === 0) return "(none declared)\n";
  return results
    .map((r) => {
      const verdict = r.passed === null ? "could not run" : r.passed ? "passed" : "FAILED";
      return `- ${r.name}: ${verdict} — ${r.describe}${r.detail ? ` (${r.detail})` : ""}`;
    })
    .join("\n");
}

function renderVerdict(verdict: Verdict | null): string {
  if (!verdict) return "(not yet judged)\n";
  const violations =
    verdict.violatedRules.length === 0
      ? "none"
      : verdict.violatedRules.map((v) => `- ${v.rule} — ${v.evidence}`).join("\n");
  const friction =
    verdict.friction.length === 0
      ? "none recorded"
      : verdict.friction
          .map((f) => `- [${f.kind}] ${f.surface} — ${f.evidence}`)
          .join("\n");
  return [
    `**Passed:** ${verdict.passed ? "yes" : "no"}`,
    ``,
    `**Violated rules:**`,
    violations,
    ``,
    `**Friction:**`,
    friction,
    ``,
    `**Summary:** ${verdict.summary}`,
    ``,
  ].join("\n");
}

function renderAntiPatterns(events: AntiPatternEvent[]): string {
  if (events.length === 0) return "(none)";
  return events.map((e) => `- [${e.kind}] turn ${e.turn} — ${e.detail}`).join("\n");
}

/** A view over the run, never the store: turns.jsonl and verdict.json are primary. */
export function renderTranscript(
  meta: RunMeta,
  turns: Turn[],
  groundTruth: GroundTruthResult[],
  verdict: Verdict | null,
  screenshots: string[],
): string {
  const outcome =
    meta.goalAchieved === null ? "unknown" : meta.goalAchieved ? "GOAL ACHIEVED" : "gave up / budget exhausted";
  const cost = meta.costUsd === null ? "n/a" : `$${meta.costUsd.toFixed(4)}`;
  const antiPatterns = detectAntiPatterns(turns);
  return [
    `# Flow lab — ${meta.scenarioId}`,
    ``,
    `- Window: ${meta.startedAt} → ${meta.endedAt} (${Math.round(meta.durationMs / 1000)}s)`,
    `- Seed: stage \`${meta.seedStage}\`, slot ${meta.slot}`,
    `- Turns: ${meta.turns} of budget ${meta.turnBudget} · actor cost: ${cost}`,
    `- Outcome: ${outcome}`,
    meta.finalMessage ? `- Final message: ${meta.finalMessage}` : "",
    ``,
    `## Turns`,
    ``,
    renderTurns(turns),
    `## Ground truth`,
    ``,
    renderGroundTruth(groundTruth),
    `## Screenshots`,
    ``,
    screenshots.length === 0 ? "(none)" : screenshots.map((s) => `- \`screenshots/${s}\``).join("\n"),
    ``,
    `## Agent frustration`,
    ``,
    `Not a user's frustration — the app's cost in anti-patterns: things the agent had to do that a person should never have to (reload, type a URL, retry, sit on a spinner, click twice).`,
    ``,
    `Mechanical, from the ledger: **${antiPatterns.level}** — ${describeAntiPatterns(antiPatterns)} · pressure: ${meta.turns}/${meta.turnBudget} turns · ${(meta.durationMs / 60_000).toFixed(1)} min`,
    renderAntiPatterns(antiPatterns.events),
    ``,
    verdict === null
      ? "(judge's read pending)"
      : `Judge's read: ${verdict.agentFrustration.level}${
          verdict.agentFrustration.voiced.length === 0
            ? ""
            : `\n${verdict.agentFrustration.voiced.map((v) => `- "${v}"`).join("\n")}`
        }`,
    `## Verdict`,
    ``,
    renderVerdict(verdict),
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export async function writeTranscript(runDir: string, body: string): Promise<void> {
  await writeFile(path.join(runDir, "transcript.md"), `${body}\n`);
}
