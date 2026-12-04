# flow-lab

Goal-based agent runs through a web app — not a test suite. A scenario is a
goal plus a turn budget plus a rubric; the budget is a **design claim**
("this should take ≤ N actions, because every page ends on the one thing to
do"). A run that exhausts the budget is a finding about the design, not a
flaky test. Advisory by constitution: findings become deterministic
regression tests, the rotation shrinks.

**The engine is app-agnostic.** `src/target.ts` is the seam, split in two: a
**`Target`** is where the app is and how to check it (`webUrl`, `apiUrl`,
outcome auth and `{{var}}`s, session grant) — the product's unit of address;
a **`Provisioner`** is the optional lifecycle around one (probe, stand up,
tear down). Everything specific to your app lives in a provisioner module
behind that interface; the actor, judge and ledger never learn which app they
drive.

**Scenarios are data.** Each is one YAML file — goal, claim, turn budget,
rubric, fixtures, notes — schema-validated (Zod) at load. Outcome checks use
a small assertion DSL (`equals`, `in`, `notEquals`, `gt`/`gte`/`lt`/`lte`,
`exists`, `matches` — anchored) over a dot path into the response body; the
moment a check needs logic the DSL can't say, the answer is a new verb, not a
scripting language.

## Install

```sh
npm i -D @dcwt/flow-lab
```

External requirements: the `claude` CLI on PATH (actor and judge), `npx` (the
actor installs `@playwright/mcp` and Chromium on first use), and whatever
your provisioner needs to stand the app up (e.g. `docker` for a throwaway
database).

## The loop

```sh
# Point at any running web app — nothing booted, no auth, no outcome checks:
flow-lab --scenarios ./scenarios --scenario signup --target http://localhost:5173

# Or let a provisioner stand the app up, probe it and tear it down:
flow-lab --scenarios ./scenarios --scenario onboarding --provisioner ./flow-lab/provisioner.js
```

`--scenarios <dir>` is required — the engine ships no scenarios of its own.
`--target` and `--provisioner` are exclusive: one names where the app already
is, the other stands it up.

A provisioner module default-exports `(cwd: string) => Provisioner`; `cwd` is
the directory you invoked `flow-lab` from, so a relative path resolves where
you'd expect. The provisioner owns the whole lifecycle — an ephemeral stack
on off-ports, seed data, teardown — and decides what `--attached`
(already-running dev servers) and `--skip-seed` mean for your app.

Each run writes `.flow-lab/runs/<ts>-<scenario>/` (`--runs-root` overrides):
`turns.jsonl` (the source of truth — one perceive–think–act record per
action), `run.json`, `transcript.md` (a view, with the verdict),
`screenshots/`, `verdict.json`, `judge-raw.txt`.

## A scenario

```yaml
id: onboarding
title: The welcome rail
claim: A stranger reaches their plan in a handful of actions.
slot: 1
goal: Sign up, connect the test bank, and reach the plan.
turnBudget: 12
rubric:
  - Did the agent reach the plan screen?
  - Did any page leave it without a next step?
fixtures:
  - The test bank is intended — any credentials work.
outcomeChecks:
  - name: plan exists
    path: /budget-entries
    describe: the plan has at least one line
    expect: { field: "entries.length", gte: 1 }
```

Fields: `id`, `title`, `claim` (the design assumption the budget asserts),
`slot` (an isolated subject slot, provisioner-defined), `setup`
(provisioner-interpreted), `goal` (in a person's words), `turnBudget`,
`rubric` (yes/no questions the judge answers), `fixtures` (facts the actor
cannot guess), `startUrl`, `notes` (never shown to actor or judge),
`outcomeChecks` (API checks: `name`, `path`, `describe`, `expect` with
exactly one DSL verb; `{{var}}`s come from the target's `outcomeVars`).

## Agent frustration

Not a user's frustration — the app's cost in **anti-patterns**: things the
agent had to do that a person should never have to. Two independent signals,
reported side by side in `transcript.md` (§ Agent frustration) and on the
console:

- **Mechanical, from the ledger** (deterministic, no model): `reload`
  (navigating to a page already visited), `typed-url` (typing a URL instead
  of following the app), `retry` (repeating the previous action), `miss`
  (clicking at text that matched nothing), and waiting. Weighted into a level
  — calm / mild / high — with "high" reserved for stacked workarounds so it
  keeps meaning something run over run.
- **The judge's read**: a level plus `voiced` — short quotes from the agent's
  own intent lines where it expressed friction or resignation. Quote, never
  paraphrase.

Disagreements are informative: a mechanically calm run the judge calls
frustrating is a semantics problem the ledger can't see; the reverse is a
grind the judge shrugged off. The detector also runs retroactively — any
`turns.jsonl` scores, so old runs gain the section on re-render.

## The three roles

- **Actor** — headless `claude -p` with the Playwright MCP, browser tools
  only. It gets the URL, the goal, and the intent protocol ("before every
  action, say what you are looking for"). No DB, no seed script, no knowledge
  of the subject beyond the scenario's `fixtures`.
- **Ground truth** — read-only checks against the app's own API with the
  target's outcome auth, run after the actor finishes. The database owns the
  outcome; the actor owns navigation and judgment.
- **Judge** — a separate pinned model (`FLOW_LAB_JUDGE_MODEL`, default
  `claude-opus-5-5`) over the trace and the screenshots. It derives friction
  (confused / backtrack / stuck / dead-end) from the trace; it never asks the
  actor, and the actor never grades itself.

## Library

The CLI is a thin wrapper over the package's exports — a runner service or a
conformance suite composes the same functions:

```ts
import { runOne, loadScenarios } from "@dcwt/flow-lab";
import type { Provisioner, Target, Scenario, Subject } from "@dcwt/flow-lab";
```

Also exported: `judgeModel`, `describeAntiPatterns`, and the result types
(`RunOneResult`, `RunMeta`, `Turn`, `Verdict`, `GroundTruthResult`,
`AntiPatternReport`, `PreflightReport`, `SessionGrant`).

## Env

| Variable | Default | Effect |
|---|---|---|
| `FLOW_LAB_JUDGE_MODEL` | `claude-opus-5-5` | the pinned judge model |
| `FLOW_LAB_ACTOR_MODEL` | (your default) | pin the actor's model |
| `FLOW_LAB_TIMEOUT_MS` | `1200000` | actor/judge wall-clock cap |

## Caveats

- **Agent blindness ≠ human blindness.** The actor navigates the
  accessibility tree; its friction is a strong signal for wayfinding, a weak
  one for visual polish. The screenshots keep the judge honest; you are the
  interpreter.
- **One run is an anecdote.** The value is in aggregates — runs-to-goal by
  scenario, friction by page.

## License

MIT
