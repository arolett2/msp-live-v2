# Release candidate: report

**Not done yet: the speed is not known.** PERF-1, the speed beside the old app, was never measured. It needs the Mac to itself for about 51
minutes, and refused to start because other work was using it. MDL-4, the speed with one heavy model, passed on 2026-12-24 at 00:27, but
before all aircraft were made again in more detail, so it has to run again with PERF-1.

Every other test ran on the commit named below and passes: the public ones, the private ones and the clean clone. All 162 rows of `PARITY.md`
are proven, and every deliberate fault is caught.

"Invented" is made-up traffic, "recorded" the owner's private recordings, "live" the real providers.

## Try it

```
npm ci
npm start -- --simulate rush
```

[`README.md`](../README.md) has the rest. With the private folder in place, `CONFIG_PATH=plugins/owner.config.json npm start`
adds the owner's flight listing, broadcasts and map.

## Results

All of these but the speed ran on commit `c342265`, on one Mac (macOS, Node 26, headless Chromium unless said otherwise).

### Public tests: `npm run verify`

Parity rows proven: 162 of 162. Data: invented.

| ID | Result | Time | Checked |
| --- | --- | --- | --- |
| typecheck | PASS | 4.0 s | all |
| unit tests | PASS | 46.4 s | 727 tests in 91 files |
| PUB-3 | PASS | 4.3 s | 346 samples |
| PUB-6 | PASS | 1.0 s | 718 samples |
| SRC-1 | PASS | 1.2 s | 148 samples |
| SRC-2 | PASS | 8.3 s | 1944 samples |
| SRC-3 | PASS | 2.0 s | 70 samples |
| SRC-4 | PASS | 1.9 s | 46 samples |
| SRC-5 | PASS | 2.6 s | 66 samples |
| SRC-7 | PASS | 3.9 s | 18 samples |
| MRG-1 | PASS | 4.4 s | 8159 samples |
| MRG-2 | PASS | 25.2 s | 22722 samples |
| MRG-3 | PASS | 5.2 s | 713 samples |
| MRG-4 | PASS | 5.1 s | 1100 samples |
| MRG-5 | PASS | 3.5 s | 223 samples |
| MRG-6 | PASS | 29.5 s | 3337 samples |
| ENG-1 | PASS | 27.1 s | 1895 samples |
| ENG-2 | PASS | 43.7 s | 20511 samples |
| ENG-3 | PASS | 39.6 s | 123988 samples |
| ENG-4 | PASS | 23.8 s | 12045 samples |
| ENG-7 | PASS | 2.2 s | 478 samples |
| RES-1 | PASS | 11.7 s | 129 samples |
| RES-2 | PASS | 5.7 s | 100 samples |
| RES-3 | PASS | 4.6 s | 211 samples |
| RES-4 | PASS | 22.1 s | 265 samples |
| RES-5 | PASS | 17.6 s | 89 samples |
| RES-6 | PASS | 7.4 s | 6645 samples |
| HIS-2 | PASS | 6.7 s | 20 samples |
| HIS-3 | PASS | 21.7 s | 174 samples |
| HIS-4 | PASS | 15.2 s | 67 samples |
| SRC-6 | PASS | 27.2 s | 81 samples |
| API-1 | PASS | 17.7 s | 211 samples |
| API-2 | PASS | 5.3 s | 2961 samples |
| API-3 | PASS | 5.4 s | 33539 samples |
| API-4 | PASS | 10.8 s | 532 samples |
| API-5 | PASS | 51.0 s | 433 samples |
| API-6 | PASS | 52.3 s | 17791 samples |
| API-7 | PASS | 9.8 s | 60 samples |
| HIS-1 | PASS | 18.3 s | 49462 samples |
| HIS-5 | PASS | 44.2 s | 304 samples |
| HIS-6 | PASS | 30.0 s | 4528 samples |
| VIEW-1 | PASS | 20.6 s | 870 samples |
| VIEW-2 | PASS | 33.5 s | 738 samples |
| VIEW-3 | PASS | 14.1 s | 6936 samples |
| VIEW-4 | PASS | 33.7 s | 391 samples |
| VIEW-5 | PASS | 35.9 s | 1204 samples |
| VIEW-6 | PASS | 60.3 s | 52 samples |
| VIEW-7 | PASS | 11.3 s | 63 samples |
| VIEW-8 | PASS | 41.9 s | 175 samples |
| VIEW-9 | PASS | 20.5 s | 55 samples |
| VIEW-10 | PASS | 44.9 s | 237 samples |
| VIEW-11 | PASS | 18.8 s | 101 samples |
| VIEW-12 | PASS | 9.4 s | 69 samples |
| VIEW-13 | PASS | 32.7 s | 169 samples |
| VIEW-14 | PASS | 18.2 s | 65 samples |
| VIEW-15 | PASS | 7.3 s | 20 samples |
| VIEW-16 | PASS | 20.7 s | 1079 samples |
| VIEW-18 | PASS | 10.0 s | 26 samples |
| MDL-1 | PASS | 8.8 s | 45 samples |
| MDL-2 | PASS | 5.4 s | 28 samples |
| MDL-5 | PASS | 9.2 s | 1086 samples |
| VIS-1 | PASS | 18.1 s | 30 samples |
| MDL-3 | PASS | 68.2 s | 508 samples |
| MOT-1 | PASS | 21.2 s | 546639 samples |
| MOT-2 | PASS | 4.5 s | 2695 samples |
| MOT-3 | PASS | 12.9 s | 502981 samples |
| GND-1 | PASS | 18.1 s | 167 samples |
| GND-2 | PASS | 11.0 s | 40 samples |
| GND-3 | PASS | 13.7 s | 39 samples |
| RPL-1 | PASS | 28.4 s | 142 samples |
| COM-1 | PASS | 8.3 s | 102 samples |
| VIEW-17 | PASS | 6.1 s | 18 samples |
| CAM-1 | PASS | 23.5 s | 105 samples |
| CAM-2 | PASS | 12.7 s | 36 samples |
| CAM-3 | PASS | 20.6 s | 87 samples |
| CAM-4 | PASS | 7.1 s | 30 samples |
| CAM-5 | PASS | 33.1 s | 35 samples |
| CAM-6 | PASS | 52.9 s | 116 samples |
| CAM-7 | PASS | 61.0 s | 146 samples |
| CAM-8 | PASS | 40.1 s | 91 samples |
| PUB-1 | PASS | 6.1 s | 2860 samples |
| PUB-2 | PASS | 0.7 s | 167 samples; OLD_APP is not set: the files were NOT compared with the old app |
| PUB-5 | PASS | 14.3 s | 111 samples |

### Private tests: `npm run verify:private`, with `OLD_APP`

Parity rows proven: 10 of 10. Data: recorded, and the old app run from a temporary copy.

| ID | Result | Time | Checked |
| --- | --- | --- | --- |
| typecheck | PASS | 4.0 s | all |
| unit tests | PASS | 42.0 s | 727 tests in 91 files |
| ENG-1P | PASS | 2.1 s | 203896 samples |
| ENG-5P | PASS | 7.9 s | 1801706 samples |
| ENG-6P | PASS | 4.7 s | 230158 samples |
| PAR-1P | PASS | 167.0 s | 1616 samples |
| PAR-2P | PASS | 35.7 s | 65 samples |
| PAR-3P | PASS | 146.2 s | 62 samples |

### A clean clone: `npm run verify:install`

| ID | Result | Time | Checked |
| --- | --- | --- | --- |
| typecheck | PASS | 3.9 s | all |
| unit tests | PASS | 42.2 s | 727 tests in 91 files |
| PUB-4 | PASS | 397.4 s | 99 samples |

### Speed: `npm run verify:perf`, with `OLD_APP`

From an earlier commit, before the detailed aircraft. Both tests must run again.

| ID | Result | Time | Checked |
| --- | --- | --- | --- |
| typecheck | PASS | 2.9 s | all |
| unit tests | PASS | 15.7 s | 718 tests in 91 files |
| MDL-4 | PASS | 63.9 s | 40 samples |
| PERF-1 | FAIL | 60.9 s | tools/perf.ts: This takes about 51 minutes. A browser window opens 12 times: leave it in front, uncovered, and do nothing else on this computer until it is done. Ctrl+C stops it. This computer is b... |

### Deliberate faults: `npm run verify:mutants`

81 caught, 0 missed, 0 invalid in one run of all of them. Each fault is put into a copy of the code, and its test must notice.

## The two checks by a fresh agent

**Adding a model from the README alone.** An agent that had seen neither the code nor the spec added one model as public and
as a private airline copy, with only the README. Every command worked the first time, and both models were drawn on the map. It could not
tell from the README how to judge the nose, or how to see a type that the made-up traffic does not have; both are in the
README now. It also found that the models page did not say when a model is stretched, and that two models with one name could not be
told apart. Both are fixed.

**The pictures beside the old app.** Two agents that had not seen the work each looked at all 30 pairs: 13 views by day and by night, the three cameras and the
ground map. The first found the new one worse in five points: the picture stood 31 px too high, taxi lines were missing in filmed
shots, signs were too dark at night, the airline had left the caption's title, and the Tour's counts were not bold. All five are
corrected. The second found those gone, and some small differences that no row named. One was a real fault, and is corrected:
the engines of the two regional jets sat about a metre too far back. The others have a row in section 3 of the spec now. One is neither: a
dark line, 16 px long and one high, on the ground beside Terminal 1. It is a seam in the engine's shadows, which both apps
use with the same settings.

This was before the icon, the vehicles and the aircraft were changed at the owner's wish (C-140 to C-142), so the new aircraft were judged
only beside the ones before them, by the agent that made them and by the lead.

The pairs are in `plugins/compare/` on the owner's computer. They show the old app's map and names, so they are not in this
repository. `OLD_APP=<its folder> node tools/compare/index.ts --out plugins/compare` makes them again.

## With real data

The first live run was left to the owner by the spec. The owner asked for it during the build, on the evening of 2026-12-23.

- adsb.fi, adsb.lol, aviationweather.gov, adsbdb, the private flight listing and the broadcasts all answer in the form we expected.
- About 50 aircraft, the weather, the runway in use, a real landing followed to its taxi, a replay of the recorded hours and
  the flight search worked, without an error on the page.
- adsb.fi and adsb.lol refused requests (429) while two old servers asked from the same address. The new one slowed down as it
  should. After the old ones were stopped there were two refusals in the first seconds, and none in the next 75 requests.
- It led to one change: the airport writes "Departed" when an aircraft leaves its gate, and a taxiing aircraft then lost its
  gate and route (C-116).
- Few aircraft matched the listing that night (6 of 48). The airport lists flights only from about an hour back, and snow had
  delayed most.
- Not tried: a whole day, the links to radio services, and whether a really taxiing aircraft now keeps its gate.

## Not checked

- **VIEW-8 failed twice on 2026-12-24 between 08:10 and 08:20**, each time because the test's first request to its own server was cut off
  (`ECONNRESET`). The cause is not known. Right after it, the test passed 9 times in a row, and 1,235 fresh servers answered
  their first request. Under a load above 50 it also fails because the made-up rush takes over 30 s.
- **Positions of doors and nose wheels, and part of the landing gear of the CRJ and A220,** are from memory. The other main measurements come from published
  figures, named in each plan in `tools/build-models/`.
- **Another browser or system.** Safari, Edge, Linux and Node 24.
- **In motion.** Nobody has watched a film, or the page for longer, beside the old app. Pictures were judged one by one.
- **People who use a screen reader, or a trackpad.** Names and announcements were read from the page; wheels and keys were sent by a tool.
- **The 3D page on a phone.** It is not a goal: there the list covers the map. The ground map was tried at a phone's size, not on a phone.
- **A computer that sleeps** was imitated, not put to sleep.
- **Terms of use** of adsbdb and aviationweather.gov are not confirmed.
- **Runway widths at MSP** come from public directories, not from the FAA.
- Some corrected faults of the old app have no test of their own. Section 3 of the spec says so in each row.
- What each step left open is in [`STATUS.md`](STATUS.md).

## What changed while building

- [`SPEC-CHANGES.md`](SPEC-CHANGES.md): 61 departures from the spec that was reviewed, each with its reason. Any of them can be vetoed.
- [`SPEC.md`](../SPEC.md), section 3: 127 deliberate differences from the old app, among them its faults found while building.
- [`DECISIONS.md`](DECISIONS.md): 127 choices the spec left open.

The ones most worth a look:

- An aircraft is drawn as its icon or its model, never both (C-140). The owner asked for it, as for the next two.
- Emergency vehicles are fire trucks and all others pickups (C-141). Nobody reports what kind of truck it really is.
- All aircraft were made again in more detail, with a light file for all but close-ups (C-142).
- The public map is from the US Geological Survey, with our own drawing of runways, taxiways and terminals up close. Your copy can keep
  the old one (C-29).
- The flight listing, the broadcasts and the links to radio services are private plugins (C-30).
- adsb.fi is asked first and adsb.lol stands by (C-21). The old order was refused often.
- An aircraft that taxis out keeps its gate when the airport already says "Departed" (C-116, change 45).
- The selected aircraft's label is yellow, and labels stand above aircraft, not on them (C-130, C-131).
- Night labels and signs really are dimmer now. The old app meant to do it, and did not (C-139).
- Aircraft keep an even light. In the old app their shaded sides grew darker some time after they appeared (C-94).
- Clocks show 24 hours everywhere (C-138).
- The 3D page is not made for a phone; the ground map is.

## Left to the owner

1. Try it beside the old app.
2. Let it run live for a day.
3. Confirm the terms of adsbdb and aviationweather.gov.
4. Done on 2026-12-24: the owner had it published at <https://github.com/arolett2/msp-live-v2>, before the speed test had run.
