# Status

What is built, what was proven, and on what data. The newest entry is first. "Invented" means made-up traffic,
"recorded" means the owner's private recordings.

| Date | Step | State | Proven by | Data |
| --- | --- | --- | --- | --- |
| 2026-12-23 | 1. Sources | Done, and reviewed: scheduler, storage of daily counts, settings, plugin folders, and the public sources adsb-fi, adsb-lol, readsb-local, metar and adsbdb. The review's 13 findings were each reproduced or read in the code: 11 are fixed with a unit test that failed first, and two are recorded instead (SPEC-CHANGES 11, decision 68). They include the merge of step 2 | `npm run verify -- --through 1`: typecheck, all unit tests, PUB-3, PUB-6, SRC-1 to SRC-5 and SRC-7 pass, with rows P-A01 and P-A02. With `npm run verify -- --only MRG-1,MRG-2,MRG-3,MRG-4,MRG-5,MRG-6 --through 2`, MRG-1 to MRG-5 and all ten server parts of MRG-6 pass; the command itself fails, see below. `npm run verify:mutants -- --only SRC-1,SRC-2,SRC-3,SRC-4,SRC-5,SRC-7 --through 1`: all six caught. macOS, Node 26.12.1 | Invented replies and traffic only |
| 2026-12-23 | 0. Foundation | Done: model checks, both packs, two maps, simulator with truths, test harness, and a server that starts, answers 404 and closes | `npm run verify -- --through 0`: typecheck, 147 unit tests in 16 files, PUB-3 and PUB-6 pass; the 79 later IDs of `verify` are listed as "not due". `npm run verify:mutants -- --only PUB-3`, then PUB-6: both caught. macOS, Node 26.12.1 | Invented traffic only. The MSP pack holds the old app's geometry, from OpenStreetMap |
| 2026-12-23 | Design | Interfaces fixed after two reviews; every body still says `notBuilt` | Typecheck only | None |

## Not checked

After step 1:

- **No real provider was contacted.** Addresses, reply formats, attribution texts and the terms declared for adsb-lol and
  metar come from the old app, the notes in `TASKS.md` and general knowledge. A provider that redirects would show as `http-error`.
- The parts of SRC-4 and SRC-5 that need the API are due in step 4, and SRC-6 with them; they passed when tried. No stream source exists; streams were
  tried with invented plugins.
- An exception inside a plugin's own timer still ends the server (decision 66), and a computer clock set back stops the
  display until it has caught up (decision 68). The second was found by the review and is not tested.
- One daily count with a real folder over a real restart; only the memory folder and `createTestApp` were used.
- **The page parts of MRG-6** (`MRG-6.browser.test.ts`) fail with "not built yet: builtPages". They do not say `step: 5`, so they
  already count as due in step 2. The test's author has to add it, or they pass once step 5 has pages.
- `npm run verify -- --through 3` on this work: RES-2 and RES-6 failed. They failed on `main` without it too. They belong to step 3.

After step 0:

- **Runway widths at MSP** (61 m for 12R/30L, 46 m for the others) come from public airport directories found by a web search.
  The FAA's own page refused the request. Runway ends, elevations and nearby fields are the old app's values, not
  compared with an official source.
- **The acceptance tests of steps 1 to 5** exist only in part and have not been run: the code they test is not built. Whether the
  simulator's truths are reachable by the rules is first shown by ENG-2 and ENG-4 in step 3.
- **C-40 to C-43** in SPEC section 3 are read from the old code and not built yet.
- The simulator's plugin has been polled only by hand-made contexts, never through the scheduler or `npm start -- --simulate`.
  A long pause was tried with a made-up clock, not on a computer that slept.
- `createTestApp` has run only with stand-ins for storage, and without real sources.
- `checkPack` cannot tell a wrong runway width, elevation or time zone from a right one.
- The USGS tile address, its largest zoom and its credit link have not been tried: no map server was contacted.
- Nothing has been run on Node 24, on Linux or in a browser. `verify:private`, `verify:perf` and `verify:install` have not been run.
