import { spawn, spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Scenario } from "./scenario.js";
import { saveTurns, type Turn } from "./ledger.js";

export interface ActorOutcome {
  costUsd: number | null;
  finalMessage: string | null;
  goalAchieved: boolean | null;
}

const DISALLOWED = [
  "Bash",
  "Edit",
  "Write",
  "NotebookEdit",
  "WebFetch",
  "WebSearch",
  "Agent",
  "Task",
  "KillShell",
  "TaskOutput",
].join(",");

const MCP_PACKAGE = "@playwright/mcp@latest";

/**
 * Installs the browser build matching the MCP's own playwright, so a fresh
 * machine cannot dead-end the actor on a missing binary. Idempotent: a no-op
 * once the build is cached.
 */
export function ensureChromium(): void {
  const result = spawnSync("npx", ["-y", "-p", MCP_PACKAGE, "playwright", "install", "chromium"], {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 5 * 60_000,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    console.error(`${result.stdout ?? ""}${result.stderr ?? ""}`);
    throw new Error(`could not install the playwright chromium build (exit ${result.status})`);
  }
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (output.includes("downloaded to")) console.log("chromium: installed the matched build");
}

function actorPrompt(scenario: Scenario, webUrl: string): string {
  const fixtures =
    scenario.fixtures === undefined
      ? []
      : ["NOTES ABOUT THIS APP", ...scenario.fixtures.map((f) => `- ${f}`), ""];
  return [
    "You are testing a web app by using it, the way its newest user would.",
    "",
    `The app is at ${webUrl}. You are already signed in. Your only tool is the browser (the Playwright MCP tools).`,
    "",
    "YOUR GOAL",
    scenario.goal,
    "",
    "THE CLAIM UNDER TEST",
    scenario.claim,
    "",
    ...fixtures,
    "RULES",
    "- Use only the browser tools. Do not read or write files, run commands, or fetch other URLs.",
    `- Find your way the way a person would: follow what the app shows. Do not type URLs other than ${webUrl} itself.`,
    '- Before every action, write one short line starting with "Intent:" saying what you are looking for or why you are acting.',
    "- When a new page loads, take a screenshot (browser_take_screenshot).",
    "- A progress indicator that has not changed for over a minute is worth one page reload before you conclude it is broken — that is what a person would do. Reload at most twice.",
    "- When a screen says something takes a minute or two, do not poll with short waits: issue one long browser_wait_for (time: 90) for the text you expect when it is done. Never spend more than three turns waiting on the same thing.",
    "- Buttons and labels may use curly apostrophes (’) and en-dashes; match the text exactly as the page shows it.",
    "- When a sheet or drawer has just opened, wait for the control's text (browser_wait_for) before clicking — a click on a control that is still animating in is two wasted turns.",
    "- A confirm button may rename itself once you have selected something: after a selection, re-read the sheet and click the confirm by its new name.",
    "- When a list offers a suggested value per row, take the suggestion even if the row's name looks ambiguous — the suggestion comes from what that item was before, and the person's memory lives in the suggestion, not the name. Opening the full picker instead costs many turns; only use it when the row offers no suggestion at all.",
    `- You have at most ${scenario.turnBudget} actions. Spend them deliberately.`,
    '- When the goal is achieved, end with a line "GOAL ACHIEVED" and one sentence on how it ended. If you conclude it cannot be achieved, end with "GAVE UP:" and why. Either way, say which page you ended on.',
  ].join("\n");
}

function summarizeAction(input: unknown): string {
  const parts: string[] = [];
  if (typeof input === "object" && input !== null) {
    const record = input as Record<string, unknown>;
    for (const key of ["description", "element", "url", "filename", "query"]) {
      const value = record[key];
      if (typeof value === "string" && value.length > 0) parts.push(value);
    }
  }
  const summary = parts.join(" · ");
  if (summary.length > 0) return summary.length > 200 ? `${summary.slice(0, 197)}…` : summary;
  const raw = JSON.stringify(input) ?? "";
  return raw.length > 200 ? `${raw.slice(0, 197)}…` : raw;
}

function resultText(content: unknown): string {
  const chunks: string[] = [];
  if (typeof content === "string") {
    chunks.push(content);
  } else if (Array.isArray(content)) {
    for (const block of content) {
      if (typeof block === "object" && block !== null) {
        const text = (block as Record<string, unknown>)["text"];
        if (typeof text === "string") chunks.push(text);
      }
    }
  }
  const joined = chunks.join("\n").trim();
  return joined.length > 500 ? `${joined.slice(0, 497)}…` : joined;
}

function extractTextBlocks(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  const chunks: string[] = [];
  for (const block of content) {
    if (typeof block === "object" && block !== null) {
      const record = block as Record<string, unknown>;
      if (record["type"] === "text" && typeof record["text"] === "string") chunks.push(record["text"]);
    }
  }
  return chunks;
}

export async function runActor(
  scenario: Scenario,
  runDir: string,
  opts: { webUrl: string; timeoutMs: number; model?: string | undefined },
): Promise<{ outcome: ActorOutcome; turns: Turn[] }> {
  const screenshotsDir = path.join(runDir, "screenshots");
  const mcpConfigPath = path.join(runDir, "mcp-config.json");
  await writeFile(
    mcpConfigPath,
    JSON.stringify({
      mcpServers: {
        playwright: {
          command: "npx",
          args: ["-y", MCP_PACKAGE, "--browser", "chromium", "--output-dir", screenshotsDir],
        },
      },
    }),
  );

  const args = [
    "-p",
    actorPrompt(scenario, opts.webUrl),
    "--output-format",
    "stream-json",
    "--verbose",
    "--mcp-config",
    mcpConfigPath,
    "--permission-mode",
    "bypassPermissions",
    "--disallowedTools",
    DISALLOWED,
    "--max-turns",
    // The CLI counts the model's closing text turn, so a little slack past the
    // budget lets the actor *say* GOAL ACHIEVED/GAVE UP without taking more
    // actions than the claim allows (the prompt still holds it to the budget).
    String(scenario.turnBudget + 2),
  ];
  if (opts.model) args.push("--model", opts.model);

  const child = spawn("claude", args, { cwd: runDir, stdio: ["ignore", "pipe", "pipe"] });

  const turns: Turn[] = [];
  const turnByToolUseId = new Map<string, Turn>();
  let pendingIntent = "";
  let costUsd: number | null = null;
  let finalMessage: string | null = null;
  let stderrTail = "";

  const rl = createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof event !== "object" || event === null) return;
    const record = event as Record<string, unknown>;
    const message = record["message"];
    if (record["type"] === "assistant" && typeof message === "object" && message !== null) {
      for (const block of extractTextBlocks((message as Record<string, unknown>)["content"])) {
        pendingIntent = `${pendingIntent}${pendingIntent === "" ? "" : "\n"}${block.trim()}`;
      }
      const content = (message as Record<string, unknown>)["content"];
      if (Array.isArray(content)) {
        for (const block of content) {
          if (typeof block !== "object" || block === null) continue;
          const toolUse = block as Record<string, unknown>;
          if (toolUse["type"] !== "tool_use") continue;
          const turn: Turn = {
            n: turns.length + 1,
            at: new Date().toISOString(),
            intent: pendingIntent.trim() === "" ? null : pendingIntent.trim(),
            action: {
              tool: typeof toolUse["name"] === "string" ? toolUse["name"] : "(unknown tool)",
              summary: summarizeAction(toolUse["input"]),
            },
            result: null,
          };
          turns.push(turn);
          if (typeof toolUse["id"] === "string") turnByToolUseId.set(toolUse["id"], turn);
          pendingIntent = "";
          void saveTurns(runDir, turns);
        }
      }
    } else if (record["type"] === "user" && typeof message === "object" && message !== null) {
      const content = (message as Record<string, unknown>)["content"];
      if (!Array.isArray(content)) return;
      for (const block of content) {
        if (typeof block !== "object" || block === null) continue;
        const toolResult = block as Record<string, unknown>;
        if (toolResult["type"] !== "tool_result" || typeof toolResult["tool_use_id"] !== "string") continue;
        const turn = turnByToolUseId.get(toolResult["tool_use_id"]);
        if (turn && turn.result === null) {
          turn.result = resultText(toolResult["content"]);
          void saveTurns(runDir, turns);
        }
      }
    } else if (record["type"] === "result") {
      if (typeof record["total_cost_usd"] === "number") costUsd = record["total_cost_usd"];
      if (typeof record["result"] === "string") finalMessage = record["result"];
    }
  });

  child.stderr.on("data", (chunk: Buffer) => {
    stderrTail = `${stderrTail}${chunk.toString()}`.slice(-2000);
  });

  const timeout = setTimeout(() => {
    child.kill("SIGTERM");
  }, opts.timeoutMs);

  const exit = await new Promise<number | null>((resolve) => {
    child.on("close", (code) => resolve(code));
    child.on("error", () => resolve(-1));
  });
  clearTimeout(timeout);

  if (exit !== 0 && turns.length === 0) {
    throw new Error(`actor exited with code ${exit}${stderrTail ? `: ${stderrTail.trim()}` : ""}`);
  }

  return {
    outcome: {
      costUsd,
      finalMessage,
      goalAchieved: finalMessage === null ? null : /GOAL ACHIEVED/.test(finalMessage),
    },
    turns,
  };
}
