import { describe, expect, it } from "vitest";
import { evaluateExpect } from "./assertions.js";
import type { ExpectSpec } from "./scenario.js";

const evalField = (field: string, verb: Partial<ExpectSpec>, body: unknown): boolean =>
  evaluateExpect({ field, ...verb } as ExpectSpec, body);

describe("evaluateExpect", () => {
  it("reads a dot path", () => {
    expect(evalField("a.b.c", { equals: 1 }, { a: { b: { c: 1 } } })).toBe(true);
    expect(evalField("a.b.c", { equals: 1 }, { a: { b: {} } })).toBe(false);
    expect(evalField("a", { equals: undefined }, "not an object")).toBe(false);
  });

  it("equals / notEquals compare by identity of the value", () => {
    expect(evalField("stage", { equals: "plan" }, { stage: "plan" })).toBe(true);
    expect(evalField("stage", { equals: 0 }, { stage: "0" })).toBe(false);
    expect(evalField("stage", { notEquals: "syncing" }, { stage: "plan" })).toBe(true);
  });

  it("in matches any of the values", () => {
    expect(evalField("stage", { in: ["plan", "done"] }, { stage: "done" })).toBe(true);
    expect(evalField("stage", { in: ["plan", "done"] }, { stage: "syncing" })).toBe(false);
  });

  it("numeric verbs refuse non-numbers", () => {
    expect(evalField("n", { gte: 3 }, { n: 3 })).toBe(true);
    expect(evalField("n", { gte: 3 }, { n: 2 })).toBe(false);
    expect(evalField("n", { gt: 3 }, { n: "3" })).toBe(false);
    expect(evalField("n", { lt: 3 }, { n: 2.5 })).toBe(true);
    expect(evalField("n", { lte: 3 }, { n: 3 })).toBe(true);
    expect(evalField("n", { gt: 1 }, {})).toBe(false);
  });

  it("exists means present and not null", () => {
    expect(evalField("a", { exists: true }, { a: 0 })).toBe(true);
    expect(evalField("a", { exists: true }, { a: null })).toBe(false);
    expect(evalField("a", { exists: true }, {})).toBe(false);
    expect(evalField("a", { exists: false }, {})).toBe(true);
  });

  it("matches anchors the regex", () => {
    expect(evalField("s", { matches: "b" }, { s: "b" })).toBe(true);
    expect(evalField("s", { matches: "b" }, { s: "abc" })).toBe(false);
    expect(evalField("s", { matches: "\\d+" }, { s: 42 })).toBe(true);
    expect(evalField("s", { matches: "\\d+" }, { s: null })).toBe(false);
  });
});
