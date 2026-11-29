# Gate, hook and CI budgets

The budget for each feedback loop in this repository, and the rule that applies when one is exceeded.
Budgets are **policy** (a target we defend); the measured value is supplied by `codwen perf`, which reads
the "Measured" table below and compares it with `codwen.standard.json` → `perf.baseline`.

## Budgets

| lane           | scope                                                    | budget | enforced by        |
| -------------- | -------------------------------------------------------- | ------ | ------------------ |
| pre-commit     | staged files only — format + fast lint + secrets scan    | 5 s    | developer patience |
| pre-push       | affected packages — typecheck + unit tests               | 45 s   | developer patience |
| CI (pull req.) | affected packages — full lint/typecheck/test/build, warm | 3 min  | PR check           |
| CI (main)      | everything; a cold, uncached run is allowed              | 10 min | release gate       |

A lane over budget is **not** made slower to become stricter: move the check up the scale
(pre-commit → pre-push → CI), which is parallel and cached.

## Measured

Fill this from `codwen perf` (one `| <lane> | <seconds> |` row per lane). It is what the regression
detector compares against; leave a lane out until it has a real measurement — an invented number is worse
than an empty cell.

| lane       | seconds | note |
| ---------- | ------- | ---- |
| pre-commit |         |      |

```bash
codwen perf --root <repo>            # each lane's wall time against its baseline
codwen perf --root <repo> --update   # record the measured values into codwen.standard.json
codwen perf --root <repo> --strict   # fail CI when a lane grew past perf.tolerancePct
```

## Levers

- [ ] **Remote cache** — Turbo/Nx remote cache (`npx turbo login && npx turbo link`, or `TURBO_TOKEN` +
      `TURBO_TEAM`), or `actions/cache`. The dominant CI saving.
- [ ] **Affected-only** — CI runs only the packages the change touches (`--filter` / `--affected`).
- [ ] **Staged scope** — the pre-commit hook filters to staged files (`lint-staged`, `{staged_files}`).
- [ ] **Parallel** — independent hook commands and gates run concurrently (`lefthook parallel: true`).

## Budget rule

A lane whose budget is exceeded gets a comment on the pull request naming the lane and the overrun; it is
not silently accepted. Silence is not a policy — an unnamed budget is a number nobody defends.
