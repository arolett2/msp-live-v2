# Status

What is built, what was proven, and on what data. The newest entry is first. "Invented" means made-up traffic,
"recorded" means the owner's private recordings.

| Date | Step | State | Proven by | Data |
| --- | --- | --- | --- | --- |
| 2026-12-24 | After the release candidate | At the owner's wish: icon or model but never both (C-140), a pickup and a fire truck (C-141), and all 32 aircraft made again with a detailed and a light file (C-142). A callsign that adsbdb refuses no longer counts as a failing service (C-51). Open: the speed, PERF-1 and MDL-4, on these models | [`REPORT.md`](REPORT.md): 83 public and 8 private lines pass, 81 faults caught, clean clone passes | Invented, recorded; the live copy on real providers |
| 2026-12-24 | 8 and 9. Side by side, and release candidate | Both apps get the same made-up feed at 62 moments; the pictures of 30 views were judged twice by an agent that had not seen the work. All it found is corrected or has a row in section 3 (C-130 to C-139). README tried by a fresh agent. The owner's live copy runs on real providers | [`REPORT.md`](REPORT.md) has every result | Invented traffic for the tests, recorded for `verify:private`, and one evening of real data |
| 2026-12-23 | 7. Cameras | Built and reviewed: Arrival Cam, Takeoff Cam and the Tour, with offers, waiting, replays of their own and exact return. All seven review findings are fixed: leaving by a real turn of the wheel or by a click, a film of nobody, a tab hidden during the Tour, a replay that ends too early, the HUD after a camera, and the Tour's hard cut. The time-lapse has its trails back. See C-118 to C-129, decisions 120 to 125 and SPEC-CHANGES 48 to 57 | `npm run verify -- --through 7` ends with 0: 80 passed, 0 failed, 3 not due, 161 of 161 parity rows, 717 unit tests. On the page, before and after the fixes, with a throwaway script: six wheel events 50 ms apart left the camera thousands of km from where it had been, now 0 m; `?` after leaving by a click did nothing, now it opens help; Esc and C at once left Arrival Cam waiting without a subject, now the offers come. `npm run verify:mutants -- --through 7 --only` CAM-1 to CAM-8: all eight caught. macOS, headless Chromium | Invented traffic and coloured map tiles only |
| 2026-12-23 | 6. Replay, ground map, flight search | Built and reviewed: replay with its timeline, clips and simulated rush, the ground map, the flight search with links and radio messages, `npm run demo:flights`. All five review findings are fixed: a clip opens at the first frame that has its aircraft, an overtaken clip is no failure, a made-up replay is never called real, the demo prints its links, and the pages notice that the device slept. See C-71 to C-83, decisions 97 to 100 and SPEC-CHANGES 29 to 35 | `npm run verify -- --through 6` ends with 0: 72 passed, 0 failed, 11 not due, 138 of 138 parity rows, 703 unit tests. The first full run, beside three others at a load of up to 108, failed: eight IDs ran out of time, a unit test and the rush in RPL-1 and VIEW-8 were too slow, and VIEW-4, VIEW-8 and VIEW-18 needed the fixes of step 5. That unit test has more time now. `npm run verify:mutants -- --only HIS-3,HIS-4,HIS-5 --through 6`: all three caught. macOS, Node 26.12.1, headless Chromium | Invented traffic only |
| 2026-12-23 | 5. Viewer core | Built and reviewed: the 3D page with motion, icons, models, labels, trails, drawn ground, sky and lights, views and Follow, list, details, filters, status line, links, the models page, `model:add` and `model:check`. Of the reviews' eleven findings nine are fixed here, one had been fixed by step 7 (the filmed aircraft in a long gap), and the tests that raced the page were corrected by their author. See C-84 to C-115, decisions 101 to 116 and SPEC-CHANGES 36 to 44 | `npm run verify -- --through 5` ends with 0: 66 passed, 0 failed, 17 not due, 102 of 102 parity rows, 697 unit tests. Every ID with a page part has then passed three times in a row, on a busy Mac (18 processors, load about 50). In the first run, with three full runs on the computer at once (load up to 116), ENG-1 (its page part), ENG-3, RES-4, SRC-6 and API-5 ran out of time, and one unit test that waited only 50 ms failed; that test is corrected. All other page parts passed then too. Full runs now take turns. By hand: 13 landings in 7 minutes of a simulated rush; at the ground report the wheels were at most 0.19 m up, and over 0.1 m for at most 0.1 s. Before the fix it was 2.3 to 4.05 m and about 3 s (the reviewer's figures). macOS, Node 26.12.1, headless Chromium that draws on the graphics card | Invented traffic and coloured map tiles only |
| 2026-12-23 | 4. API and stream | Built and reviewed: every endpoint, the stream, safety, development addresses, recorded and simulated history, `history:fill`. All eight review findings are fixed with unit tests that failed first; see C-63 to C-70, decisions 86 to 94 and SPEC-CHANGES 22 to 27. | `npm run verify -- --through 4` ends with 0: 41 passed, 0 failed, 42 not due, 14 of 14 parity rows, 619 unit tests. `npm run verify:mutants -- --through 4 --only` API-1 to API-7, HIS-1, HIS-3, HIS-5, HIS-6, SRC-3, SRC-5, SRC-6 and SRC-7: all 15 caught. By hand, on the real clock and a real port: with a stream open while a simulated rush was made (8.7 s on a busy Mac), its longest silence was 2.1 s, before the fix 18 to 21 s (the reviewers' figure). 200 requests for Cesium's 6 MB file on one connection that reads nothing: 194 MB of memory at most, before 1,374 MB (the reviewer's figure); 100 such connections: 267 MB, before 590 MB. macOS, Node 26.12.1 | Invented traffic only |
| 2026-12-23 | 3. Engine | Built and reviewed: classifier, runways, take-off, movements, legs, listing and route matching, history on disk, restart. The review's findings are fixed with unit tests, or answered in decisions 70 to 85 and SPEC-CHANGES 15 to 21. **The gate is not green:** `npm run verify -- --through 3` ends with 1, see below | `npm run verify -- --through 3`: 29 passed, 1 failed (the page part of HIS-4), 53 not due, 11 of 11 parity rows. Before that page part was on `main`, HIS-4 passed. `npm run verify:private -- --through 3`: ENG-1P, ENG-5P and ENG-6P pass. ENG-5P: lowest precision 96.8%, lowest recall 93.5%. ENG-6P: 99.31% of reports get the old status, and each other one is explained. `npm run verify:mutants -- --through 3`: 22 caught, 0 missed, 6 invalid (MRG-1 to MRG-6 have no patch). macOS | Invented for `verify`; recorded for `verify:private` |
| 2026-12-23 | 1. Sources | Done, and reviewed: scheduler, storage of daily counts, settings, plugin folders, and the public sources adsb-fi, adsb-lol, readsb-local, metar and adsbdb. The review's 13 findings were each reproduced or read in the code: 11 are fixed with a unit test that failed first, and two are recorded instead (SPEC-CHANGES 11, decision 68). They include the merge of step 2 | `npm run verify -- --through 1`: typecheck, all unit tests, PUB-3, PUB-6, SRC-1 to SRC-5 and SRC-7 pass, with rows P-A01 and P-A02. With `npm run verify -- --only MRG-1,MRG-2,MRG-3,MRG-4,MRG-5,MRG-6 --through 2`, MRG-1 to MRG-5 and all ten server parts of MRG-6 pass; the command itself fails, see below. `npm run verify:mutants -- --only SRC-1,SRC-2,SRC-3,SRC-4,SRC-5,SRC-7 --through 1`: all six caught. macOS, Node 26.12.1 | Invented replies and traffic only |
| 2026-12-23 | 0. Foundation | Done: model checks, both packs, two maps, simulator with truths, test harness, and a server that starts, answers 404 and closes | `npm run verify -- --through 0`: typecheck, 147 unit tests in 16 files, PUB-3 and PUB-6 pass; the 79 later IDs of `verify` are listed as "not due". `npm run verify:mutants -- --only PUB-3`, then PUB-6: both caught. macOS, Node 26.12.1 | Invented traffic only. The MSP pack holds the old app's geometry, from OpenStreetMap |
| 2026-12-23 | Design | Interfaces fixed after two reviews; every body still says `notBuilt` | Typecheck only | None |

## Not checked

[`REPORT.md`](REPORT.md) lists what is still unchecked in the release candidate. Below is what each step left open when it ended. Where
a step says that `verify:private`, `verify:perf` or the deliberate faults were not run, the report has the later result.

After step 7:

- That keys after a click do no harm is proven by
  unit tests of the rule (`ending.test.ts`) and was tried once on the page, not by an acceptance test. No real trackpad was used.
- The hidden tab, the dip in the Tour's arrival beat and the replay that ends too early were tried in Node only, with stand-ins for the page.
- That "Hide HUD" does not cover the lower third was measured at 640x400 without letterbox; no test keeps it so.
- Nobody has watched the cameras in motion in a visible window, over real map pictures, at night, or beside the old app. Pictures were
  looked at one by one, by day.
- The Tour's fallback when a recording fails or takes over 3 s, and its time-lapse over an hour full of traffic, were not run.
- `#clipCam` on a clip with enough to film, and the end card "went around", have no test.
- `verify:private` (with PAR-2P and PAR-3P) and `verify:perf` were not run for this step.

After step 6:

- Three of the review's fixes are proven by unit tests only: where a clip begins, the badge of a made-up replay in a gap, and a
  device that slept. The overtaken clip has one for the replay, none for the window. No real phone or computer was put to sleep.
- A rush that takes the server over 30 s to make fails RPL-1 and VIEW-8. That happened at a load of about 100.
- The faults C-75, C-76, C-78, C-79, C-82 and C-83 have no test of their own.
- The ground map was opened only in headless Chromium, at the size of a phone and of a computer: no Safari and no real phone.
- A day with about a thousand flights in the search window: its speed was not measured.
- An impossible date such as 30 February in an imported file of messages is read as 2 March.
- `verify:private` (with PAR-2P and PAR-3P, the comparison with the old app) was not run for this step.

After step 5:

- **At phone width the flight list covers the 3D page.** The 3D page on a phone is not a goal; the owner has said so. Only the ground
  map (step 6) is made for a phone. SPEC section 5 names Chrome, Edge and Safari on a computer for the 3D page.
- Nobody has looked at the page in a visible window, with real traffic or with real map pictures. The look was judged from single
  pictures without a window, not in motion. Night and haze over real photos are not judged.
- Only headless Chromium on a Mac was used: no Safari, Edge or Linux, where drawing is done in software.
- Speed (MDL-4, PERF-1): only the lead measures it, on an idle computer.
- No screen reader was tried. Names, states and announcements were read from the page.
- The deliberate faults for the tests of this step (`verify:mutants`) and `verify:private` were not run again.
- Landings of real aircraft that are told to be down before 500 m past the threshold: tried only with an invented course.
- An airport beside the 180th meridian: the drawn surface would ask for far too many tiles there.
- A model file that fails while the map uses it, and the limit of 12 heavy models at once, have no test of their own.
- After a second landing told only by the ground flag (C-107), no test looks at the nose.
- `Show all` in the list does not switch vehicles on, as in the old app. VIEW-8 expects it.

After step 4:

- The page parts of HIS-4 and HIS-5 are due in step 6. They failed here until their author marked them so.
- No page was opened in a browser for this step: page load sizes (API-6), the badge of simulated traffic (API-5) and the page
  policy at work are due in step 5.
- The 30 s limit for a reply that nobody takes was tested with 0.3 s in its place, by a client on the same computer. No slow
  network was tried.
- A computer clock that is put right while the server runs still stops the display and the record until a restart (decision
  68). Only the restart is fixed.
- A file that cannot be read for a moment was tried with a pretended error, not with a real shortage.
- `history:fill` while a server uses the same folder: the tool's header says not to, and nothing prevents it.
- PUB-3 takes an aircraft model such as PA-28R for a runway name. No file has one now; the test's author may allow it.
- `verify:private` was not run again after these fixes.

After step 3 (settled since: MRG-1 to MRG-6 have deliberate faults, and P-B21 is proven by RES-1):

- **The page parts of HIS-4 and HIS-5** (`HIS-4.browser.test.ts`, `HIS-5.browser.test.ts`) fail with "the flights are listed". They use
  the flight search, which is built in step 6, but do not say `step: 6`, so they already count as due in steps 3 and 4. The
  tests' author has to add it. Their server parts pass.
- ENG-1P and ENG-6P know no excuse for C-56 and C-57. The recorded morning has no case of them; another recording may.
- That movements are taken from the picture also when history is off has no test: the app gives no way to see it.
- No stream source exists; the age of a stream's rows was tried with invented plugins only.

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
