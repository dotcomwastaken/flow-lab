import type { Turn } from "./turn.js";

/**
 * Agent frustration, mechanically derived — not a user's frustration. The
 * ledger records every action, so the anti-patterns of "how a person should
 * operate a web app" are detectable without a model: reloading, typing URLs,
 * retrying the same action, waiting on a spinner, clicking at text that
 * missed. Each event is a sentence the app made the agent say or thing it
 * made it do; the level is their weighted sum.
 */
export type FrustrationLevel = "calm" | "mild" | "high";

export type AntiPatternKind = "reload" | "typed-url" | "retry" | "wait" | "miss";

export interface AntiPatternEvent {
  kind: AntiPatternKind;
  turn: number;
  detail: string;
}

export interface AntiPatternReport {
  level: FrustrationLevel;
  events: AntiPatternEvent[];
  reloads: number;
  typedUrls: number;
  retries: number;
  misses: number;
  waits: number;
  waitSeconds: number;
}

/** reload/typed-url are the deepest violations; a miss or retry costs a turn. */
const WEIGHT: Record<AntiPatternKind, number> = {
  reload: 2,
  "typed-url": 2,
  retry: 1,
  miss: 1,
  wait: 0,
};

// 1–3 is the cost of ordinary roughness (a missed click, one retry, a short
// wait); "high" is reserved for stacked workarounds — a reload, or several
// misses together — so the level keeps meaning something run over run.
const LEVEL: (score: number) => FrustrationLevel = (score) =>
  score === 0 ? "calm" : score <= 3 ? "mild" : "high";

function waitSeconds(summary: string): number {
  try {
    const parsed: unknown = JSON.parse(summary);
    const time = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>)["time"] : null;
    return typeof time === "number" ? time : 0;
  } catch {
    return 0;
  }
}

export function detectAntiPatterns(turns: Turn[]): AntiPatternReport {
  const events: AntiPatternEvent[] = [];
  const visitedUrls = new Set<string>();
  let reloads = 0;
  let typedUrls = 0;
  let retries = 0;
  let misses = 0;
  let waits = 0;
  let waitSecondsTotal = 0;

  let previous: Turn | null = null;
  for (const turn of turns) {
    const { tool, summary } = turn.action;

    if (tool === "browser_navigate") {
      // Typing a URL is the app failing to offer the next step, and a URL
      // already visited is a reload — the runbook's old human workaround.
      if (visitedUrls.has(summary)) {
        reloads += 1;
        events.push({ kind: "reload", turn: turn.n, detail: `navigated to a page already visited (${summary})` });
      } else if (visitedUrls.size > 0) {
        typedUrls += 1;
        events.push({ kind: "typed-url", turn: turn.n, detail: `typed a URL instead of following the app (${summary})` });
      }
      visitedUrls.add(summary);
    } else if (tool === "browser_wait_for") {
      waits += 1;
      const seconds = waitSeconds(summary);
      waitSecondsTotal += seconds;
      if (seconds >= 60) {
        events.push({ kind: "wait", turn: turn.n, detail: `sat out ${seconds}s on one wait` });
      }
    } else if (
      previous !== null &&
      previous.action.tool === tool &&
      previous.action.summary === summary &&
      tool !== "browser_take_screenshot"
    ) {
      retries += 1;
      events.push({ kind: "retry", turn: turn.n, detail: `repeated the previous action (${tool} ${summary})` });
    }

    if (turn.result !== null && /does not match any elements|strict mode violation|ref not found/i.test(turn.result)) {
      misses += 1;
      events.push({ kind: "miss", turn: turn.n, detail: "clicked at text that matched nothing" });
    }

    previous = turn;
  }

  // Long waits are frustration even though each single wait is polite: the
  // app made the agent spend its budget sitting still.
  let score = reloads * WEIGHT.reload + typedUrls * WEIGHT["typed-url"] + retries + misses;
  if (waitSecondsTotal >= 90) score += 2;
  else if (waits > 0) score += 1;

  return {
    level: LEVEL(score),
    events,
    reloads,
    typedUrls,
    retries,
    misses,
    waits,
    waitSeconds: waitSecondsTotal,
  };
}

export function describeAntiPatterns(report: AntiPatternReport): string {
  const parts: string[] = [];
  if (report.reloads > 0) parts.push(`${report.reloads} reload${report.reloads === 1 ? "" : "s"}`);
  if (report.typedUrls > 0) parts.push(`${report.typedUrls} typed URL${report.typedUrls === 1 ? "" : "s"}`);
  if (report.retries > 0) parts.push(`${report.retries} ${report.retries === 1 ? "retry" : "retries"}`);
  if (report.misses > 0) parts.push(`${report.misses} missed click${report.misses === 1 ? "" : "s"}`);
  if (report.waits > 0) parts.push(`${report.waitSeconds}s waiting`);
  return parts.length === 0 ? "nothing" : parts.join(", ");
}
