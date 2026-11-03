import { describe, expect, it } from "vitest";
import { resolvePath } from "./groundtruth.js";

describe("resolvePath", () => {
  it("substitutes named variables", () => {
    expect(resolvePath("/workspaces/{{workspaceId}}/onboarding", { workspaceId: "abc" }).path).toBe(
      "/workspaces/abc/onboarding",
    );
  });

  it("substitutes several variables in one path", () => {
    const { path } = resolvePath("/{{a}}/{{b}}", { a: "x", b: "y" });
    expect(path).toBe("/x/y");
  });

  it("names what it could not resolve and leaves the token in place", () => {
    const { path, missing } = resolvePath("/workspaces/{{workspaceId}}/onboarding", {});
    expect(path).toBe("/workspaces/{{workspaceId}}/onboarding");
    expect(missing).toEqual(["workspaceId"]);
  });

  it("leaves a plain path alone", () => {
    const { path, missing } = resolvePath("/workspaces", {});
    expect(path).toBe("/workspaces");
    expect(missing).toEqual([]);
  });
});
