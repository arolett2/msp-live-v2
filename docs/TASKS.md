# Tasks

Who builds what, step by step. [`SPEC.md`](../SPEC.md) section 13 has the steps and gates; this file divides each into lanes that
can run at the same time. [`BUILDING.md`](BUILDING.md) has the rules.

## How a step runs

1. **Test author.** Writes the step's acceptance tests from the spec, [`PARITY.md`](../spec/PARITY.md) and the two architecture
   files, before the builders start, and later one mutant patch for each ID. Never a builder of the same step. Owns
   `tests/acceptance/`, `tests/mutants/`, `tests/fixtures/` and `plugins/tests/`.
2. **Builders.** One lane, one worktree (`tools/dev/worktree.sh <lane>`), one brief: its row below.
3. **Reviewer.** A fresh agent with the spec and the change.
4. **Lead.** Merges, runs `verify --through <step>`, and owns the shared files.

## Rules for every lane

- Change only the files in your row, and unit tests in `packages/<name>/test/`. Files are listed once in a step, so two lanes
  never edit the same one. A new file goes beside yours; its name goes to the lead.
- `{a,b}.ts` means `a.ts` and `b.ts`. A name ending in `/` is the whole folder.
- **Must pass**: your lane finishes these. The page row of a server test is in that test's `.browser.test.ts`. Everything
  from earlier steps must go on passing. A row can sit in the test of another lane: then that lane finishes the test and
  you finish the row.
- **May assume**: build against the types, which are fixed. Where another lane's code is not merged yet, use a stand-in in
  your own unit tests, never in the product, unless the row says so.
- **Only the lead** changes `spec/`, `docs/`, `package.json`, `package-lock.json`, `tsconfig.json`, `tests/registry.ts`,
  `tests/harness/index.ts`, `packages/*/src/index.ts`, `packages/*/package.json`, `packages/engine/shared.ts` and `tools/dev/`.
  Send the lead the line you need. An exported type is changed the same way.
- `app.ts` in the server and `main.ts` in the viewer join everything. One lane owns each of them in a step.

## Step 0. Foundation

0A merges `geometry.ts` and the packs first; 0C needs them. 0B and 0D do not wait.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **0A** Numbers, packs, maps | `packages/model/src/geometry.ts`<br>`packages/model/src/altitude.ts`<br>`packages/model/src/validate.ts`<br>`loadPack` in `packages/server/src/plugins.ts`<br>`airports/`<br>`visuals/map/` | Its unit tests | – | Nothing. The packs come from the old airport file, with origin and licence in each pack's `licences` |
| **0B** Harness | `tests/harness/{acceptance,fake-fetch,folders,no-network,truth}.ts`<br>`tools/{verify,verify-rules,acceptance-run,mutants}.ts` | PUB-3, PUB-6 | – | Types of `Scenario` and `Truth`. Its own unit tests use invented truths until 0C is merged |
| **0C** Simulator | `sources/simulator/` | Its unit tests | – | Geometry and both packs from 0A. Unit tests check each scenario against the truth table and that two equal scenarios agree |
| **0D** Empty server | `packages/server/src/{clock,config,http,start,main,app}.ts`<br>`tests/harness/{test-app,life,sources}.ts` | Its unit tests | – | `loadPack` from 0A by type; tests pass a pack made by hand until it is merged. `createApp` starts, answers 404 and closes |

## Step 1. Sources

No order. 1B joins the three at the end.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **1A** Scheduler | `packages/server/src/{scheduler,storage}.ts` | SRC-2, SRC-3, SRC-5 | P-A01 | `ConfiguredSource` by type; a virtual clock and fake fetch from step 0. The saved daily count is made here and proved again by SRC-6 |
| **1B** Plugins and settings | `packages/server/src/{plugins,config,app,start}.ts`<br>`tests/harness/{sources,test-app,life}.ts` | SRC-4, SRC-7 | – | The scheduler by its interface; the public plugins from 1C for SRC-7. Until step 2 batches end in `app.ts`; unit tests read them from the scheduler's `onBatch` |
| **1C** Public sources | `packages/source-kit/src/{reading,conformance}.ts`<br>`sources/{adsb-fi,adsb-lol,readsb-local,metar,adsbdb}/` | SRC-1 | P-A02 | Nothing from the others: `checkSource` has its own clock and context. Replies are invented; no provider is contacted |

## Step 2. Tracks

No order; 2A finishes the MRG tests once 2B is merged.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **2A** Merge | `packages/server/src/{provider-clock,merge}.ts` | MRG-1, MRG-2, MRG-3, MRG-4, MRG-5, MRG-6 | P-A03 | `ReceivedBatch` and `SourceStanding` as the scheduler gives them. Its unit tests call the merge directly; the MRG tests need 2B merged |
| **2B** From tracks to flights | `packages/server/src/{picture,live,app}.ts`<br>`packages/engine/src/resolve.ts` | Its unit tests | – | The merge by its interface. Until step 3, `picture.ts` has a small stand-in for the engine (role `ground` or `passing` from the ground flag), and the resolver fills position, identity and `held` only; other facts are `pending`. The MRG tests read only those |

## Step 3. Engine

3A merges `runways.ts` first, for 3B. 3D joins last.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **3A** Status rules | `packages/engine/src/{classify,takeoff,runways,engine}.ts` | ENG-1, ENG-1P, ENG-2, ENG-4, ENG-5P, ENG-6P, ENG-7 | P-B01, P-B02, P-B04, P-B05, P-B08 | `MovementDetector` from 3B by type; ENG-2 and ENG-4 need it merged. `engine.ts` calls the rules in the fixed order: take-off, runway, classifier, movement |
| **3B** Movements and disk | `packages/engine/src/{movements,legs}.ts`<br>`packages/server/src/{history,saved-state}.ts` | HIS-3, HIS-4 | P-B10, P-J03 | `runwayUnder` and `runwayAhead` from 3A; `Storage` from step 1. The layout of the hour file is its own choice; the encoder for the wire is step 4. HIS-4 needs 3D merged |
| **3C** Schedule, route, words | `packages/engine/src/{airlines,schedule,route,resolve}.ts`<br>`packages/model/src/wording.ts` | RES-1, RES-2, RES-3, RES-4, RES-5, RES-6 | P-B11 | `RecordedStatus` as written in the contract; its unit tests make their own. It takes over `resolve.ts` from 2B |
| **3D** Joining | `packages/server/src/{picture,claims,live,app}.ts`<br>`tests/harness/old-app.ts` | ENG-3, HIS-2 | – | Everything above by interface. Of `old-app.ts` only `oldAppFile` now. Two pictures when a source may not be recorded |

## Step 4. API

4B merges `api.ts` with its simplest replies first.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **4A** Stream | `packages/server/src/{stream,live}.ts`<br>`packages/model/src/live-picture.ts` | API-2, API-3 | – | `StreamSink` from 4B by type; tests use `app.viewer()`, which needs no socket |
| **4B** Requests | `packages/server/src/{api,http,app,start,config}.ts` | API-1, API-4, API-6, API-7 | P-J02 | The stream hub, histories, route book and visuals by interface. Owns the development addresses. The page sizes in API-6 are part of 5B |
| **4C** Recorded traffic | `packages/model/src/history.ts`<br>`packages/server/src/{history,simulated-history}.ts`<br>`tools/history-fill.ts` | API-5, HIS-1, HIS-5, HIS-6 | P-G17, P-J05 | The store from 3B, which it takes over. Endpoints from 4B; until then it tests the store and the encoder directly |
| **4D** Lookups and visuals | `packages/server/src/{route-book,visuals,glb}.ts` | SRC-6 | – | `Scheduler.lookup` from step 1. `findVisuals` is proved in step 5 (MDL, VIS-1, VIEW-18); here by unit tests on small files it makes |

## Step 5. Viewer core

**5B comes first**: it merges a page that opens, with store, stream, clock, frame loop, an empty scene and `viewerTest` for time and camera. Until then 5A, 5C and 5D build their pure files, tested in Node. 5B then goes on with labels and the rest.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **5A** Motion, aircraft, moving around | `packages/motion/src/`<br>`packages/viewer/src/scene/{aircraft,lod,trails,pick}.ts`<br>`packages/viewer/src/state/trails.ts`<br>`packages/viewer/src/camera/{views,pose}.ts`<br>`packages/viewer/src/ui/compass.ts` | MOT-1, MOT-2, MOT-3, VIEW-2, VIEW-3, VIEW-5, VIEW-14 | P-A07, P-B20, P-C01, P-C04, P-C05, P-C07, P-C10, P-C11, P-C12, P-C13, P-C14, P-C23, P-C24, P-D01, P-D02, P-D03, P-D04, P-D05, P-D06, P-D07, P-D11, P-D12, P-D13, P-E01 | Scene, frame order and `private.ts` from 5B. `chooseModels` and `load.ts` from 5D; until merged, icons only. Buttons and panel from 5C, by their ids |
| **5B** Frame, state, labels, test surface | `packages/viewer/build.ts`<br>`packages/viewer/src/main.ts`<br>`packages/viewer/src/api.ts`<br>`packages/viewer/src/state/{clock,store,stream}.ts`<br>`packages/viewer/src/scene/{cesium,private,frame,layers,labels,declutter}.ts`<br>`packages/viewer/src/testing/`<br>the build line in `packages/server/src/main.ts`<br>`tests/harness/{browser,folders}.ts` | VIEW-1, VIEW-4, VIEW-6, VIEW-15, VIS-1 | P-C02, P-C18, P-C19, P-C20 | Everything the other three make, by type. Also the page sizes in API-6. Adds each lane's part to `main.ts` when that lane is merged |
| **5C** The page | `packages/viewer/public/{index.html,style.css}`<br>`packages/viewer/src/state/{feed-status,filters,list,links,storage}.ts`<br>`packages/viewer/src/ui/{layout,toolbar,panel,list,status,help,type-picker,roving,keyboard}.ts`<br>`packages/engine/src/{type-filter,size-sort}.ts` | VIEW-7, VIEW-8, VIEW-9, VIEW-10, VIEW-11, VIEW-12 | P-A04, P-A05, P-A06, P-A08, P-A09, P-A10, P-A11, P-B03, P-B06, P-B07, P-B09, P-B12, P-B13, P-B14, P-B15, P-B16, P-B17, P-B18, P-D08, P-D09, P-D10, P-E02, P-E03, P-E04, P-E05, P-E06, P-E07, P-E08, P-E09, P-E10, P-E11, P-E12, P-E14, P-E15, P-E16, P-E18, P-E20, P-E21, P-F01, P-F02, P-F03, P-F04, P-F07, P-F08, P-F10, P-F11, P-F12, P-F13, P-F14 | Writes every element of the page contract now, also those of steps 6 and 7, hidden. `views.ts` and Follow from 5A, `setPictureCentre` from 5B. The catalog from 5D |
| **5D** Models, ground and sky | `packages/engine/src/catalog.ts`<br>`packages/viewer/src/visuals/`<br>`packages/viewer/src/main-models.ts`<br>`packages/viewer/public/models.html`<br>`packages/viewer/src/scene/{ground,sky,airport-lights}.ts`<br>`tools/{model-rules,model-add,model-check,fetch-airport}.ts`<br>`tools/build-models/`<br>`visuals/aircraft/`<br>`README.md` (models) | MDL-1, MDL-2, MDL-3, MDL-4, MDL-5, VIEW-13, VIEW-16, VIEW-18 | P-C03, P-C06, P-C08, P-C09, P-C15, P-C16, P-C17, P-C21, P-C22, P-J06 | Merges `catalog.ts` and the 33 models first: 5A and 5C need them. Layers from 5B; signs and gate names are drawn by 5B's labels; the sun from 5A. MDL-4 is run by the lead |

## Step 6. Ground, replay, search

6A merges `controller.ts` first, for 6C. 6B does not wait.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **6A** Replay | `packages/viewer/src/replay/controller.ts`<br>`packages/viewer/src/state/clock.ts`<br>`packages/viewer/src/ui/{timeline,status}.ts`<br>`packages/viewer/src/main.ts` | RPL-1 | P-G01, P-G02, P-G03, P-G04, P-G05, P-G06, P-G07, P-G18, P-E13, P-F05, P-F15 | The history endpoints; `#timeline` and `#quietChip` are in the page already. Later parts of VIEW-6, VIEW-8 and VIEW-10 |
| **6B** Ground map and commands | `packages/viewer/public/{ground.html,ground.css}`<br>`packages/viewer/src/main-ground.ts`<br>`packages/viewer/src/ground/rules.ts`<br>`packages/viewer/src/ui/toolbar.ts`<br>`tools/demo-flights.ts` | GND-1, GND-2, GND-3, VIEW-17 | P-I01, P-I02, P-I03, P-I04, P-I05, P-I06, P-I07, P-I08, P-I09, P-I10, P-I11, P-I12, P-E19, P-J01, P-J04 | Store, stream and clock from 5B. `toolbar.ts` only for the links block. The demo's clips need 6C: that part comes last |
| **6C** Flight search, clips, messages | `packages/engine/src/flight-search.ts`<br>`packages/viewer/src/replay/messages.ts`<br>`packages/viewer/src/ui/{flight-search,clip}.ts` | COM-1 | P-G08, P-G09, P-G10, P-G11, P-G12, P-G13, P-G15, P-G16, P-F09, P-F16 | `Replay` from 6A by type. `#clipCam` does nothing until step 7. Later parts of VIEW-7 and VIEW-10 to VIEW-12 |

## Step 7. Cameras

**7A comes first**: session, shots and captions. Until then 7B and 7C build their rules, tested in Node.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **7A** Session and Arrival Cam | `packages/viewer/src/camera/{session,shots,arrival,run-arrival}.ts`<br>`packages/viewer/src/ui/{captions,clip}.ts`<br>`packages/viewer/src/main.ts` | CAM-1, CAM-2, CAM-7, CAM-8 | P-B19, P-H01, P-H02, P-H03, P-H04, P-H05, P-H06, P-H07, P-H13, P-H18, P-H19, P-H20, P-G14, P-F06 | `motion` coasts and `Replay` can put a place back. The takeoff half of CAM-8 is 7B's, the Tour half of CAM-7 is 7C's. Later parts of VIEW-7 and VIEW-10 to VIEW-12 |
| **7B** Takeoff Cam | `packages/viewer/src/camera/{takeoff,run-takeoff}.ts` | CAM-3, CAM-4, CAM-5 | P-H08, P-H09, P-H10, P-H11, P-H12 | `SessionHandle`, shots and captions from 7A. The offers block is 7A's; it gets its list from `takeoffOffers` |
| **7C** Tour | `packages/viewer/src/camera/{tour,run-tour}.ts` | CAM-6 | P-H14, P-H15, P-H16, P-H17 | The same from 7A. The evening light is already in `sky.ts` |

## Step 8. Private and parity

No order. Differences that 8B or 8C find in the product are fixed afterwards, one task each, with the files named by the lead.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **8A** Private plugins | `plugins/` (ignored by git) | PAR-2P | – | Saved replies in `OLD_APP`. Nothing it writes is tracked; `plugins/tests/` is the test author's. PAR-2P proves every **P** row a second time |
| **8B** Old against new | `tests/harness/old-app.ts`<br>`tools/compare/` | PAR-1P, PAR-3P | – | The old app from a temporary copy with a fake feed. A fresh agent, not this lane, judges the pictures |
| **8C** Speed | `tools/perf.ts` | PERF-1 | – | Only the lead runs it: it needs a visible window and an idle computer |

## Step 9. Release candidate

No order. 9B reports a missed fault to the test's author, who decides.

| Lane | Files | Must pass: tests | Must pass: parity rows | May assume |
| --- | --- | --- | --- | --- |
| **9A** Ready to publish | `README.md`<br>`LICENSE`<br>`licences.json` files | PUB-1, PUB-2, PUB-5 | P-E17 | All features are finished. `docs/REPORT.md` is the lead's |
| **9B** Proof | `tools/{verify,verify-rules,acceptance-run,mutants,clean-clone}.ts` | PUB-4 | – | Every mutant patch by the test authors. `verify:install` uses the internet for `npm ci` only |

## Earlier tests that gain a part

The registry (`tests/registry.ts`) decides when each row is due. For planning:

| Step | Tests with a new part | Lane |
| --- | --- | --- |
| 5 | Page rows of MRG-6, ENG-1, ENG-2, RES-1 to RES-5, API-5, MDL-3, MOT-1 to MOT-3; page sizes in API-6 | As the row's lane; API-6: 5B |
| 6 | VIEW-6 in a replay, VIEW-8 quiet offer, VIEW-10 `R` and timeline: 6A. VIEW-7 import, VIEW-10 `H` and search, VIEW-11, VIEW-12: 6C. RES-2, HIS-4, HIS-5, API-5 page rows | As written; page rows as the row's lane |
| 7 | VIEW-7 captions, VIEW-10 `T` `C` `D`, VIEW-11, VIEW-12 | 7A |

## Notes from earlier steps

What a builder or test author found out and a later lane needs.

| Lane | Note |
| --- | --- |
| 1A | A promise from `ctx.fetch` that nobody waits for must not become an unhandled rejection. A stream over its limit has its signal aborted inside the `emit` call that breaks the limit (both SRC-5) |
| 1A, 1B | SRC-2's P-A01 part needs `sources/adsb-fi`, so 1C lands first. SRC-7's last part needs that and 1B's `findSources` and `configureSources` |
| 1B | `test-app.ts` skips `configureSources` when a test gives no sources; drop that condition. `start()` still refuses `--simulate`, and a plain clock is not yet made skippable |
| 1C | `metar` asks aviationweather.gov for JSON: a list of `{ icaoId, obsTime (epoch seconds), altim (hPa), rawOb }`. `readReadsb` leaves out a row with neither latitude nor longitude without counting it (decision 50) |
| 1C | `checkSource` gives each case its own copy of `config`: a correct plugin may keep its memory by that object (SRC-1) |
| 2A | Decisions 51 and 52 say how the MRG tests read SPEC section 7 |
| 3A | A straight port of the old joining code fails ENG-2 and ENG-4: build C-40 to C-43 of SPEC section 3. `arrived` is what was known before the report; the role stays departing while the take-off is `airborne`; `liftedOffHere` is false during a roll and true after a detected lift-off |
| 4B | `http.ts` leaves the 2 KB address limit to `api.ts`. API replies are marked `no-store`, or they get an ETag |
| 8A | The core sends the app's `User-Agent` with every request, so a private plugin needs none. After its signal aborts a request never settles: clean up on `ctx.signal` (decision 65) |
| 9B | `npm ci` runs from `tools/clean-clone.ts`, not in a guarded test process (decision 54) |
| 3B | `HISTORY.frameGapMs` in `history.ts` still says 4,000. SPEC section 9 needs 5,000 |
| 4B | `start.ts` passes `cesiumDir: join(root, 'node_modules/cesium/Build/Cesium')` to `createApp` (API-6) |
| 4B, 4C | An unknown `simulation=` or scenario name is a 400 `bad-request` |
| 4C | `lastPlayableArrival`, `lastPlayableDeparture` and `movements3h` look back 3 hours, as in the old app. An aircraft in the air without any altitude is not recorded, as in the old app |
| 4B | API-6's day-long stream has a 9 minute limit; the test author's light server took 193 s. If the real one is near the limit, make the server faster, not the test shorter |
| 5B1 | `OpenPageOptions` gets `deviceScaleFactor?: number` (VIEW-14 on a dense screen) |
| 5B1, 5C1 | The picture's centre is shifted both ways: a timeline or clip bar at the bottom moves it up (VIEW-11) |
| 5A | An aircraft chosen in the list moves while the camera flies to it: aim at where it will be, or keep correcting (VIEW-11, within 5%) |
| 5A | An icon fades only for a model that is really drawn. The old one faded past 12 km too, where no model is |
| 5B2 | `Placed.at` holds outline corners for runway, taxiway and terminal; line points for taxi-line, ring, centreline and glow; one point for gates and signs; every light's place for `light-*`, in entries named after the runway end. `SceneReport` also gives imagery brightness, saturation, contrast and gamma, glow opacity and moonlight, so that P-C21's numbers can be read. `CameraPose.fovDeg` is Cesium's angle across the longer side, and `lookAt` keeps it |
| 5C1 | The source in `#statusText` is the source's name, not its id. Ages are never shown below 0.0 s. The clock says 00:00 at midnight, never 24:00 |
| 5D | Runway edge lights stand 1.5 m outside the pack's width. With reduced motion, beacons, strobes and running lights burn steadily and the ring does not pulse |
| 5D | `model:add` for an unknown type exits 0 and writes a `catalog` block with the measured size; for a backwards model it writes `noseAxis: "-z"` and says so. `#modelReplaces` names the best model the new one beats for its type, whatever the airline |
| 4B | `/dev/outage` with `failing: false` lets the source be polled at its next normal time; `retryInMs` is the Retry-After of the made-up failure |
| Visuals | A folder of a kind this version does not know is one problem, whatever its JSON file is called (VIS-1) |
| 6A | `buildViewer` makes its folder before it runs its parts at once; otherwise the first `npm start` can stop with EEXIST |
| 6B | `/ground.html` says "unavailable" for `server-lost`. Times on it are the airport's local time, `HH:MM`, except inside a broadcast's own words. A flight dated more than 2 s ahead refuses the whole picture, as in the old app |
| 6B | `demo:flights` takes a free port when `PORT=0`, prints its address and one `#flight=` link each for an arrival and a departure, and leaves nothing in the repository |
| 6A | Files made besides those in its row: `packages/viewer/src/replay/offers.ts`, `packages/viewer/src/ui/offer.ts`, `packages/viewer/test/{replay,offers}.test.ts`. The EEXIST fix is in `packages/viewer/build.ts` |
| 7B | The end card says "took off from 30R" and "between HH:MM:SS and HH:MM:SS". A take-off phase of `none` with "no report for 20 s" ends the camera as lost, not abandoned |
| 7A, 7B | The lower third says "lined up" and "take-off roll". The age shows once an arrival's report is over 8 s old, and always for a take-off |
| 7C | The Tour keeps the old captions, and its time-lapse badge starts with REPLAY and has its speed. It obeys the filters: `TourScene` gets `allowed(flight): boolean`. A Tour started with Follow that plays to its end finishes on Airport, without Follow; stopped early, it gives Follow back |
| 5B1 | What several parts need is in `Parts` (`src/parts.ts`). `coveredByPanels` and `freeArea()` measure the page at each call: once a frame, not once per label. A server clock has to `observe` a reply before its first timer is set |
| 5D | MOT-1 "every type stands on its lowest wheel" wants 20,000 samples, and the type table gives 20,088: taking types away can make it fail on the count alone |
