import { z } from "zod";

/**
 * A goal, not a script. A scenario is data — a goal, a turn budget (a design
 * claim: the number of actions a person should need) and a rubric — loaded
 * from `scenarios/<id>.yaml` and schema-validated here. `notes` carries what
 * used to live in doc comments (decisions, ADR references); it never reaches
 * the actor or the judge.
 */

/**
 * The assertion DSL for outcome checks. Exactly one verb per check; `field`
 * is a dot path into the response body; `matches` is an anchored regex.
 * Deliberately all — the moment a check needs logic the DSL can't say, the
 * answer is a new verb, not a scripting language; ground truth that can't be
 * stated as data is usually a check against the wrong seam.
 */
export const ExpectSchema = z
  .object({
    field: z.string().min(1),
    equals: z.union([z.string(), z.number(), z.boolean()]).optional(),
    in: z.array(z.union([z.string(), z.number()])).min(1).optional(),
    notEquals: z.union([z.string(), z.number(), z.boolean()]).optional(),
    gt: z.number().optional(),
    gte: z.number().optional(),
    lt: z.number().optional(),
    lte: z.number().optional(),
    exists: z.boolean().optional(),
    matches: z.string().min(1).optional(),
  })
  .refine(
    (spec) =>
      ["equals", "in", "notEquals", "gt", "gte", "lt", "lte", "exists", "matches"].filter(
        (verb) => spec[verb as keyof typeof spec] !== undefined,
      ).length === 1,
    { message: "expect carries exactly one verb (equals, in, notEquals, gt, gte, lt, lte, exists, matches)" },
  );

export const OutcomeCheckSchema = z.object({
  name: z.string().min(1),
  /** Path on the target's `apiUrl`, queried with `GET`; `{{var}}` substituted. */
  path: z.string().min(1),
  describe: z.string().min(1),
  expect: ExpectSchema,
});

export const ScenarioSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  /** The design assumption the turn budget asserts, in one sentence. */
  claim: z.string().min(1),
  /** An isolated subject slot (Finn: the `dev-<slot>` user). */
  slot: z.number().int(),
  /** Subject-specific setup the provisioner interprets (Finn: the seed stage). */
  setup: z.string().optional(),
  /** The goal the actor gets, in a person's words. */
  goal: z.string().min(1),
  turnBudget: z.number().int().positive(),
  /** Yes/no checks the judge answers over the run. */
  rubric: z.array(z.string().min(1)).min(1),
  /** Facts a person would be told that the actor cannot be expected to guess. */
  fixtures: z.array(z.string()).optional(),
  startUrl: z.string().optional(),
  notes: z.array(z.string()).optional(),
  outcomeChecks: z.array(OutcomeCheckSchema).optional(),
});

export type ExpectSpec = z.infer<typeof ExpectSchema>;
export type OutcomeCheck = z.infer<typeof OutcomeCheckSchema>;
export type Scenario = z.infer<typeof ScenarioSchema>;
