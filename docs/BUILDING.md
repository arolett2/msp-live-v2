# Building rules

For anyone, person or agent, working on this repository. [`SPEC.md`](../SPEC.md) says what to build.
[`docs/ARCHITECTURE.md`](ARCHITECTURE.md) says where things go. [`docs/TASKS.md`](TASKS.md) says who builds what. This file says how to work.

## Never

- Contact a real data provider or map server. Tests use saved or invented replies and local tiles.
- Push, publish, add a git remote, create accounts or add a dependency.
- Write to `OLD_APP`, or run it in place. Run a temporary copy with its own port, `HISTORY_DIR` in a temporary folder,
  `BOARD=0` and a fake feed.
- Use ports 5400, 5461, 5471 or 5500 in a test. Ask the system for a free port (port 0).
- Stop a process you did not start.
- Weaken a test, a threshold or an expected answer. If a test contradicts the spec, say so and leave it failing.
- Put any of these in a tracked file, a commit message or a test fixture: the owner's name or email, a home-directory
  path, a host name, anything copied from the old app's recordings, or the flight board, broadcast and audio plugins.
  Private work goes in `plugins/`, which git ignores.
- Open a visible browser window. Browser tests run headless. `verify:perf` is the only exception, and only the lead
  runs it.

## Code

- TypeScript that Node runs directly: erasable syntax only (no `enum`, `namespace` or parameter properties), imports
  with the `.ts` ending, `import type` for types. `npm run typecheck` must pass.
- Packages are `@msp-live/<name>`, exported from `src/index.ts`. Import a package by its name, never by a path into it.
- Time, randomness, disk and network are passed in. Only `packages/server/src/main.ts`, tools and the viewer's entry
  files touch the real ones.
- Port the old rule, not its layout. Keep the comment that records why a number is what it is, without flight-specific
  private data.
- Write the least code that does the job. No unused options, no layers for later.
- Comments explain why, in plain words.

## Tests

- Acceptance tests are in `tests/acceptance/`, written from the spec by someone other than the builder. Builders may
  not edit them. Builders may add their own unit tests beside the code in `packages/<name>/test/`.
- A test names the ID it proves; a parity row is proved by an assertion tagged with the row's ID.
- Every test says how many samples it needs. Zero samples is a failure.
- See each new test fail before the change that makes it pass.

## Worktrees and commits

- One branch and worktree for each task: `tools/dev/worktree.sh <task>` makes `.work/<task>` on branch `task/<task>`,
  with its own copy of `node_modules`. Without that copy, Node would find the main folder's packages and test the wrong
  code.
- `tools/dev/merge.sh <task> <through> [builder|author|lead]` is the only way into `main`. It merges `main` into your branch,
  refuses files your role may not change, runs the typecheck, the unit tests and `verify --through <through>`, then
  moves `main` forward. Never commit in the main folder.
- Full runs of `verify` take turns between all worktrees, and say so while they wait. Runs with `--only` do not.
- Before `git add -A`, look at `git status`. Never commit `node_modules`, a link to it, `plugins/`, `data/` or `dist/`.
- Small commits. The message says what changed and why, in a sentence.
- Record a decision the spec leaves open in `docs/DECISIONS.md`: the decision, why, and what would change it.

## Reporting

Say what you ran, what it printed, and whether the data was invented or recorded. "Should work" is not a result. Say
what you did not check.
