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
tear down). Everything Finn (the ephemeral stack, the flow-loop flags, the
Clerk probe, `dev-<slot>` bearers, seed stages) lives in `src/finn.ts` behind
that interface; the actor, judge and ledger never learn which app they drive.
A run points at either `--target <url>` (nothing booted) or
`--environment <name>` (the provisioner boots); a second subject is one entry
in `run.ts`'s provisioner registry plus its scenarios.

**Scenarios are data.** Each is one YAML file in `scenarios/<id>.yaml` —
goal, claim, turn budget, rubric, fixtures, notes — schema-validated (Zod) at
load. Outcome checks use a small assertion DSL (`equals`, `in`, `notEquals`,
`gt`/`gte`/`lt`/`lte`, `exists`, `matches` — anchored) over a dot path into
the response body; the moment a check needs logic the DSL can't say, the
answer is a new verb, not a scripting language.

## The loop

```sh
# One run — everything ephemeral, dev environment untouched:
npm run flow-lab -w @finn/flow-lab -- --scenario onboarding   # the welcome rail → plan
npm run flow-lab -w @finn/flow-lab -- --scenario to-sort      # the queue drains in a tap or two

# Or point at any running web app — no stack booted, no auth, no outcome checks:
npm run flow-lab -w @finn/flow-lab -- --scenario stand --target http://localhost:5173
```

By default the runner owns the whole stack for the run: a throwaway
`postgres:18-alpine` container (OrbStack), schema pushed into it, api + web +
the inngest dev server booted as its own children on off-ports with
`DEV_AUTH`/stub-bank flags applied — then torn down on exit, container
included. Your dev servers, your database and your ports are never touched,
and `db:reset` is never needed: every run starts from a fresh database that
the seed stage fills.

`--attached` instead points the run at already-running dev servers (the
original mode: requires the flow-loop flags and `npm run dev` +
`dev:inngest`, and reseeds the slot in your real dev database). `--skip-seed`
only makes sense there.

Each run writes `runs/<ts>-<scenario>/`: `turns.jsonl` (the source of truth —
one perceive–think–act record per action), `run.json`, `transcript.md` (a
view, with the verdict), `screenshots/`, `verdict.json`, `judge-raw.txt`.

## Agent frustration

Not a user's frustration — the app's cost in **anti-patterns**: things the
agent had to do that a person should never have to. Two independent signals,
reported side by side in `transcript.md` (§ Agent frustration) and on the
console:

- **Mechanical, from the ledger** (`src/anti-patterns.ts`, deterministic, no
  model): `reload` (navigating to a page already visited), `typed-url`
  (typing a URL instead of following the app), `retry` (repeating the
  previous action), `miss` (clicking at text that matched nothing), and
  waiting. Weighted into a level — calm / mild / high — with "high"
  reserved for stacked workarounds so it keeps meaning something run over
  run.
- **The judge's read**: a level plus `voiced` — short quotes from the
  agent's own intent lines where it expressed friction or resignation.
  Quote, never paraphrase.

Disagreements are informative: a mechanically calm run the judge calls
frustrating is a semantics problem the ledger can't see; the reverse is a
grind the judge shrugged off. The detector also runs retroactively — any
`turns.jsonl` scores, so old runs gain the section on re-render.

## The three roles

- **Actor** — headless `claude -p` with the Playwright MCP, browser tools
  only. It gets the URL, the goal, and the intent protocol ("before every
  action, say what you are looking for"). No DB, no seed script, no knowledge
  of the fixture bank beyond "Finn Test Bank is intended".
- **Ground truth** — read-only checks against the app's own API with the
  target's outcome auth (Finn: `Bearer dev-<slot>`), run after the actor
  finishes. The database owns the outcome; the actor owns navigation and
  judgment.
- **Judge** — a separate pinned model (`FLOW_LAB_JUDGE_MODEL`, default
  `claude-opus-5-5`) over the trace and the screenshots. It derives friction
  (confused / backtrack / stuck / dead-end) from the trace; it never asks the
  actor, and the actor never grades itself.

## Env

| Variable | Default | Effect |
|---|---|---|
| `FLOW_LAB_JUDGE_MODEL` | `claude-opus-5-5` | the pinned judge model |
| `FLOW_LAB_ACTOR_MODEL` | (your default) | pin the actor's model |
| `FLOW_LAB_TIMEOUT_MS` | `1200000` | actor/judge wall-clock cap |

## Caveats

- **`AI` stays `echo` in dev** — model-written surfaces (Elaborate, voiced
  ledes) render as stubs. Scenarios that judge Finn's own model output need a
  real provider pointed at dev and are the flakiest tier.
- **Agent blindness ≠ human blindness.** The actor navigates the
  accessibility tree; its friction is a strong signal for wayfinding, a weak
  one for visual polish. The screenshots keep the judge honest; you are the
  interpreter.
- **One run is an anecdote.** The spec value is in aggregates — runs-to-goal
  by scenario, friction by page.
