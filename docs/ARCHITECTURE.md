# Architecture

Where things go, and the agreements the code cannot show. [`SPEC.md`](../SPEC.md) says what to build;
[`BUILDING.md`](BUILDING.md) says how to work. The viewer side is in [`ARCHITECTURE-viewer.md`](ARCHITECTURE-viewer.md).

# Server side

**Frozen on 2026-12-23**, after two reviews. [`TASKS.md`](TASKS.md) divides the work.

The types in each package's `src/` are final. If a type and this file differ, the type wins. A builder may add functions to a module. Changing an exported type needs the
lead, because tests are written against it.

"Ports" names files in the old app at commit d10f0ca. `js/` means `public/js/`.

## 1. Modules

Imports go downwards only: `model`, then `source-kit` and `engine`, then `server`.

### packages/model

| File | Holds | Ports |
| --- | --- | --- |
| `index.ts` | Passes on `spec/contracts.ts`, the only place contracts are written. Import them from `@msp-live/model` | |
| `geometry.ts` | A flat map around one airport: distance, bearing, offset, place along a runway. Used by engine, simulator and motion | js/geo.js; js/runways.js:23-41 |
| `altitude.ts` | Corrected altitude; height for the rules; height for drawing | js/config.js:5-8; js/traffic.js:71-84 |
| `validate.ts` | Checks of batches, packs, models, maps and links | js/traffic.js:130-140 |
| `history.ts` | `RecordedFrame`; frames to `HistoryRange` and back to `Flight[]` | server/history.mjs:362-385; js/history-frames.js:42-52 |
| `live-picture.ts` | `applyStreamMessage`: what a stream message does to a client | new |
| `wording.ts` | Every sentence that depends on what is known | js/flight.js:27-139 |

### packages/source-kit

| File | Holds | Ports |
| --- | --- | --- |
| `reading.ts` | Reading numbers, text, JSON, the readsb format, local times | server/normalize.mjs; server/board.mjs:34-52 |
| `conformance.ts` | `checkSource`, the test every plugin runs (SRC-1) | new |
| `simulation.ts` | Types of scenarios and truths | new |

### packages/engine

| File | Holds | Ports |
| --- | --- | --- |
| `engine.ts` | `createEngine`: joins the rules; saved state; running recorded frames through it | js/takeofftrack.js:19-52; js/runways.js:66-94; js/seed.js:52-119 |
| `classify.ts` | Arriving, departing, ground, passing | js/classify.js |
| `takeoff.ts` | Line-up, roll, lift-off, rejection | js/takeoffrule.js |
| `runways.ts` | Runway ahead, runway under, runways in use | js/runways.js:43-104 |
| `movements.ts` | Confirmed movements and partial clips | js/legs.js:46-77; server/history.mjs:67-147 |
| `legs.ts` | Recorded reports cut into flights | js/legs.js:79-217 |
| `airlines.ts` | Callsign to airline codes; `airlineOf`, the airline's name, also for the viewer | js/board.js:7-20; the table in js/demo/chase.js |
| `schedule.ts` | Matching a callsign to the listing | js/board.js:21-74; js/schedule.js:39-65 |
| `route.ts` | When the route database is overruled | js/routelabel.js |
| `resolve.ts` | `resolveFlight`: one `Flight` from status and claims; counts | js/flight.js:58-129; js/flightview.js:18-49 |
| `catalog.ts`, `type-filter.ts`, `size-sort.ts`, `flight-search.ts` | Pure helpers the viewer may use, through `shared.ts`; `directionWords(movement)` is among them | js/types.js; js/typefilter.js; js/plane-size.js; js/flightbook.js:1-39 |

### packages/server

| File | Holds | Ports |
| --- | --- | --- |
| `clock.ts` | System, virtual and skippable clocks | new |
| `config.ts` | Settings from file and environment | server.mjs:13-41 |
| `plugins.ts` | Finds sources and packs; joins a source with its settings | new |
| `storage.ts` | The one folder written to; daily request counts | server/history.mjs:285-292 |
| `scheduler.ts` | Polling, back-off, standby, containment | server/feeds.mjs:24-116; server/board.mjs:80-104 |
| `requests.ts` | Every HTTP request of one source: slots, gap, daily limit, time-out, size, Retry-After. Used by `scheduler.ts` only | server/feeds.mjs:24-60 |
| `provider-clock.ts` | Age of a report when the provider's clock is wrong | js/traffic.js:117-146, new rules |
| `merge.ts` | One track per aircraft; holding and removal | js/traffic.js:117-235, new rules |
| `picture.ts` | One merge with one engine | new |
| `claims.ts` | Newest schedule, weather, bulletins, links | js/schedule.js:16-36; js/ground-data.mjs:66-76 |
| `route-book.ts` | Wanted flights, route cache, shared lookups | server/routes.mjs; js/routes.js |
| `live.ts` | Current flights; what changed; 15 min tracks | js/flightview.js:52-73 |
| `history.ts` | Frames and movements in memory and hourly files | server/history.mjs:149-388 |
| `saved-state.ts` | State kept over a restart | new |
| `simulated-history.ts` | History made for `?simulation=`, in steps, so that everything else goes on | server/http.mjs:66-80 |
| `stream.ts` | Messages to open streams | new |
| `visuals.ts`, `glb.ts` | Finding and checking models and maps | new |
| `api.ts` | One request to one reply, no sockets; static files too | server/http.mjs:22-55,95-142 |
| `http.ts` | The port, limits for size, connections and stalled clients, compression | server/http.mjs:22-65 |
| `app.ts` | `createApp`: joins the above | server.mjs |
| `start.ts`, `main.ts` | `npm start`, whose options `readArgs` reads; only `main.ts` touches the real clock, network and environment | server.mjs |

Tests may import any of these from `@msp-live/server`. Tools may too. Nothing else imports the server.

### sources

`simulator` ports server/synthetic.mjs. `adsb-fi`, `adsb-lol` and `readsb-local` are a few lines each around
`readReadsb` (server/feeds.mjs:11-14, server/normalize.mjs). `adsbdb` ports server/routes.mjs:22-42. `metar` and `vrs-routes`
are new.
A source is a folder with an `index.ts`; it needs no `package.json`. The private sources live in `plugins/`.

## 2. From a batch to the page

```
plugin ─> scheduler ─checkBatch─> app.onBatch
                                   │ 1 claims.batch          schedule, weather, bulletins, links
                                   │ 2 picture.batch         merge ─accepted reports─> engine
                                   │   recording.batch       only if the source may be recorded
                                   │ 3 history.addMovements(recording.takeMovements())   the same condition
                                   │ 4 history.offer(() => recording.frame(receivedAt))  the same condition
                                   │ 5 live.update(now)      resolveFlight for every track ─> diffLive
                                   └ 6 hub.publish(change)   delta to every stream
```

- Steps 1 to 6 run without waiting, so one batch gives at most one message. Steps 2 to 4 are for batches with positions.
- Steps 3 and 4 also need a source that may be recorded. Otherwise the arrival times of an unrecordable source would
  decide when frames are taken. For the same reason `recording.setStandings` gets the standings of recordable positions
  sources only, and is called only when one of those changes.
- `picture` and `recording` are the same object, called once, unless an enabled positions source has `mayRecord: false`.
- A timer runs every second: both pictures' `tick`, then steps 3, 5 and 6. A new route answer or a change of source
  standing runs 5 and 6; when a batch follows the change, once after the batch. So every flight is worked out again each second; `diffLive` keeps the messages small.
- A second timer runs every 60 s: `saveState(recording.save(now))`, then `history.flush()`. `close()` does both once more.
- At start, `loadState`, else the last 30 minutes of recorded frames, goes to **both** pictures as `from`. Movements made
  while running through those frames are thrown away: the history the frames came from already has them.
- The recording picture has its own merge, not only its own engine. Otherwise an unrecordable source could win an
  aircraft and so change which recordable reports were accepted.

### Agreements

| Topic | Agreement |
| --- | --- |
| `asOf` | When this value was first established, not when it was last confirmed. It moves only when the value does. How fresh the evidence is, is `position.observedAt`. For schedule facts it is when the listing was read. This keeps deltas small and lets history store each status once |
| Engine facts | `source` is `'engine'`. Role basis: `observed` for ground, vehicle, a roll, or a lift-off or landing seen here; else `inferred`. Phase basis: `observed`, `inferred` for `uncertain`. Runway basis: `inferred` only for `likely` |
| `status().role` | What the classifier and track say. The resolver alone lets a schedule row change it |
| Ground `'unknown'` | Keeps the last known side; with none, the rules read it as in the air. It never confirms a landing or lift-off, and it breaks no run of reports |
| Identity to the engine | `EngineInput.identity` holds the merged identity, so a row without a category cannot turn a vehicle into a jet |
| Same report | Same source, same place and report times less than 500 ms apart on the provider's clock: ignored, though the reply came later (decision 60) |
| Pressure | The engine never sees corrected altitude. `resolveFlight` fills `altCorrectedFt` |
| Heights in rules | Above the field. Old constants above sea level were turned into heights that are the same at MSP |
| Shared callsign | Two current aircraft with one callsign: neither is matched, reason `ambiguous`; `not-found` when the listing does not have the flight |
| Schedule reasons | A copy over 15 min old: `stale`. None ever read: `source-down` when failing, `pending` when it has not answered yet, `source-off` when there is none. A failing source's copy is used until it is stale. A stream's rows each have their own age |
| Route not asked for | `pending` if a lookup source is on, `source-off` if not, `no-callsign` without a callsign, `not-found` for a callsign that may not be looked up |
| Track in `FlightDetail` | From this server's memory only; short after a restart |

### Scheduler

- **Failure words.** The core works them out from the plugin's own requests: its time-out fired, `timeout`; the request
  could not be made, `network`; the last reply was 429, `rate-limited`; another status that is not 2xx, `http-error`;
  `BadPayload`, `SyntaxError` or a reply over 20 MB, `bad-payload`; anything else, `plugin-error`. A plugin need only throw.
- **States.** `failing`: waiting after an error. `resting`: waiting for Retry-After or for the next UTC day after `perDay`.
  `starting`: no attempt has finished. `standby`: on, not being asked. `off`: not enabled.
- **A plugin that hangs** without a request running or queued is ended after `timeoutMs` as `timeout`. Its signal aborts.
- **Requests.** `ctx.fetch` waits for a free slot and the gap, counts the request, then starts it. For poll and lookup
  the time-out covers the whole reply, which the core reads before handing it over. For a stream it covers the headers,
  and the size limit applies to each emitted batch instead. Just before it goes out the core looks again whether the source
  has to wait: if so, the attempt ends without it.
- **After its end** an attempt's requests never settle, whether they were running, queued or are made later. So nothing
  rejects behind a plugin's back, and a loop that tries again on every error stands still. A plugin cleans up on its
  `signal`. For the promises it leaves behind all the same, `main.ts` logs and goes on.
- **Polls** start `intervalMs` after the last one started, never before it ended.
- **Streams** run whatever the number of viewers. When the promise ends, for any reason, that is a failure and it starts
  again after the usual wait. The first good batch resets the wait.
- **Standby.** A standby source is asked while, for some kind it provides, no enabled normal source is working or still
  starting. With no normal source at all it is therefore always asked. `standby` in the settings wins, then the
  default of the plugin's own `standby` field: that is how adsb-lol is a standby without core knowing its id.
- **Daily limit.** A plugin whose provider allows more with a key declares a number field `perDay`. Its value then takes the
  place of `limits.perDay`. It may be higher only when the plugin's key is there.
- **Idle.** Without viewers, positions are polled only if history is on and `recordWhenIdle` is true. The server starts
  idle, after one poll of each active source. While idle, the next attempt is at the later of the back-off and the idle
  interval. A source without `idleIntervalMs` is not asked again until a viewer opens, after a failure either.
- **Floods.** A stream that emits over 20 batches within one second, or a batch of over 20,000 rows, ends as
  `bad-payload` and starts again after the usual wait.

### Stream and API

- `seq` counts messages sent to everyone. A snapshot carries the current number without raising it. The epoch is passed
  in: `main.ts` makes a random one, tests use `e1`, `e2`.
- A reply to `?simulation=` has `mode: 'simulated'` and that scenario's name, whatever the server's own mode. A range asked
  for while history is off is 200 with empty lists and, where there is one, `enabled: false`.
- A development POST needs an `Origin` equal to the page's own address. A missing one is refused like a foreign one.
- `/dev/scenario` clears the merge, the engine, runways in use and tracks, takes a new epoch and sends every stream a
  snapshot, all in one step. The scenario's clock goes on from the server's; recorded history stays.
- `/dev/clock` exists when development mode is on **and** the server was given a clock that can be moved, whatever its
  traffic. It answers after the time has passed and everything due has been sent, with the epoch and the last `seq`.
- `api.ts` gets the address exactly as sent, so path tricks can be tested without a socket. `http.ts` adds only what needs
  one: header and body limits, compression, and ending slow clients.
- Files: `/` is `index.html`; other pages and scripts come from `dist/`; `/cesium/*` from the Cesium package, kept a day;
  `/visuals/<public|private>/aircraft/<id>/<hash>/<file>` from an item's own folder, kept for ever, because the hash
  changes with any file in it. The real path is checked after links.
- In development mode every snapshot has `visualsVersion`, and the server looks at the visuals folders every second. A change
  gives a delta with the new one. In normal mode the field never appears: the page's test surface depends on that.
- `pageHeaders` sends the page policy written in the viewer document, section 15, with the chosen map's tile hosts.

### What is on disk

One flat folder, `history.dir`: `traffic-YYYY-MM-DDTHH.ndjson.gz` for each UTC hour (first line: format version and pack
id), `engine-state.json`, `request-counts.json`, and `.tmp` files while writing. A file for another pack or version is left
alone and reported. With history off, only `request-counts.json` is written. While any enabled positions source is
simulated, by `--simulate` or by the settings, `createApp` does not touch `storage`: history is in memory, under the same
24 hours and at most 40 MB compressed.

Frames are never less than 5 s apart.

Two private files, both ignored by git:

- `plugins/private-patterns.txt`: one regular expression a line, for PUB-1. (`plugins/public-scan.json`, with names and
  examples, is read as well.) Without it PUB-1 runs its built-in patterns and
  says so. When a `plugins/` folder exists, a missing file is a failure.
- `licences.json` beside any data, fixture or image that no pack or visual describes: `{ path, origin, licence, url? }[]`,
  for PUB-2. This one is public and tracked, except inside `plugins/`.

## 3. The virtual clock

`createVirtualClock(startMs)` is how ten simulated minutes take seconds. Core code gets time from `Clock` alone.

**`settle()`** waits for two turns of Node's event loop (`setImmediate`). In one turn Node runs every promise callback that
is ready, and every one those make ready. Reading a 25 MB `Response` made in memory was measured to finish in one turn;
the second is a margin. Time does not move.

**`advance(ms)`**:

1. `settle()`, so that work already started has set its timers.
2. Take the timer due first and not after the target; of those due together, the one set first. Set `now` to its time.
3. Call it, then `settle()`. Timers it set are in the queue before the next is chosen.
4. Repeat from 2 until none is due by the target. Set `now` to the target and `settle()`.

- A timer never runs inside `setTimer`, even with delay 0. A negative delay is 0. Cancelling twice is harmless.
- An exception in a timer rejects `advance`. A second `advance` before the first ends throws.
- `now` never goes back and never changes outside `advance`.

This is exact only if, between timers, the code waits for nothing but the injected fetch, a plugin, and promises that
are already on their way. Therefore:

- Disk access is synchronous, through `Storage`. No `fs/promises`, asynchronous zlib, `setTimeout` or
  `AbortSignal.timeout` outside `clock.ts`, `http.ts`, `main.ts` and tools. PUB-3 checks this too.
- Plugins wait by `ctx.fetch` only. A sample plugin that needs a delay uses a slow fake reply.
- Compression happens in `http.ts`, outside simulated time.
- A test that uses a real socket awaits the reply before it advances again.

`createSkippableClock(real)` follows the real clock and adds `advance`, with the same steps, and `hold`. A simulated run in
development mode uses it, for `POST /dev/clock`. So does every server a test starts, with live-shaped traffic too.
`{ advanceMs, hold }` first holds or releases, then advances, then answers. While held, server time moves only when the page
asks. `startServer({ heldClock: true })` holds it before the first poll, and each snapshot then has `clockHeld`.

`systemClock` sets a timer longer than 2^31 − 1 ms again in pieces: Node would otherwise fire it at once, and a Retry-After of
a month would become a flood.

## 4. The simulator

`createScenario(name, seed, pack, { startMs, reportEveryMs })` is pure. The types are in
`packages/source-kit/src/simulation.ts`.

- The world moves in 500 ms steps from `startMs`. A report made at a step carries that step's time; `batch(t)` holds each
  aircraft's newest report at or before `t`.
- Random draws belong to a step and an aircraft, never to a call. So a test makes a **second** scenario with the same
  arguments and reads the truth from it. The server is never asked for it, and nothing in the API can give it.
- The plugin plays at most 5 minutes after a pause and moves the times, so its traffic then no longer matches a second
  scenario. Tests that compare use `scenarioSource`, which has no such limit.
- The server finds the generator as the named export `createScenario` beside a source's default export.
- Values never rest near a rule's limit (300 fpm, 3 kt, 30 kt, 80 kt, 45 nm): they pass through within 2 s or stay at
  least 15% away. So a truth never depends on rounding.
- Everything comes from the pack: runways from `simulator`, stands from `gates`, taxi paths from `simulator.taxiPaths`, else
  the longer `taxiways`. Numbers of aircraft fall with the stands and taxiways there are.

### What the truth means

| Field | True value |
| --- | --- |
| Role | `vehicle` for category C1 and C2. `departing` from the first acceleration of a take-off roll to 45 nm; when it is rejected, `ground` from the start of braking. `ground` with wheels down otherwise. `arriving` for any flight that will land here, its go-around included, once within 45 nm. `passing` for everyone else in the air |
| Phase | `takeoff-roll` from the first acceleration until the wheels leave or braking starts. In the air by vertical rate, 300 fpm either way. `on-runway` when aligned within 25° on the pavement, line-up and rollout included. `taxiing` from 3 kt, else `stopped` |
| Take-off | As the contract names them. `airborne` lasts to 6 nm. `rejected` lasts until below 30 kt |
| Runway | The runway once lined up within 12 nm, on it, or landed on it, until the aircraft is gone. The runway of a roll until the wheels leave. `any` for vehicles, for arrivals not yet lined up and for departures in the air. `none` otherwise |
| Go-around | From 800 ft above its lowest point on the approach until it lands |

`also` lists other right answers for a moment when no rule could know better, and is absent at any other time:

| Scenario | While | `also` |
| --- | --- | --- |
| `slow-flyer` | From wheels-up until 5 s above 500 ft, under 70 kt: C-02 needs two reports | Role `ground`, `departing`; phase `uncertain` |
| `late-ground-flag` | Wheels down and the reported flag still airborne, at most 15 s | Phase `climbing`, `descending`, `level` |

### Comparing with the truth

`createTruthChecker(scenario).check(flight)` in the harness is the only comparison. Tests do not write their own. It keeps
what the rules need from one report to the next, so one checker sees every flight of a run, in order.

1. Nothing is judged in an aircraft's first 15 s of reports, or its first 15 s after a gap of over 20 s.
2. A field is right when it equals `value` or is in `also`. For 15 s after `since`, `was` is right too; for phase,
   `uncertain` as well; for runway, unknown as well.
3. Runway: `any` is not judged; `none` needs `unknown`; a name needs that name with any relation but `likely`.
4. Take-off: an absent `takeoff` counts as `none`. `climb` is right for `airborne` when the roll was not reported, or was
   followed by a gap of over 20 s.
5. Role `airborne` accepts arriving, departing and passing.

The time used is `flight.position.observedAt` as it is: the server has already corrected the provider's clock. `trueTime`
is only for times read straight from a batch. A test passes `checker.judged` to `check.sample()`.

`movementProblems(found, expected)`: exactly one movement for each true one recorded as `movement`, same direction, runway
and callsign, `t` from 0.5 s before to 15 s after `wheelsAt`, and `notBefore` before `t`; one with `partial: true` for each
`partial`, with that direction and callsign, no runway, and `t` within 60 s of `wheelsAt`; none for `nothing`; no others.

### Scenarios

| Name | Traffic | Notable truth |
| --- | --- | --- |
| `rush` | About 165: finals to both arrival runways every 2.8 nm, a departure every 40 s, parked, taxiing, 6 vehicles of which 2 are emergency ones, 33 overflights, a helicopter | For ever |
| `thin` | About 20 of the same | For ever |
| `empty` | None | For ever |
| `arrival` | One from 12 nm to a stop on `defaultRunway` | Repeats |
| `departure` | One: holds 28 s, rolls, climbs out | Repeats |
| `churn` | 40 new aircraft every 2 s | For ever |
| `go-around` | Down to about 100 ft above the field, climbs, flies a circuit, lands | Arriving throughout; one landing |
| `rejected-takeoff` | Rolls to 90 kt, brakes, leaves the runway | No movement |
| `overflight` | Level over the field at 9,000 ft; level at 16,000 ft straight out; one at 37,000 ft | Passing |
| `vehicle` | A C2 on taxiways and along a runway | Never counted as traffic |
| `runway-crossing` | A jet taxis across at 60 to 90° | Taxiing; no take-off |
| `touch-and-go` | Lands, stays down 6 s, lifts off, leaves the area | A landing and a lift-off; `takeoff` is `none`; role `airborne` afterwards |
| `nearby-field` | For each nearby field, one landing and one taking off there | Passing, or ground on its surface; no movement |
| `early-airborne-flag` | A departure whose ground flag clears at 100 kt, 12 s before it leaves the runway, altitude flat | Still rolling until the wheels leave |
| `late-ground-flag` | An arrival whose flag stays airborne 8 s after touchdown | Landed at the wheels |
| `callsign-change` | An arrival that sends no callsign, then one, then a correction | One aircraft, one landing, last callsign |
| `round-trip` | Leaves, is out of range 150 min, returns with the same callsign | Two movements |
| `slow-flyer` | A light aircraft takes off and climbs at 65 kt | Role `airborne`, plain from 500 ft; one lift-off, which is `nothing`: under 70 kt no rule can confirm it |
| `gap-arrival` | An arrival with no reports from 15 s before touchdown to 15 s after | Landed; a `partial` |
| `gap-departure` | A departure with no reports from 10 s before lift-off to 20 s after | Lifted off; a `partial` |
| `two-sources` | `arrival`, `departure` and 6 others. `air` hears only above 300 ft, is partial, and its clock is 4 s fast. `ground` hears all up to 1,500 ft and its clock is right, but its answer at time t holds the reports of t − 2 s; it leaves out the type in every third row | One aircraft each throughout |

## 5. The test harness

Acceptance tests import from `tests/harness/index.ts`, and browser tests also from `tests/harness/browser.ts`.

### Registry

- `tests/registry.ts` lists every test ID with its step, its command and whether its main parts need a browser.
- Parity rows are read from the tables in `spec/PARITY.md`: ID, test, and **P**. A row falls due with its test, with two
  exceptions listed there. `PAGE_ROWS`: something the page shows, though the test is a server test. `LATE_ROWS`: a control
  that is built after the rest of its browser test.
- `verify` fails at once if the registry's IDs and the IDs in the spec's test tables differ, if a listed row does not
  exist, or if a row is proved in a part without a browser although it is in `PAGE_ROWS`.

### Writing a test

One file per ID: `tests/acceptance/<ID>.test.ts`, or `<ID>.browser.test.ts` when it needs Chromium. An ID can have both: ENG-2
runs in Node, and its row about the badge in the browser. So no Node file ever needs Chromium. PAR-2P is a tracked
loader; its rows name private plugins, so they are in `plugins/tests/private-rows.ts`.

```ts
import assert from 'node:assert/strict'
import { acceptance, createTestApp, scenarioSource } from '../harness/index.ts'

acceptance('SRC-2', 'one upstream request however many tabs', { samples: 2 }, async (check) => {
  // ...
  check.sample()
  await check.row('P-A01', () => assert.equal(withTwenty, withOne))
})
```

- An ID may have several parts. It passes when every part that is due passes. A part with a later `step` is "not due". A
  part in a browser file says `browser: true`. A `step` earlier than the test's own, or after 9, is refused.
- A part fails when fewer than `samples` samples were counted, or `samples` is below 1.
- A row counts as proven only by a passing `check.row` inside the test that PARITY.md names. A **P** row also needs one in
  PAR-2P.
- Use `assert`. Only an `AssertionError` counts as the test's own finding; the mutant run depends on the difference.
- Builders' unit tests are plain `node:test` files in `packages/<name>/test/`. `verify` runs them first and reports one
  line for them all, with their number. No unit tests, a file without one, or one that is skipped or `todo` is a failure.

### tools/verify.ts

`tools/acceptance-run.ts` runs one test file and reads its results; `tools/verify-rules.ts` compares the lists and judges.
`tools/mutants.ts` uses both. For `verify:install`, `tools/clean-clone.ts` first follows the README in a temporary folder, with
this repository as the address and outside the network guard; PUB-4 gets the result, and the clone is removed at the end.

`node tools/verify.ts [--command verify|verify:private|verify:perf|verify:install] [--through N] [--only ID,ID] [--except ID,ID]
[--part 2/4]`. The npm scripts pass the command.

1. Check the registry. Run `tsc`.
2. For each due ID, run its file in its own process: `node --import tests/harness/no-network.ts --test <file>`. First the
   Node files, one per processor; then the browser files, one per four processors. A file is stopped after 10 minutes,
   PERF-1 after 75 and PUB-4 after 140.
3. Each part appends a `PartResult` as one JSON line to the file named in `MSP_RESULTS`.
4. Print one line per ID, then the parity rows that are due and not proven, then the totals. Write
   `test-results/<command>.json`.

| Line | When | Ends in success |
| --- | --- | --- |
| `PASS SRC-2  6 samples  1.4 s` | Every due part passed and the process ended well. `, 1 part not due` is added when one is for later, and what PUB-1 or PUB-2 could not look at without the private files | yes |
| `FAIL SRC-2  <first message>` | A part failed, the process crashed, was stopped, or ended without results | no |
| `FAIL SRC-2  missing` | Due and there is no file, or no part for it | no |
| `NOT RUN PERF-1  needs OLD_APP` | A precondition is missing: `OLD_APP`, Chromium, a visible window. Without Chromium, an ID whose Node parts passed is still not run if it has browser parts due | no |
| `not due VIEW-1  step 5` | Its step is after `--through` | yes |

`--only` is for builders. It says so in the last line and never reports success for a step. The same holds for
`--except`, which leaves tests out, and for `--part 2/4`, which takes the second of every four that are left: GitHub's
computers share them that way.
IDs that belong to another command are not listed, except that `verify` names the commands that hold the rest.

### No outgoing connections

- `tests/harness/no-network.ts` is loaded before each test. It wraps socket connection and name lookup, allows only
  127.0.0.1, ::1 and localhost, and otherwise throws and records the attempt. A recorded attempt fails the ID, even if the code
  caught the error. It is also put in `NODE_OPTIONS`, so child processes have it.
- `createFakeFetch` fails the test for an address no rule names.
- In the browser, `openPage` answers map tiles with a local picture and lists their addresses, lets this computer
  through, and blocks and records the rest. Chromium also starts with every other host name mapped to nothing.

### Test helpers

| Helper | For |
| --- | --- |
| `createTestApp` | `createApp` with a virtual clock, fake fetch, memory storage and `testfield`. `get`, `post` and `viewer()` need no socket. `restart()` closes first; `crash()` does not: `life.ts` cuts that run off from its clock, web and storage |
| `scenarioSource`, `controlledSource`, `pushedSource`, and one for each other kind | Sources without requests. `scenarioSource` is not marked simulated by default, so its traffic is recorded and resolved like real traffic |
| `createTruthChecker`, `movementProblems` | Comparing with the truth |
| `temporaryFolder` | A folder inside the repository, so that a copied plugin finds `@msp-live/source-kit` |
| `startServer`, `openPage` | Browser tests: `start()` in the test process, port 0, its own temporary project folder, with a simulated run or with `sources` of the test's own, from any start time and with any history; a page with its errors and requests recorded. What the page lets a test see is `window.viewerTest`, in the viewer document |
| `startOldApp` | Private tests: a temporary copy, fake feed, own port, own history folder |

To make a disk fail (HIS-3), wrap `createMemoryStorage()` and throw at the chosen operation, then `crash()` with the same
storage. SRC-2 for ten minutes, for example:

```ts
const app = await createTestApp({
  sources: [adsbFi],
  fetch: (clock) => { const web = createFakeFetch(clock); web.on(/./, reply); return web },
})
const tabs = Array.from({ length: 20 }, () => app.viewer())
await app.advance(10 * 60_000)
check.sample(app.web.requests().length)
```

### What some tests must do

Each line settles something the review found open. The author of the test follows it.

| Test | Must |
| --- | --- |
| SRC-1 | Also run `checkSource` on plugins that are wrong on purpose: one drops good rows with the bad, one gives half of a paged reply, one ignores its signal, one shares state between two config objects. Each must be reported |
| SRC-3 | Include a Retry-After of 30 days on `systemClock`: not fired after 50 real ms, and cancellable |
| SRC-6 | In a simulated run: no lookup source, no request, and the selected aircraft still counts as wanted |
| SRC-7 | Also run the two public plugins, adsb-fi and adsb-lol, with no settings at all, on invented replies |
| HIS-2 | Compare with a run that never had the source, both without a standby source: a standby that starts and stops is itself a visible difference |
| HIS-5 | Compare movement ids and the counts in each bucket before and after a restart from history alone |
| API-4 | Serve a small `pagesDir` of its own, with a link that leads out of it |
| API-5 | `storage.list()` is empty after a simulated run. `/dev/scenario` gives a new epoch and a snapshot, with nothing left of the old traffic |
| API-6 | Run the long stream with `openStorage` in a temporary folder and a sink that keeps nothing, so that the test's own memory is not measured. The page sizes are a part of step 5, with `builtPages()` |
| CAM-5, CAM-8 | Use `controlledSource` tracks for what no scenario has: a hold of over four minutes on the runway; a gap on base leg; a gap over 45 s on final; a return after 40 s |

### Mutants

`tests/mutants/<ID>.patch` is a `git diff` of one small fault in the code. Every public ID has one but `NO_MUTANT`.
`node tools/mutants.ts [--only ID] [--through N]`, for each ID due by step N, with the parts due by then:

1. Make a worktree of the current commit in `.work/mutant-<ID>` with `tools/dev/worktree.sh`.
2. Run the ID's file there. It must pass.
3. Apply the patch. It must apply cleanly and `tsc` must pass.
4. Run the file again. It counts as caught only when a part ends with outcome `assertion`, and none with `error` or
   `timeout`.
5. Remove the worktree.

It prints `CAUGHT`, `MISSED`, or `INVALID` with the reason, and succeeds only if all are caught. The patch is written by the
test's author. A patch that no longer applies is `INVALID`, so a change to the code it touches must update it.

## 6. Starting and building

| Command | Does |
| --- | --- |
| `npm start` | `node packages/server/src/main.ts`, which builds the pages into `dist/` and serves them |
| `npm start -- --simulate rush [--seed 7]` | The same, serving only made-up traffic |
| `npm run typecheck` | `tsc -p .` over everything, tests and tools included |
| `npm run verify`, `:private`, `:perf`, `:install`, `:mutants` | Section 5 |
| `npm run demo:flights`, `model:add`, `model:check` | `tools/`; P-J04, SPEC section 10. The model tools take `--root <folder>`, default this repository |
| `npm run history:fill -- [--hours 4] [--dir <folder>] [--force]` | P-J05. Every frame is marked simulated: a quiet hour, then a rush, at least 2 hours, ending now. If one of the hours already has a file it changes nothing, names it and ends with 1, unless `--force`. The work is a function that takes a `Storage` and a `Clock` |

Only `start` and `typecheck` are in `package.json` now. Each other script is added with the file it runs.

**What `start()` does**, in order: read `config.json` or `CONFIG_PATH`; load `airports/<airport>`; find sources in
`sources/` and `plugins/`; join them with their settings; find visuals in `visuals/` and `plugins/visuals/` and choose
the map; build the pages; `createApp`, which names a map of unconfirmed terms; listen; print the address and each source
that is off with the reason. A problem prints one plain sentence and exits with 1.

**`--simulate <scenario>`** turns on the one simulated source with that scenario and seed, and turns every other source
off, whatever the settings say. So it needs no internet and no `plugins/` folder. `mode` is `simulated` in every reply, and
nothing is written to disk. Without the option, enabling a simulated source in the settings beside a real positions
source stops the start (API-5). An unknown scenario prints the list.

**Building the pages.** `main.ts` hands `buildViewer` from `@msp-live/viewer/build` to `start()`, so a fresh clone needs
no build step and the rest of the server does not know the viewer. esbuild bundles all pages. Cesium is bundled from its
own modules: measured at 1.0 to 1.25 MB compressed and 0.4 s to build, against 1.6 MB for its ready-made file. Its
workers and pictures are served from the package under `/cesium/`, which is `CESIUM_BASE_URL`. Step 5 adds the line to
`main.ts`; until then there are no pages. `buildViewer` is run by `start()` before it listens. Node runs the server's
TypeScript directly, so nothing else is built.

**Type checking.** One `tsconfig.json` covers the repository: strict, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`,
`verbatimModuleSyntax`, `allowImportingTsExtensions`, `noEmit`. Browser and Node types are both visible everywhere; the package
rules in PUB-3, not the compiler, keep `model`, `engine` and `motion` free of both.

## 7. Dividing the work

See [`TASKS.md`](TASKS.md). `app.ts` starts in step 1 with the scheduler alone and gains a part in each step; one builder owns
it at a time.
