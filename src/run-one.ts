import path from "node:path";
import { ensureChromium, runActor } from "./actor.js";
import {
  detectAntiPatterns,
  type AntiPatternReport,
} from "./anti-patterns.js";
import { runOutcomeChecks } from "./groundtruth.js";
import { judgeRun } from "./judge.js";
import {
  createRunDir,
  listScreenshots,
  renderTranscript,
  saveMeta,
  saveVerdict,
  writeTranscript,
  type GroundTruthResult,
  type RunMeta,
  type Turn,
  type Verdict,
} from "./ledger.js";
import type { Scenario } from "./scenario.js";
import type { Provisioner, Target } from "./target.js";

/**
 * What a run drives: an already-standing Target (nothing booted), or a
 * provisioner that probes, stands one up and tears it down after.
 */
export type Subject =
  | { kind: "target"; target: Target }
  | {
      kind: "provisioner";
      provisioner: Provisioner;
      attached: boolean;
      skipSetup: boolean;
    };

export interface RunOneResult {
  runDir: string;
  meta: RunMeta;
  turns: Turn[];
  truth: GroundTruthResult[];
  verdict: Verdict | null;
  antiPatterns: AntiPatternReport;
}

/**
 * One run, start to finish: probe → start → actor → anti-patterns →
 * ground truth → meta → transcript → judge. The CLI is a thin wrapper around
 * this; a future runner service calls the same function.
 *
 * `onTeardown` hands the caller the run's teardown so it can wire signal
 * handlers; it is a no-op until the provisioner has actually started
 * something, and a no-op again once runOne has torn down itself.
 */
export async function runOne(input: {
  scenario: Scenario;
  subject: Subject;
  slot: number;
  runsRoot: string;
  timeoutMs: number;
  judge: { model: string } | null;
  onTeardown?: (teardown: () => Promise<void>) => void;
}): Promise<RunOneResult> {
  const { scenario, subject, slot } = input;
  let live = false;
  let teardownFn: () => Promise<void> = async () => {};
  const teardown = async (): Promise<void> => {
    if (live) {
      live = false;
      await teardownFn();
    }
  };
  input.onTeardown?.(teardown);

  try {
    let target: Target;
    if (subject.kind === "provisioner") {
      const gate = await subject.provisioner.probe({ slot, attached: subject.attached });
      for (const warning of gate.warnings) console.warn(`warn: ${warning}`);
      if (!gate.ok) {
        for (const error of gate.errors) console.error(`error: ${error}`);
        throw new Error("preflight failed — nothing was started");
      }
      console.log(
        `stack: ${subject.provisioner.name}${subject.attached ? " (attached to your running dev servers)" : " (ephemeral — your dev environment is untouched; teardown on exit)"}`,
      );
    }

    const runDir = await createRunDir(input.runsRoot, scenario.id);
    console.log(`run dir: ${runDir}`);

    if (subject.kind === "provisioner") {
      target = await subject.provisioner.start({
        slot,
        attached: subject.attached,
        setup: scenario.setup,
        skipSetup: subject.skipSetup,
        logsDir: path.join(runDir, "logs"),
      });
      teardownFn = () => subject.provisioner.teardown();
      live = true;
    } else {
      target = subject.target;
    }

    console.log(`actor: claude headless, budget ${scenario.turnBudget} turns …`);
    ensureChromium();
    const startedAt = new Date();
    let actorTurns;
    try {
      actorTurns = await runActor(scenario, runDir, {
        webUrl: target.webUrl,
        timeoutMs: input.timeoutMs,
        model: process.env["FLOW_LAB_ACTOR_MODEL"],
      });
    } catch (error) {
      throw new Error(`actor failed: ${String(error)}`, { cause: error });
    }
    const endedAt = new Date();
    const { turns } = actorTurns;
    const antiPatterns = detectAntiPatterns(turns);

    const checks = scenario.outcomeChecks ?? [];
    console.log(`outcome checks: ${checks.length} …`);
    const truth: GroundTruthResult[] = await runOutcomeChecks(checks, {
      apiUrl: target.apiUrl,
      headers: target.outcomeAuth(),
      vars: await target.outcomeVars(),
    });

    const meta: RunMeta = {
      scenarioId: scenario.id,
      slot,
      seedStage: scenario.setup ?? "(none)",
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      durationMs: endedAt.getTime() - startedAt.getTime(),
      turns: turns.length,
      turnBudget: scenario.turnBudget,
      costUsd: actorTurns.outcome.costUsd,
      goalAchieved: actorTurns.outcome.goalAchieved,
      finalMessage: actorTurns.outcome.finalMessage,
    };
    await saveMeta(runDir, meta);

    const screenshots = await listScreenshots(runDir);
    await writeTranscript(runDir, renderTranscript(meta, turns, truth, null, screenshots));

    let verdict: Verdict | null = null;
    if (input.judge === null) {
      console.log(`judge: skipped (--skip-judge)`);
    } else {
      console.log(`judge: ${input.judge.model} over the trace …`);
      const judged = await judgeRun(scenario, runDir, {
        turns,
        groundTruth: truth,
        timeoutMs: input.timeoutMs,
        model: input.judge.model,
      });
      verdict = judged.verdict;
      await saveVerdict(runDir, verdict, judged.raw);
      await writeTranscript(runDir, renderTranscript(meta, turns, truth, verdict, screenshots));
    }

    return { runDir, meta, turns, truth, verdict, antiPatterns };
  } finally {
    await teardown();
  }
}
