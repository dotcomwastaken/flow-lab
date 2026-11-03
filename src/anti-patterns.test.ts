import { describe, expect, it } from "vitest";
import { detectAntiPatterns } from "./anti-patterns.js";
import type { Turn } from "./ledger.js";

let n = 0;
function turn(action: { tool: string; summary: string }, result: string | null = null): Turn {
  n += 1;
  return { n, at: "2026-10-12T00:00:00.000Z", intent: null, action, result };
}

const navigate = (url: string) => turn({ tool: "browser_navigate", summary: url });
const click = (target: string, result: string | null = null) =>
  turn({ tool: "browser_click", summary: target }, result);
const wait = (seconds: number) =>
  turn({ tool: "browser_wait_for", summary: JSON.stringify({ time: seconds }) });

describe("detectAntiPatterns", () => {
  it("reads a clean walk as calm", () => {
    const report = detectAntiPatterns([
      navigate("http://localhost:3001"),
      click("Connect my bank"),
      click("Plan the month"),
    ]);
    expect(report.level).toBe("calm");
    expect(report.events).toHaveLength(0);
    expect(report.reloads).toBe(0);
  });

  it("calls a navigation to a visited page a reload", () => {
    const report = detectAntiPatterns([
      navigate("http://localhost:3001"),
      navigate("http://localhost:3001"),
    ]);
    expect(report.reloads).toBe(1);
    expect(report.level).toBe("mild");
  });

  it("calls a navigation to a new page a typed URL", () => {
    const report = detectAntiPatterns([
      navigate("http://localhost:3001"),
      navigate("http://localhost:3001/where-it-went"),
    ]);
    expect(report.typedUrls).toBe(1);
  });

  it("counts a repeated action as a retry and a failed locator as a miss", () => {
    const report = detectAntiPatterns([
      click("Plan the month", "Error: strict mode violation: locator resolved to 2 elements"),
      click("Plan the month"),
    ]);
    expect(report.misses).toBe(1);
    expect(report.retries).toBe(1);
    expect(report.level).toBe("mild");
  });

  it("lets long waits weigh without naming a single short one", () => {
    const short = detectAntiPatterns([navigate("http://localhost:3001"), wait(30)]);
    expect(short.level).toBe("mild");
    expect(short.waitSeconds).toBe(30);

    const long = detectAntiPatterns([navigate("http://localhost:3001"), wait(30), wait(30), wait(30)]);
    expect(long.waitSeconds).toBe(90);
    expect(long.level).toBe("mild");
  });

  it("stacks waits and workarounds into high", () => {
    const report = detectAntiPatterns([
      navigate("http://localhost:3001"),
      wait(30),
      wait(30),
      wait(30),
      navigate("http://localhost:3001"),
    ]);
    expect(report.waitSeconds).toBe(90);
    expect(report.reloads).toBe(1);
    expect(report.level).toBe("high");
  });
});
