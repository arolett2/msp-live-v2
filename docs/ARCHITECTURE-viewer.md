# Viewer architecture

How `packages/motion`, `packages/viewer`, the model tools and their tests fit together. [`SPEC.md`](../SPEC.md) says what
to build; `docs/ARCHITECTURE.md` covers the server side. **Frozen on 2026-12-23**; [`TASKS.md`](TASKS.md) divides the work. Types are in the code and are final; this file explains them and
fixes what types cannot: names on the page, texts, order and who owns what. `js/…` is the old app's `public/js/…`.

**Contents:** [1 Rules](#1-rules) · [2 Motion](#2-packagesmotion) · [3 Viewer files](#3-packagesviewer) ·
[4 State](#4-state-and-replay) · [5 A frame](#5-a-frame) · [6 Layers](#6-scene-layers) · [7 Cameras](#7-cameras) ·
[8 Other pages](#8-ground-map-and-models-page) · [9 Models and maps](#9-visuals-and-tools) · [10 Look](#10-what-is-ported-as-it-is) ·
[11 Test surface](#11-the-browser-test-surface) · [12 Page contract](#12-the-page-contract) · [13 Running tests](#13-running-browser-tests) ·
[14 Coverage](#14-coverage) · [15 Agreed with the server side](#15-agreed-with-the-server-side)

## 1. Rules

1. The server decides role, phase, runway and counts. The viewer draws, filters, and makes labelled estimates.
2. One store. Drawing objects can be thrown away and made again from it at any time.
3. One frame function, in one order. One file touches Cesium's private parts. One file calls `fetch`. One clock.
4. Rules are pure functions with no Cesium and no page, so Node tests them. `src/index.ts` exports only those, and must
   load in Node. Files that import Cesium at run time, or touch `document`, are reached only from the three `main` files.
5. All outside text is set with `textContent` or `setAttribute`. No `innerHTML` with a value in it. Links pass
   `isSafeLink` first.

## 2. `packages/motion`

| File | Holds | Ports |
| --- | --- | --- |
| `predict.ts` | How far a report is carried forward, speed change, height from a report, fade with age | `js/traffic.js:40-56,71-84`, ground speed trend near `:180`; `js/motion.js:195-205` |
| `coast.ts` | The filmed arrival through a gap, up to 45 s | `js/motion.js:97-153` |
| `pose.ts` | Wheels, attitude, flare, gear, tracking height | `js/pose.js`, all of it |
| `runway.ts` | Which runway end an approach is drawn onto | `js/runways.js` geometry used by `js/motion.js:215-222` |
| `sun.ts` | Sun height, night factor | `js/sun.js`, with latitude and longitude passed in |
| `motion.ts` | One step for every aircraft: correction, easing, drawn touchdown and rotation | `js/motion.js:155-275` without its drawing half |

Notes for the builder of `motion.ts`:

- A report is new when `position.observedAt` changes. Lag is `receivedAt - observedAt`. Coasting counts from `movedAt`.
- `phase` `takeoff-roll`, or `takeoff.phase` `lineup` or `roll`, holds the wheels down whatever the ground flag says.
- The old model frame was x right, y nose, z up. The new one is **x left, y up, z nose**: new = (-x, z, y).
- `jump` replaces the old `snapPending`, `easeFast` the old `resync`: true for the first picture with good positions after
  more than 10 s without (sources failing or server lost). The `traffic` step asks `createRecoveryWatch`. A shorter gap
  uses the ordinary 2 s fade.
- The filmed subject does not dim while it coasts.
- Nothing is ever written back to a `Flight`.

## 3. `packages/viewer`

`public/` holds the three HTML pages and two style sheets. `build.ts` exports `buildViewer(outDir)` as
`@msp-live/viewer/build`: esbuild bundles the
three `main` files as ES modules and copies `public/`. It takes under a second.

| File in `src/` | Does | Ports |
| --- | --- | --- |
| `main.ts` | Entry of `/`: fetches `/airport`, makes everything, wires it | `js/main.js` |
| `main-ground.ts`, `main-models.ts` | Entries of the other two pages | `js/ground.js`; new |
| `api.ts` | API v1 calls; `createDevClock` for tests | `js/source.js`, `js/routes.js` |
| `parts.ts` | What the parts of the page share; each takes a `Pick` of it. `afterFrame` runs after a frame, `waits` holds what `settled()` waits for | new |
| `state/clock.ts` | Server time in the browser; the replay's playhead | `js/clock.js` |
| `state/store.ts` | All shared state | `js/traffic.js:11-38` |
| `state/stream.ts` | Stream, reconnection, hidden tab | `js/source.js`, `js/main.js` end |
| `state/trails.ts` | The points of every trail, limited by age: 8 min live, 15 min in a replay and for the aircraft somebody looks at, whose earlier points come from the server | `js/traffic.js:180-187`, `js/replay.js:83-125` |
| `state/feed-status.ts` | Status line and banner words | `js/ui/status.js:38-83` |
| `state/filters.ts` | One answer to "is it shown" | `js/filters.js` |
| `state/list.ts` | List order and empty messages | `js/ui/list.js:14-48`, `js/ui/empty.js` |
| `state/wanted.ts` | Asks for the watched aircraft at once and every 30 s | `js/routes.js` |
| `state/info.ts` | Asks for the weather and the links at the start and every minute, sooner while there is none | |
| `state/weather.ts` | What is said about the weather report, and the wind along the runways in use | |
| `state/landing.ts` | Who lands next on which runway, and about when | |
| `state/selection.ts` | `selectAircraft`: choosing one, the same from map, list, link and panel | `js/main.js` |
| `state/details.ts` | The lines of the details panel | `js/flight.js` |
| `state/links.ts`, `state/storage.ts` | The `#` address, kept by `startAddress`; what the browser remembers | `js/ui/deeplink.js`, `js/night.js:22-25` |
| `replay/controller.ts` | Replay into the store; fetching 30 min pieces; offers | `js/replay.js:140-291`, `js/history-frames.js` |
| `replay/messages.ts` | Imported messages | `js/flightbook.js:41-80` |
| `scene/cesium.ts` | The widget: options, light, imagery from `MapSetup` | `js/scene.js` |
| `scene/private.ts` | The only private Cesium access | `js/ui/layout.js:55-139`, `js/motion.js:157-172` |
| `scene/frame.ts` | The frame order | `js/motion.js:173-190` |
| `scene/layers.ts` | The six layers and swapping them | new |
| `scene/ground.ts` | Slot `ground`: drawn surface, taxi lines, rings, centrelines, runway glow | `js/airport.js`, `js/runways.js:87-114`; the filled surface is new |
| `scene/sky.ts` | Slot `sky`: haze, grading, sun, shadows, evening light | `js/scene.js:42-128`, `js/night.js` grade |
| `scene/airport-lights.ts` | Slot `airport-lights` | `js/night.js:75-160` |
| `scene/aircraft.ts` | Slot `aircraft`: icons, models, ring, aircraft lights; writes `footprints` | `js/icons.js`, `js/models.js`, `js/lod.js`, `js/night.js:125-170`, `js/motion.js:40-95,285-318` |
| `scene/trails.ts` | Slot `trails`: draws trails from `store.trails`, stems, streaks | `js/motion.js:31-54,320-332`, `js/replay.js:83-125` |
| `scene/labels.ts`, `scene/declutter.ts` | Slot `labels`: aircraft labels, signs, gate names, ring labels, badge; the pure choice of which to draw | `js/labels.js`, `js/declutter.js` |
| `scene/lod.ts` | Icon or model, and size | `js/lod.js` |
| `scene/models.ts`, `icons.ts`, `colours.ts`, `aircraft-frame.ts`, `aircraft-lights.ts` | Helpers of the aircraft layer: which model each has and changing it, icon pictures, status colours (frozen: Cesium keeps colours by reference), axes of a model, lights | with `aircraft.ts` |
| `scene/airport-shapes.ts` | Places and outlines of the drawn airport from the pack (pure) | `js/airport.js`, `js/night.js` |
| `scene/pick.ts` | Hover and click | `js/main.js:51-100` |
| `camera/pose.ts`, `camera/session.ts` | Camera units; save and restore round every camera | `js/demo/takeoff.js:74-103`, `js/demo/tour.js:62-90` |
| `camera/studio.ts` | One film at a time: cuts, captions, record; what is remembered and how it is put back | `js/demo/tour.js:62-90` |
| `camera/by-hand.ts` | Drag, wheel and two fingers in Arrival and Takeoff Cam: round the aircraft, nearer and farther | new |
| `camera/cameras.ts`, `camera/ending.ts` | Buttons and keys of the cameras; which key, click or wheel ends one, and swallowing the rest of that gesture | the same |
| `camera/subject-camera.ts` | What Arrival and Takeoff share: choice, offers, waiting, replays of their own | `js/demo/chase.js`, `takeoff.js` |
| `camera/views.ts` | View list, the next Close-up, how far a view is | `js/camera.js`, `js/ui/compass.js` |
| `camera/move.ts`, `camera/path.ts` | Moves the camera for views, Follow, Close-up, Fly to, compass and zoom; the pure paths of its flights | `js/camera.js` |
| `camera/shots.ts` | Moves the camera for a shot | `js/demo/shots.js` |
| `camera/arrival.ts`, `takeoff.ts`, `tour.ts` | The rules of each camera (pure) | `js/demo/chase.js`, `takeoff.js`, `tour.js`, `director.js` |
| `camera/run-arrival.ts`, `run-takeoff.ts`, `run-tour.ts` | Each camera running: rules, shots, captions, watch | the same |
| `visuals/choose.ts`, `visuals/load.ts` | Which model, its drawn size (`drawnSize`), its axes (`fromFile`), what it takes the place of (`replacedBy`); reading one file (`readModel`) | `js/models.js:59-108` |
| `ground/rules.ts` | Ground map rules (pure) | `js/ground-data.mjs` |
| `ui/elements.ts` | Finding and changing elements of the page | new |
| `ui/layout.ts` | Wide, narrow, short; `freeArea`, `panelRects` | `js/ui/layout.js:1-54` |
| `ui/radio.ts` | What both pages say about listening: press Play, and what to do when it stays silent | `public/ground.html` |
| `ui/toolbar.ts`, `panel.ts`, `list.ts`, `status.ts`, `help.ts`, `type-picker.ts`, `compass.ts`, `weather.ts`, `emergency.ts`, `roving.ts`, `keyboard.ts` | One part of the page each | the file of that name in `js/ui/` |
| `ui/timeline.ts`, `flight-search.ts`, `clip.ts`, `captions.ts` | Replay bar and badge; search window; clip bar and messages; camera overlay | `js/replay.js:293-377`, `js/ui/flightbook.js`, `js/demo/captions.js` |
| `ui/drawing-notice.ts` | `sayDrawing`: that there is no 3D picture, or that it stands still | new |
| `testing/time.ts` | Held time and `advance` for `viewerTest` | new |
| `testing/surface.ts`, `testing/expose.ts` | The types of `window.viewerTest`; the code behind it, loaded on demand | `js/debug.js` |

A `ui/` file exports one function, `start<Name>(parts)`, which finds its elements by id, listens to the store and returns
nothing. `ui/drawing-notice.ts` has no `start`: it has to work when nothing else on the page has started. UI files do not
import each other, except `roving.ts`, `keyboard.ts` and `captions.ts`.

**Cesium is bundled, not loaded as a global.** `import { … } from 'cesium'` through esbuild, only the names used.
Checked on 1.148.1 in headless Chromium: the ready-made `Cesium.js` does not start unless the page policy allows
`unsafe-eval`, because the widgets in it build code from strings. The bundle works with
`script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'`, and is 1.06 MB gzipped instead of 1.79 MB. So use
`CesiumWidget`, never `Viewer`. `/cesium/` still serves `Workers`, `Assets`, `ThirdParty` and `Widgets`; esbuild's
`define` sets `CESIUM_BASE_URL`. The tests' browser may reach only the test's own address, so not `localhost` either.

## 4. State and replay

```
stream ──> store.live ─────┐
                           ├─> store.shown ──> motion ──> layers, list, panel, cameras
history ─> store.replayed ─┘
```

- `applyStreamMessage` in `packages/model` does the merging. If it asks for a snapshot, the stream client reconnects, and
  what is on screen stays until the snapshot arrives.
- **Replay is a second source of the same shape.** `replay/controller.ts` is the only writer of `state.replay` and
  `state.replayed`. The stream goes on filling `state.live`, so Live is instant. Opening, closing and seeking call
  `motion.reset()` and `trails.reset()`, and set `jump`. After a seek, the last two minutes are applied before the first
  frame is shown, so that is also the most a trail holds then.
- A clip opens at the first frame that has its aircraft, from 90 or 33 s before the event on. The recorded movement has the
  times of reports, which lie between frames.
- A replay opens at 30x, a clip at 1x, a camera's own replay at 1x, the simulated rush at 10x.
- In a replay the counts are counted from the recorded roles, with no filter, and are marked by the badge.
- Selecting an aircraft asks `GET /flights/{id}` at once and every 30 s. During a replay it does not: a recorded aircraft
  must cause no lookup. A camera's subject counts as selected.
- The clock is the server's: `serverNow` plus time passed since. Every timer in the page (`setTimer`), every fade and
  every shot uses it. `Date.now`, `performance.now` and `setTimeout` appear only in the three `main` files. A snapshot with
  `clockHeld` stops the page's clock at its `serverNow`; then it may step back. If the computer's date moved on by over 1 s more
  than the browser's time, the device slept and the clock moves on by the difference; the next message puts it right.
- The tab hidden: the stream closes. Visible again within 5 s: it opens and aircraft glide. Later: the first snapshot is
  drawn with `jump`.

## 5. A frame

Cesium moves its tracked camera on the clock tick, *before* `preRender`. The old app computed positions after that, so
Follow was one frame behind and the picture shook. The order below is the fix. `scene/frame.ts` owns the **only**
`preRender` listener in the app; nothing else may add one, move an aircraft or move the camera at another time.

| Step | Does |
| --- | --- |
| `clock` | Reads both clocks once. Everyone uses these values |
| `replay` | Moves the playhead; puts the due frame in the store |
| `traffic` | If the shown traffic changed: `motion.setFlights` |
| `motion` | `motion.step`: this frame's places |
| `camera` | The running shot, or `private.syncFollow()`, from **this** frame's places |
| `picture-centre` | Aims at the middle of the free area; `private.setPictureCentre` |
| `layers` | In order: ground, sky, airport lights, aircraft, trails, labels |
| `overlay` | Captions, compass needle, hover |
| `sample` | The test recorder. It is after everything, so it sees what is drawn |

**No Cesium flights.** `flyTo`, `flyToBoundingSphere`, `zoomTo` and `flyHome` run on Cesium's own clock, so a held page would
never arrive. Moving between views is our own easing in the `camera` step on `realElapsedMs`, and a drag, wheel or key that
moves the camera cancels it. `t.camera().moving` is true meanwhile. PUB-3 refuses those four names in `packages/viewer`.

The user's own dragging is applied by Cesium before `preRender`, so it is already in the camera. Lists and panels are not
drawn per frame: status and panel every 250 ms, list and picker every 2 s and at once after a change to selection,
filter, search or sort, by `clock.setTimer`.

## 6. Scene layers

A layer gets the scene, a `SceneStore` and the pack. It may add primitives, imagery, post-processing stages and page
elements, and must remove them all in `dispose`. `createLayers` gives each instance its own primitive collection.
Anything that can be clicked carries `{ aircraftId }` as its Cesium `id`. Layers never read each other, with one
exception: the aircraft layer writes `store.footprints`, and labels use a default size where there is none.

**Two times.** `now` and `elapsedMs` are the shown clock's; a paused replay stops them and 60x makes them race. Only trails,
streaks and fading with age use them. Label fades, the ring, beacons, strobes, rotors and running lights use `realNow` and
`realElapsedMs`. VIEW-6 checks labels in a paused replay and at 60x.

**No empty frame.** A layer hides an old model, or an icon, only in a frame that *began* with the new model ready. Until then
`model` is the old one, and `modelLoading` names the new one.

`placed()` in the test surface returns these kinds:

| Slot | Kinds (`name`) |
| --- | --- |
| `ground` | `runway` (`'12R/30L'`), `runway-marking` (`'30L'`), `taxiway` (ref), `terminal` (name), `taxi-line` (ref), `ring` (`'5'`, `'10'`, `'20'`, `'40'`), `centreline` (end), `glow` (end) |
| `airport-lights` | `light-edge`, `light-centre`, `light-threshold`, `light-approach`, `light-running` (end), `light-taxiway` |
| `labels` | `gate` (ref), `sign-taxiway` (ref), `sign-runway` (end) |
| `sky` | `haze` |

When things show:

| Thing | Shown |
| --- | --- |
| Filled runway, taxiway, terminal, and markings | `map.drawnSurface`: always, never, or with the camera below `belowM` |
| Taxi lines (slot `ground`); signs and gate names (slot `labels`) | The same layer switch on, HUD not hidden, not a close shot; lines under 3,200 m, taxiway signs to 1,800 m, gates to 900 m, runway signs to 25 km |
| Rings | Camera above 14 km; their labels above 12 km. Hidden in close shots and with the HUD |
| Centrelines | Hidden in close shots and with the HUD |
| Glow | Runways in use; hidden below 450 m camera height and in Arrival Cam |
| Outline and ring | Not with the HUD hidden. A camera's subject has no outline |
| Trails and stems | In the air only. A selected aircraft's trail also shows on the ground, with the switch off, and for up to 15 min from before the page was opened. None while a camera runs, except the trails of the replay in the Tour's time-lapse |
| The label of an aircraft that sends an emergency code | Also with the switch off, without a name, as a vehicle or parked far away, and before all that nobody asked for. Like the others not over a panel, across another aircraft, at the edge or with the HUD hidden; while a camera runs, as in the next row |
| Aircraft labels while a camera runs | The subject, and airborne arrivals and departures. In close shots the others only if drawn as a model; the subject's own is hidden once it covers over 90 px |

`CesiumPrivate` hides every private part. Each function checks at start that what it needs exists and names it if not, so
an upgrade fails loudly in one place. A public way always comes first.

## 7. Cameras

Arrival, Takeoff and Tour each have a pure rules file and a runner. The runner asks the rules what is next at every
`camera` step, calls `shots.ts`, and writes captions. It never saves or restores anything: `CameraSession` does.

- `begin` takes a `ViewerSnapshot` (camera and lens, all of `UiState`, replay place, address, focused control). `end`
  puts it back: replay first, then selection and Follow once those aircraft are present, then the camera. `hovered` is not
  kept, and an open pop-up comes back unless it was the offer.
- A camera that needs a replay (last recorded, simulated) calls `begin` **first** and opens the replay after. The snapshot
  then says "live", or the replay the user was in, and closing the camera's own replay is part of restoring. It gives up
  with `nothing-shown` when 15 s have passed **and** the replay is past the event (for a take-off, 20 s past it).
- If one camera replaces another, the first snapshot is kept.
- `end('finished')` for the Tour goes to the pack's first view instead. Everything else is still restored.
- `handleInput` sees keys, clicks and wheel before anything else. If it returns true the event is over, so the click that
  ends the Tour selects nothing. The rest of the same click, key or turn of the wheel is swallowed too (`ending.ts`).
- `film.subject` lets motion coast (arrivals only). When the server drops that aircraft, motion keeps it up to 45 s, and
  the runner uses the last `Flight` it had. It is not in the list or the counts.
- **The picture's centre.** While `film` is set the free area is the whole canvas and the shift is 0, because the controls are
  away. It changes under the dip, so nothing slides. Otherwise it is shifted both ways, to the
  middle of the free part, and eases with a time constant of 0.12 s.
- Order of offers: Arrival Cam: last recorded, simulated, watch. Takeoff Cam: watch, last recorded, simulated.
- Takeoff Cam takes the selected aircraft first, if it can be filmed.
- The runway is fixed when the camera starts and does not change through a gap.
- The rollout shot starts at the *drawn* touchdown; the caption keeps "touchdown not observed" until `flight.landedHere`.
- "Watch for the next" checks once a second and starts only if no camera, dialog or replay is open.

## 8. Ground map and models page

**`/ground.html`** has no Cesium. It uses the same clock, store and stream client, and `ground/rules.ts`. It draws SVG in
metres, east right and south down, in `pack.groundChart.frameM`. `groundFeed` takes the `LivePicture` and decides everything about trust: only live
mode, last message and `positions.lastOkAt` at most 20 s old, nothing over 2 s in the future. If not, markers, details and
Follow links go, and the reason is shown. Broadcasts and links come from `/airport/info`, asked every minute. The main page
links to it with `#groundLink`, also when no plugin gives any links, and it links back.

**`/models.html`** shows `GET /visuals` with one Cesium scene: a flat grid, no map, the chosen model turning. It uses
`visuals/choose.ts` to say what the model replaces: the first other choice for the same type and airline.

**Live reload.** In development mode the live state carries `visualsVersion`. When it changes, the viewer and the models page
ask `/visuals` again. A model that is drawn stays until its replacement has loaded, so no frame is empty.

## 9. Visuals and tools

Finding and checking folders is needed by the server and the tools, and reads the disk, so there is one copy, in the
server package. The tools import it from `@msp-live/server`; they do not start a server.

| Function | Where | Does |
| --- | --- | --- |
| `findVisuals(dirs)` | `packages/server/src/visuals.ts` | Reads every `<kind>/<id>/`, checks each item, sorts best first, lists problems. An unknown kind is a problem. One copy for any kind |
| `readGlb(file)` | `packages/server/src/glb.ts` | Pure. Triangles, size box, nodes, materials |
| `checkModel`, `checkMap` | `packages/model/src/validate.ts` | The JSON file alone |
| `checkModelFile(model, facts, catalog)` | `tools/model-rules.ts` | Pure. The `.glb` against its JSON: size against the catalog, named parts present, units, nose direction. In plain words |
| `genericOfCategory(category)` | `packages/engine/src/catalog.ts` | Pure. The generic shape for a category without a known type |
| `guessModel(facts, type)` | `tools/model-rules.ts` | Pure. What `model:add` writes, and what it says it guessed |

Order of equals: private, then `priority`, then folder name; `/visuals` is already in that order. What a model *fits* is
decided for each aircraft by `chooseModels`, which keeps that order inside each step. An emergency vehicle (category C1) takes `generic:emergency` before `generic:vehicle` among
models of equal origin and priority, so one model put in for `generic:vehicle` still draws every vehicle.

| Command | File | Does |
| --- | --- | --- |
| `npm run model:add -- file.glb --type A321 [--airline DAL] [--id name] [--private]` | `tools/model-add.ts` | Makes the folder, copies the file, writes `model.json`, prints guesses and problems. Refuses to overwrite. Without `--private`, asks for a licence with `--licence` |
| `npm run model:check` | `tools/model-check.ts` | `findVisuals` and `checkModelFile` on every folder; one line each; exit 1 on an error |
| `node tools/build-models/index.ts` | `tools/build-models/` | Writes the 34 bundled models, `priority: -100`. `shapes.ts` lists the 34. Airliners are made by `jet.ts` and `airframe.ts` from one plan per family (`a320.ts`, `b737.ts` and so on, `generic.ts` for those of no type): a detailed `model.glb` and a light `far.glb`, with a picture that `livery.ts` paints. `small.ts` makes the light aircraft and the helicopter, one file each, and `vehicles.ts` the two airport vehicles out of the sheets and wheels of `panels.ts`. `glb.ts` writes files. Same input, same bytes |

The generator gives each model a material `status`, a node `gear`, wheels and lights in the new frame, and `spinParts` for
rotors. `families.json` and `ring.glb` go: the first becomes each `model.json`, the second is drawn by the aircraft layer.

Both tools take `--root <folder>`, so tests run them on a server's temporary project folder.

**Maps.** The server picks the map and sends it in `/airport`. `scene/cesium.ts` makes one imagery layer per entry of
`tiles`; none means a plain dark ground. An entry with `bounds` is asked for only there, and not for pictures much larger than
that area. Nothing asks for `map.id` except the test surface.

## 10. What is ported as it is

The old look is kept. PAR-3P compares screenshots.

- **Copied, then only trimmed:** `style.css`, `ground.css`; the order and nesting of `index.html` and `ground.html`; icon
  outlines in `js/icons.js`; the shaders for haze, grading and vignette; label fonts, colours and offsets; status
  colours; ring, trail, stem and glow materials; light sizes and positions; shot distances, speeds and lenses; captions.
- **Changed on purpose:** text with "MSP" uses `shortName` or `appName`; credits come from sources, map and pack; the audio
  block shows `links`; the help text drops the line on planes in the photo unless the map has tiles; altitude label (C-01).
- **Renamed**, in the page and the style sheet together:

| Old | New |
| --- | --- |
| `body.demo`; ids and rules for a running demo | `body.film`; `#demo` keeps its id |
| `#atcChannels` | `#linkRows` |
| `.grp[data-grp=atc]`, `data-open=atc`, `#blk-atc` | the same with `links` |
| `#atcAll` | a link in `#linkRows` whose label is "All channels", from the plugin |
| `#mspOnly` | `#groundOnly` |
| `data-preset` | `data-view` |

- **New, in the old style:** the drawn surface, the models page, the `linkNotice` chip, and the wind in the top bar with its pop-up.

## 11. The browser test surface

`window.viewerTest`, typed in `packages/viewer/src/testing/surface.ts`. That file is the reference; this is how to use it.

**When it exists.** Only when the first snapshot has `visualsVersion`, which the server sends only in development mode.
The test harness starts servers that way. Until that snapshot arrives it is `undefined`, so wait for it first. An address, a header or stored data cannot switch it on. It is safe because it can only
read what the page shows and move that page's own clock and camera; it holds no secret, and its one request is
`POST /dev/clock`, which has its own guard. A test must check that it is `undefined` on a normal server.

**Held from the start.** On a server started with `heldClock`, the first snapshot has `clockHeld`: the page starts held at that
`serverNow`, so two runs are exactly alike. `hold()` later sets the page's time to the reply's `serverNow`.

**In step with the server.** `advance` moves the server first, in steps of 250 ms, and waits until the stream has reached the
`epoch` and `seq` in each reply, then draws the page's frames up to there. It does not wait while the stream is closed, the
tab is hidden, or with `server: false`.

**Reading.** `aircraft(id)` gives what is drawn. Icon values are read from the billboard, model values from the matrix it
is drawn with, `projectedNoseDeg` is worked out separately from the drawn place, so comparing the three is a real test.

**Time.** `clock.hold()` stops the page's time and its frame loop. `await clock.advance(ms)` then runs exact frames, page
timers and the server's clock with it. Ten minutes need no waiting. The server's clock must be held too; the page's
`clock.hold()` asks for that itself.

```ts
await page.waitForFunction(() => window.viewerTest)
await page.evaluate(() => viewerTest.ready)
await page.evaluate(() => viewerTest.clock.hold())
const samples = await page.evaluate(async id => {
  viewerTest.frames.record([id])
  await viewerTest.clock.advance(60_000, { drawEvery: 30 })
  return viewerTest.frames.stop()
}, id)
if (samples.length < 3000) throw new Error('too few frames')
```

**Rules for test authors.** Use page controls for anything a person can do; the surface is for reading, time, and placing
the camera. Do not read Cesium objects. Wait with `ready`, `settled()` or `advance`, never with a fixed sleep.
`setHidden` stands for a hidden tab. Hostile or broken replies are made with `openPage({ replies })`. Page state that has an id below is checked on the page, not through `snapshot()`.

## 12. The page contract

Selectors that tests may use. Ids are the old ones wherever possible, because the style sheet needs them. `[data-id]` is
always a full `aircraftId`; match it as an attribute, since it holds a colon. "Hidden" means the `hidden` attribute, or
not in the document for chips. Texts in quotes are exact; `N`, `T` and *italics* vary. `shortName` stands for `MSP`.

### Main page

| Selector | What | State and text |
| --- | --- | --- |
| `#skipLink` | "Skip to aircraft list" | Focuses the list's tab stop, or `#search` |
| `#scene canvas` | The map | |
| `#chrome` | All controls; its parts carry `data-chrome` | With `body.film`: opacity 0 and takes no clicks |
| `.brand` | `appName` | also `document.title` |
| `#status` | Feed status | `data-level` = `connecting` `live` `delayed` `old` `replay`; `title` holds the tooltip |
| `#statusText` | | "Connecting…"; "Live · updated N.Ns ago · *source*"; "Simulated · updated N.Ns ago"; "Delayed · last update Ns ago"; "No update for N s"; "No data yet"; "Replay · recorded traffic, not live"; may end " · flight schedule unavailable, routes are estimates". *source* is every positions source that answered in the last 20 s, in the server's order, joined with " + " |
| `#n-arr` `#n-dep` `#n-gnd` `#n-air` | Counts | "–" before the first data |
| `#rwyUse` | Runways in use | "Landing 30L/30R"; hidden when none |
| `#btnWeather` | The wind: `#windArrow`, `#windText`, `#gustText` | "18 kt, gusts 29 kt", "Variable 4 kt", "Calm", "Weather" (a report without a wind) or "No weather"; `aria-label` "Weather: 310° 18 kt, gusts 29 kt"; `title` says source and age. Hidden when no source gives weather, and in a replay. The arrow points where the wind blows to on the map as it is turned; hidden when it has no direction. Opens `#blk-weather` |
| `#clock` | Local time | "HH:MM MSP"; "HH:MM:SS replay". With the wind it is away up to 1099 px (without it up to 760 px), the gusts up to 1199 px, the words beside the counts up to 1399 px, and `#rwyUse` up to 820 px |
| `#banner` | Problem banner, `role=status` | `data-kind` = `sources-failing` `server-lost` `bad-rows`; `title` has the kind of error |
| `#bannerText` | | "Live feeds not responding – showing last known positions · retrying in Ns" (or "no data yet"); "Lost contact with the server – …" with the same ending; "Bad data from feed – N entries skipped" |
| `#rail .grp-h[data-open=…]` | Group buttons: `views` `demos` `filters` `layers` `links`; and `#btnHelp` | `aria-expanded` |
| `#blk-views` `#blk-demos` `#blk-filters` `#blk-layers` `#blk-links` `#blk-credits` `#blk-weather` `#blk-offer` | Their blocks; inside `#pop` when opened as a pop-up | |
| `#weatherRows dd[data-weather=…]` | The weather report, one per line; a line the report says nothing about is absent | `wind` `runway` (one for each different wind along the runways in use) `visibility` `clouds` `pressure` `report` |
| `#weatherFrom` | Who said it and when, or why there is none | "reported · *source* · 12 min ago"; "No weather report · the last copy is too old" |
| `#pop` | The pop-up | `data-for` = the block's name |
| `#viewButtons button[data-view]` | Views in key order | `aria-pressed`; value is the full name: "Airport", "Close-up", "Rwy 30L" |
| `#btnTour` `#btnChase` `#btnTakeoff` `#btnReplay` | Cameras and replay | `#btnChase`, `#btnTakeoff`: `data-state` = `idle` `watching` `running`, text "Watching…" while waiting. `#btnReplay`: `aria-pressed` |
| `#f-arr` `#f-dep` `#f-gnd` `#f-air` `#f-veh` | Group switches (checkboxes) | |
| `#tfBtn` `#tfClear` `#tfNote` | Type filter | "Type: Any"; note "N of M aircraft shown" |
| `#tfPanel` `#tfSearch` `#tfList` | Its picker | `#tfList [role=option][data-kind=family\|type\|unknown][data-code]`, `aria-selected`, `.act` is the active one, count in `.tf-n`. None: "No type or family matches “…”" |
| `#btnNight` | Lighting | `data-mode` = `auto` `day` `night`; "Lighting: Auto sky" |
| `#lyLabels` `#lyTrails` `#lyStems` `#lyTaxi` | Layer switches | |
| `#groundLink` | "Live ground map", to `/ground.html` | Always there, outside the links group |
| `#linkRows [data-link=ID]` | One per link; `#blk-links` group is hidden if there are none | `data-opens` = `popup` or `tab`; link detail in `small` |
| `#chips` | Holds the chips below while they show | |
| `#simChip` | "SIMULATED TRAFFIC" | No close button. Hidden only in a replay, which has its own badge |
| `#quietChip` | Quiet offer; "Preparing the replay…" while one is opening | `data-offer` = `busy-hour` `simulated-rush`; button "Replay T–T (N movements)" or "Simulated rush (synthetic)" |
| `#replayBadge` | `role=status` | "REPLAY · T · 30x" or "· paused", then "· end of recording"; "SIMULATED REPLAY · …"; `data-simulated` |
| `#typeChip` | "Type filter: … · N of M shown", with a Clear button | |
| `#backChip`, `#btnBack` | "← Back to MSP" | |
| `#linkNotice` | A link that found nothing | "*DAL123* is not in range."; 8 s, `role=status` |
| `#help`, `#helpTitle`, `#helpOk` | First-run card and help | `data-mode` = `welcome` `help`; button "Got it" or "Close" |
| `#panel` | Details | `data-id`; class `chip-mode` when small |
| `#pCallsign` `#pBadge` `#pSub` `#pRoute` | | Badge "squawk 7700, emergency", "Go-around" or "Filtered out" |
| `#pFields dd[data-field=…]` | One per line; a line that does not apply is absent | `status` `role` `schedule` `gate` `place` (on the ground: the nearest gate, taxiway or runway, as on the ground map) `runway` `estimate` `note` `altitude` `speed` `length` `wingspan` `heading` `rate` `squawk` `distance` `age` `source`. Each `title` says source and age. The `dt` before `altitude` follows `altitudeWords`, below |
| `#btnFollow` `#btnFly` `#btnExpand` `#panelClose` | | `#btnFollow`: `aria-pressed` |
| `#search` | Search box | |
| `.list-sort button[data-sort=group\|landing\|largest\|smallest]` | | `aria-pressed`. `landing` lists only the arrivals lined up with a runway within 25 nm, soonest first: `.t` is then the runway, `.h` "<1 min" or "~N min". The search and the filters count there too |
| `#sizeOptions`, `#groundOnly` | "MSP ground only" | shown when sorted by size |
| `#listMsg` | Empty message, with at most one `button` | `data-action` on the button = a `ListAction`. Texts below |
| `#acList` | `role=listbox` | |
| `#acList .row[data-id]` | One aircraft, `role=option` | `data-role`; `data-hidden-by` = `group` `type`; `data-stale`; `aria-selected`; exactly one has `tabindex=0`. Parts: `.n` name, `.t` type, `.h` height or length. One that sends 7500, 7600 or 7700, once positions at least 10 s apart came with it, is first of the groups, with "⚠" before its name and the code for its type; also in a replay, and `#announce` says it once, but not for the replay of a film |
| `#btnFlights` | Opens flight search | |
| `#hideHud`, `#hudToggle` | "Hide HUD" / "Show HUD" | `body.hud-hidden` |
| `#btnCompass` `#needle` `#btnZoomIn` `#btnZoomOut` | | |
| `#credits`, `#btnCredits` | "Not for navigation" and credits | `#blk-credits [data-credit]` = a source id, `map`, `geometry`; each links if it has an address |
| `#tip` | Hover tip | `data-id` |
| `#drawing` | "The 3D picture could not start" or "The 3D picture has stopped", `role=alert` | Hidden while all is well. Outside `#chrome`, so also over a camera and with the HUD hidden. Where nothing on the page could start, `#chrome` is hidden |
| `#drawingReload` | "Reload the page" | |
| `#announce` | Spoken changes, `aria-live=polite` | "Selected …"; "Selection cleared."; also mode changes: "Replay", "Live", "Following …", "Arrival cam", "Night lighting: …" |

Altitude, as `dt` and `dd`: corrected or from 18,000 ft up, "Altitude" and "9,400 ft"; not corrected, "Pressure altitude" and the
same; from the satellite height only, "Geometric altitude" and the same; on the ground, "Altitude" and "ground"; unknown,
"Altitude" and "—".

List messages: "Waiting for data…"; "No aircraft in range right now."; "No aircraft match “…”" (Clear); "All groups hidden"
(Show all); "N aircraft hidden by the Show filters" (Show all); "No *types* in range right now" or "in the groups shown"
(Clear type filter); "No matching aircraft on the MSP surface." (Include all traffic); "No current planes with known
lengths."; "No recent report from anyone lined up with a runway."; "No arrival that Show lets through is lined up with a runway"
(Show all, or Clear type filter); "No match for “…” among those lined up with a runway" (Clear).

`body` classes: `narrow` `short` `stale` `night` `film` `letterbox` `hud-hidden` `replaying` `has-sel`.

### Replay, flight search and cameras

| Selector | What | State and text |
| --- | --- | --- |
| `#timeline` | Replay bar | `data-from` `data-to` `data-at` (ms), `data-playing`, `data-rate`, `data-loading`. `data-rate` is 30 when a replay opens, 1 for a clip, 10 for the simulated rush |
| `#tlPlay` `#tlTime` `#tlRange` `#tlLive` | | `#tlPlay` label "Pause" or "Play" |
| `#tlHist` | The canvas; focusable, `role=slider` with `aria-valuetext` | `data-arrivals`, `data-departures`: totals drawn. `data-buckets`: JSON, one `[startMs, arrivals, departures, aircraft]` for each bar. `data-marks`: JSON, the times of the drawn clock marks |
| `#tlRates button[data-rate]` | 1, 10, 30, 60 | `aria-pressed` |
| `#flights` | Search window (`dialog`) | `[open]` |
| `#bookClose` `#bookQuery` `#bookReset` | | |
| `#bookKinds button[data-kind=all\|arrival\|departure]` | | `aria-pressed` |
| `#bookSummary` | `role=status` | "Reading flight history…"; "Flight history unavailable. Check that the server is running."; "This section of the recording is unavailable."; "N of M flights · newest first"; "No matching flights. Try a number or clear the filters."; "No flights in the available recording."; "This flight is outside the available recording. Choose another flight." |
| `#bookRows .flight-row[data-movement=ID]` | One flight | `data-direction` `data-partial` `data-simulated` `data-match` = `match` `possible` ("Possible number match"); "Gap · N s" |
| `#clip` | Clip bar | `data-movement` |
| `#clipBack` `#clipName` `#clipDetail` `#clipCam` `#clipLink` `#clipRadio` | | `#clipCam` hidden for a partial clip |
| `#clipNote` | `role=status` | "Recording gap of N s. Movement unconfirmed."; "Flight link copied. It works while the recording is retained."; "Insufficient footage for this camera. Continuing the recorded track."; "Use a JSON array up to 2 MB with time, kind, source, text and hex or callsign." |
| `#clipLinkText` | The link, selected, when copying is not allowed | replaces the old prompt window |
| `#radioBox` `#radioMode` `#radioExample` `#radioLoad` `#radioFile` `#radioClear` | Messages | "Local import · offline"; "Example · simulated text" |
| `#radioFeed [data-message]` | Newest first | `data-at` `data-kind` = `atc` `acars`; `data-basis` = `aircraft` `callsign` `example`. Empty: "Waiting for the first message…"; "No unambiguous matches for this flight."; "Import a permitted transcript …" |
| `#demo` | Camera overlay | `data-camera` = `arrival` `takeoff` `tour`, absent when none; `data-shot`; `data-subject` |
| `#lowerThird` `#ltTitle` `#ltSub` | | `#ltSub [data-part]` = `airline` (the route's, else `airlineOf(callsign)`, else absent) `type` `route` `runway` `state` `altitude` `speed` `distance` `age` `estimate`. Estimate: "position estimated", "touchdown not observed", "lift-off moment not observed: rotation drawn is an estimate" |
| `#caption` | | "Lost contact with …"; "That replay did not show a take-off", "That replay did not show an arrival" (2.5 s, reason `nothing-shown`) |
| `#shotInset` | "shot 2/4 · side" | |
| `#endCard` | | `data-reason` = an `EndReason`. "… landed 30L …"; "… touchdown not observed …"; "Lost contact with … · no take-off recorded"; "… take-off rejected: …"; "… still holding on Rwy … after 4 minutes" |
| `#exitHint` | "Esc or click to exit" in the Tour, "Drag to look around · scroll to zoom · Esc to exit" in the others | |
| `#filmView` `#filmExit` | Buttons in Arrival and Takeoff Cam: back to its own shots, there while the viewer looks around; and leave | |
| `#demoBadge` | "SIMULATED"; "REPLAY T"; "SIMULATED ARRIVAL"; "SIMULATED DEPARTURE" | `data-simulated` |
| `.lb.top` `.lb.bot` `#dip` | Letterbox bars; the dark dip | |
| `#blk-offer .offer-msg` | "No arrivals inside 25 nm right now."; "No aircraft lined up or rolling on an MSP runway right now. *DAL1* is *why*."; "No traffic has been recorded yet. …" | |
| `#blk-offer button[data-offer]` | | an `OfferId` |

The endings of all cameras that had a subject are in `#endCard`. The old app put some of them in `#caption`. They stay: arrival
finished 4 s; lost 2.5 s; rejected 4 s; abandoned or holding 3.5 s; departed 4.5 s.

### `/ground.html`

| Selector | What | State and text |
| --- | --- | --- |
| `#status` | `role=status` | `data-state` = `connecting` `live` `refused`; `data-reason` = the reason in `GroundFeed`. "● Live · N on ground · M stale"; "Live feed required · Simulation excluded"; "Position feed delayed"; "Position feed unavailable"; "Position time is in the future" |
| `#clock` | "*source* · T", or "Retrying automatically" | |
| `#chart` | The drawing (SVG) | `#base [data-feature=runway\|taxiway\|terminal]` with `data-ref` |
| `#markers g[data-id]` | One aircraft | `data-stale` `data-x` `data-y` (metres) `data-heading` `aria-pressed` |
| `#markers polyline[data-trail=ID]` | Its trail | `data-points` |
| `.ground-sort button[data-sort=speed\|largest\|smallest]` | | `aria-pressed` |
| `#sizeNote` | "No current planes with known lengths." | |
| `#planes button[data-id]` | List | `aria-pressed` `data-stale` |
| `#detail` | | `[data-field]` = `speed` `type` `size` `state` `place` `schedule` `gate`. "Multiple possible matches · Gate withheld". Empty: "Waiting for current MSP surface reports."; "Selected track ended. Select another aircraft." |
| `header a[href="/"]` | Back to the 3D page | |
| `#detail a.follow` | "Follow in 3D ↗" | `/#sel=<aircraftId>&follow=1` |
| `#messages details[data-channel=arrival\|departure\|combined]` | Broadcasts | `data-code`; `summary` "Arrivals · Information B · T"; the notice in `[data-notice]`. None: "No recent broadcast available." |
| `#links a[data-link=ID]` | Links; caution in `small` | |
| `#radioNote`, `#audioNote` | Shown only when there is an audio link. `#radioNote`, and `#linkPopupNote` on the 3D page, say what to do when the player is silent | |
| `footer [data-credit]` | As on the main page, in `#credits` | with "Not for navigation" |

### `/models.html`

| Selector | What | State |
| --- | --- | --- |
| `#models button[data-model=ID]` | One model | `data-origin` = `public` `private`; `data-state` = `loading` `ready` `failed`; `aria-pressed` |
| `#modelName` `#modelCredit` | | |
| `#modelSize` | Size beside the real aircraft | `data-length-m` `data-span-m` `data-real-length-m` `data-real-span-m` `data-triangles` |
| `#modelUses li[data-type]` | What it draws | `data-fit` `data-airline` |
| `#modelReplaces` | What it replaces, for the first use | `data-model`, empty if nothing |
| `#modelPoints li[data-point]` | Wheels and lights: `wheel-main` `wheel-nose` `leftWing` … | `data-at` = "x,y,z" |
| `#showPoints` `#gearSwitch` `#turntable` | Checkboxes | `#gearSwitch` disabled without the part; `#turntable` off with reduced motion |
| `#problems li[data-item=ID]` | Each problem | `data-severity` `data-kind` |

## 13. Running browser tests

Browser parts are in `tests/acceptance/<ID>.browser.test.ts` and say `browser: true`. `startServer` gives them a simulated run,
or `sources` made by the test: the traffic then counts as live, which the ground map, a schedule or a long hold needs. A
part whose control is built later has a `step`:

| Test | Later parts |
| --- | --- |
| VIEW-6 | Paused replay and 60x, 6 |
| VIEW-7 | Imported file and flight search, 6; hostile callsign in the captions, 7 |
| VIEW-8 | Quiet offer (P-E13), 6 |
| VIEW-10 | `R` `H`, timeline, flight search and typing in `#bookQuery`, 6; `T` `C` `D` and keys during a camera, 7 |
| VIEW-11, VIEW-12 | Timeline, clip bar and search window, 6; camera overlay and offers, 7 |

**Nothing leaves this computer.** Three walls, all in the harness:

1. Chromium starts with `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`. No other name can be looked up, not
   even by a worker.
2. `context.route('**/*')`: the server under test continues. A URL that fits a tile address of the map in the `/airport`
   reply is answered from the test's own tiles, with `access-control-allow-origin: *`. Anything else is stopped and
   recorded, and the test fails.
3. The harness reads the list of answered tile addresses, so VIEW-18 can check which were asked for and how sharp.

The page policy is applied before the route sees a request, so a wrong policy still fails. Tiles are made in memory: one
colour per zoom level with a one-pixel border. This way the real `usgs` folder is tested with its real address and
nobody is contacted. (Checked with a tile address that does not exist: 180 tiles answered, none sent.)

**Software drawing.** Headless Chromium with `--ignore-gpu-blocklist`, `serviceWorkers: 'block'`, scale factor 1. A Mac draws
on its graphics processor. Elsewhere it is `--use-angle=gl-egl --enable-unsafe-swiftshader`: Mesa, or without Mesa SwiftShader.
Both draw correctly and slowly. The whole page with 24 aircraft at 800x600 takes about 0.3 s a frame with Mesa on four
processors, 0.6 s with SwiftShader. Therefore:

- No public test may depend on how long a real frame takes. Hold the clock and use `advance`; a "frame" is then 16.7 ms
  of held time however long it took to draw.
- Long runs use 640x400 and `drawEvery`. 60 s of Follow is 3,600 frames: over 3 minutes if all are drawn.
  With `drawEvery: 30` only 120 are. All sums are done for every frame either way.
- `settled()` runs whole frames until everything has loaded, and draws only the last of them.
- Sizes that a test names (VIEW-11, GND-1, PAR-3P) are used as named, for few frames.
- Tests on pixels allow for software edges: compare places and colours of areas, not single pixels.
- Time limits: 30 s to `ready`, 120 s for each test unless it says otherwise. One browser at a time per 4 cores.
- `fps`, frame times, PERF-1 and MDL-4 mean nothing here. They belong to `verify:perf`, with a real graphics card and a
  visible window. Counts (`readBacks`, `modelsInFull`, `labelChanges`) are exact here too.

## 14. Coverage

### Acceptance tests

`t.` is `viewerTest`.

| Test | Asserted with |
| --- | --- |
| VIEW-1 | Console and `t.counters().errors`; `#acList .row`, `t.drawn()`, counts against `GET /flights`; `#f-veh` |
| VIEW-2 | `t.setCamera` at each heading; `icon.noseDeg`, `model.noseDeg`, `projectedNoseDeg`; motion from `screen` in two samples with the camera still |
| VIEW-3 | `#btnFollow`; `t.frames`: `screen` steps, `camera.origin.offM`, `trackingHeightM` |
| VIEW-4 | Two sources at once in `#statusText`; `/dev/outage`; stopped server with `advance(…, { server: false })`; `#banner[data-kind]`; places in samples |
| VIEW-5 | `t.lookAt` in steps; `icon`, `model.lengthPx` against `trueSizePx`, `modelLoading` |
| VIEW-6 | `t.labels()` rectangles each frame; `t.counters().labelChanges` |
| VIEW-7 | `openPage({ replies })`; a flag set by hostile script stays unset; text equals; `[data-link]` addresses; `dialog` events; popups |
| VIEW-8 | Row ids; `t.drawn()`, `aircraft().label`, `.trail`; `#listMsg`, `#typeChip`, `#tfNote`, `#quietChip` |
| VIEW-9 | Address; `#panel[data-id]`, `#btnFollow`, `#linkNotice`; `#help`; storage made to throw by an init script |
| VIEW-10 | Keys, then the state of the control each one moves; the same keys typed in `#search` and `#bookQuery` |
| VIEW-11 | Boxes of `[data-chrome]`; `t.freeArea()`, `screen`; a real click, then `#panel[data-id]` |
| VIEW-12 | Tab order; accessible names; `document.activeElement`; `#announce` |
| VIEW-13 | `t.clock.setSky`; `t.scene().sunElevationDeg`, `.night`, `.airportLights`; `aircraft().lights`; reduced motion in the browser context |
| VIEW-14 | `t.counters().readBacks` before and after; real mouse; clock held and advanced between moves |
| VIEW-15 | `t.setHidden`, `advance`, first samples; `streamOpens` |
| VIEW-16 | `t.placed(kind)` against the pack; `t.project` and a screenshot's colour there; `t.scene()` |
| VIEW-17 | Started without development mode: page contract only, `#acList .row`, `#simChip` |
| VIEW-18 | `t.scene().map`, answered tile addresses, policy header, `#blk-credits [data-credit=map]`, ids and counts |
| VIS-1 | `t.setLayer` each way; `t.inventory()` before and after; `#problems [data-kind]` and `GET /visuals` |
| MOT-1, MOT-2, MOT-3 | Node: `createMotion`, `wheelHeights`, with each `model.json`. MOT-1 also in the page through `model.wheels` |
| MDL-1, MDL-2 | `tools/model-add.ts`, `model-check.ts` output; `aircraft().model.id`; `#modelReplaces`, `#problems` |
| MDL-3 | Node: `readGlb` with `model.json`; `/models.html` attributes |
| MDL-4 | `t.counters().modelsInFull`, `fps` |
| MDL-5 | The changed model has another size: `model.lengthM` or the triangle count on `/models.html` follows, so an old copy cannot pass. `t.frames` across a file change: `icon` or `model` in every frame; `model.id` changes once |
| RPL-1 | `#rwyUse` and glow at a frame with runways in use; `#timeline` attributes, `#replayBadge`, rows, `t.snapshot()`, `aircraft().trail` |
| COM-1 | `#radioFile`, `#radioFeed`, `#clipNote`; request list; storage empty of it |
| GND-1, GND-2, GND-3 | The `/ground.html` table |
| CAM-1 to CAM-5, CAM-8, CAM-9 | Tracks from `controlledSource` where no scenario has the case (server document, section 5); `#chrome` opacity 0 and no clicks; `pictureCentre` in the middle of the canvas; `t.film()` (`shots[].distanceM`, `ended`), `#ltSub [data-part]`, `#endCard[data-reason]`, `#blk-offer`; samples for jumps |
| CAM-6 | `t.film().shots` (name, branch), `#caption`, `#ltTitle`, `#demoBadge` |
| CAM-7 | One part starts live, takes `last-recorded`, leaves by Esc and must be live again; `pictureCentre` back; `t.snapshot()` before and after, camera within 1 m and 0.1°, replay time within 1 s; `#panel[data-id]` |
| PAR-1P, PAR-3P | Page contract on the new side, ids of the same name on the old; `t.setCamera` for equal views |
| PERF-1 | `t.counters().fps` and `t.frames.each` in real time |
| PUB-5 | `[data-credit]` on both pages against `/sources` and the map |
| API-5 | `#simChip`, `#replayBadge`, `#demoBadge`, also with `body.hud-hidden` |

### Parity rows

Rows proved without a page: P-A01 to P-A03, P-B01, P-B02, P-B04, P-B05, P-B08, P-B10, P-B11, P-C01, P-G17, P-J02, P-J03, P-J05, P-J06.
Two rows are shown in more than one step. Their row is proved at step 5, and the later halves by other rows: P-C17 in Arrival
Cam by P-H13; P-E09 in a replay by a part of RPL-1, and for the cameras' choice by P-H01 and P-H08.

| Row | Asserted with |
| --- | --- |
| P-A04, P-A05, P-A06 | `#status[data-level]`, `#statusText`; `#banner`, its `title`; `[data-kind=bad-rows]` gone after 15 s |
| P-A07 | `aircraft().fade` in samples; id gone from `t.ids()` |
| P-A11 | `body.stale` and the computed `filter` of `#scene`; not in a replay |
| P-A08 | End of `#statusText` |
| P-A09, P-A10 | `#clock`; `#n-*` unchanged while `#f-*` change |
| P-B03 | `#pBadge` |
| P-B06, P-B07, P-B13 to P-B18 | `/flights`, and `#pFields [data-field=status, role, schedule, note]`, `#pRoute` |
| P-B09 | `#rwyUse` |
| P-B12 | `#pFields [data-field=gate]` |
| P-B19 | `#endCard`, `#ltSub [data-part=estimate]` |
| P-B20 | `icon.glyph` |
| P-C01 | Node, `reportedHeight`; `wheelHeightM` in the page part of MOT-1 |
| P-C02, P-C03 | `t.scene()`: `smoothing`, `renderScale`, `imageDetail`, `depthPicking`; `sunlight`, `shadows`, `haze`, `grading` |
| P-C04, P-C05 | `icon.noseDeg`; `icon.opacity`, `model`, `trueSizePx`, `distanceM` |
| P-C06, P-C07 | `model.id`, `lengthM`, `spanM`; `statusColour`, `outline` |
| P-C08 | `t.frames` across a type change |
| P-C09 | `gearShown`; `spin` in two samples |
| P-C10 | `ring.widthM` against length and span, over 2 s |
| P-C11, P-C12, P-C13 | Node (MOT-1 to MOT-3); `t.frames` in the page |
| P-C14 | `trail`, `stem`, `streak` |
| P-C15, P-C16, P-C17 | `t.placed('taxi-line')`, `gate`, `sign-taxiway`, `sign-runway`; `ring`, `centreline`; `glow`, with `shown` as the camera moves |
| P-C18, P-C19, P-C20 | `t.labels()`; `aircraft().label`; key of kind `badge`, "MSP · N on ground" |
| P-C21, P-C22, P-C23 | `t.scene().night`, `lighting`; `airportLights`; `aircraft().lights` |
| P-C24 | `icon.colour`, `label.colour` |
| P-D01, P-D02, P-D03 | `[data-view]`, `t.camera()`; `#panel[data-id]`, `following`; `aria-pressed` after a drag |
| P-D04, P-D11 | `t.camera()`, `distanceM`; `trackingHeightM` less `wheelHeightM` in samples |
| P-D05, P-D06 | Real mouse; `t.camera()`; `t.groundAt` at the picture's centre before and after |
| P-D07 | `#backChip` |
| P-D08 | `t.freeArea()`, `pictureCentre`; click against `screen` |
| P-D09, P-D10 | Address; `#linkNotice`; reload |
| P-D12 | `#panel[data-id]`, `following`, `t.camera()` after a list click, `[`, `]`, a click on another aircraft and on empty map |
| P-D13 | `t.camera()` on a first load with empty storage; `[data-view][aria-pressed=true]` absent; height after many wheel and button steps each way |
| P-E01 | `#panel`, `#tip`, `t.counters().picks` |
| P-E02, P-E03 | `#pFields` order and values; `.chip-mode`, `#btnExpand` |
| P-E04, P-E05, P-E06 | Rows, focus and `scrollTop` after a refresh; `#search`; `[data-sort]`, `#groundOnly` |
| P-E07, P-E08, P-E09 | `#f-*`; `#tfList`; `t.drawn()`, `t.labels()`, rows, `t.film().subject` |
| P-E10, P-E11, P-E12 | `[data-hidden-by]`, `#pBadge`, `#typeChip`; `#listMsg`; `#ly*` with `t.placed` and `aircraft()` |
| P-E13 | `#quietChip[data-offer]`, then `#timeline[data-rate]` |
| P-E14, P-E15 | `body.hud-hidden`, `t.labels()`, badges; `body.narrow`, `.short`, `#pop` |
| P-E16, P-E17, P-E18 | `#help`; `#credits`, `#blk-credits`; `#simChip` |
| P-E19 | `[data-link]`, Playwright's popup event (its address is never opened: the route stops it) |
| P-E20 | `#skipLink`, `tabindex`, `#announce` |
| P-E21 | `body.hud-hidden`, `document.activeElement`, `#help`, `#pop`; `outline`, `ring`, `trail`, `stem`, `t.labels()`, `t.placed('taxi-line')`; each key pressed while hidden |
| P-F01 to P-F16 | The control of the same purpose above, by VIEW-10 |
| P-G01, P-G02, P-G03, P-G04 | `#timeline` attributes; `#tlHist[data-buckets]` against `/history/index`; request list and samples after a seek |
| P-G05, P-G06, P-G07 | `trail.faded`, `points`; `#replayBadge`, no route or `gate` field; `#blk-offer` |
| P-G08, P-G09 | `#bookRows`, `[data-match]`, `#bookSummary` |
| P-G10, P-G11, P-G12 | `#timeline[data-at]`, `[data-rate]`, `following`; `#clip…`, `#clipLinkText`; address, `#bookSummary` |
| P-G13, P-G14 | `[data-partial]`, `#clipNote`, `#clipCam` hidden; `#clipNote` |
| P-G15, P-G16 | `#radioFeed`, `#clipNote` |
| P-G18 | `#replayBadge[data-simulated]` |
| P-H01, P-H02, P-H03 | `t.film()`; `#ltSub [data-part]`; also Node, `chooseArrival` |
| P-H04, P-H05, P-H06 | `estimated`, `t.frames`; `ended.reason`; `#endCard` for 4 s |
| P-H07, P-H12 | `#blk-offer [data-offer]`, `[data-state=watching]` |
| P-H08, P-H09, P-H10, P-H11 | Node, `chooseDeparture`, `whyNotDeparture`; `t.film()`, `ended.reason`; `#endCard`, `[data-part=estimate]` |
| P-H13 | `aircraft().icon`, `.model` of others; `t.placed('ring')`, `centreline` |
| P-H14, P-H15, P-H16, P-H17 | `t.film().shots`, `.lb`, `t.scene().sunlight.warm`, `#ltSub`; branch; subject's box against others' `screen` and `lengthPx`; `#demoBadge` |
| P-H20 | `t.labels()`, `trail`, `stem`, `outline`, `fade` of the subject and of others during a chase and a close shot |
| P-H18, P-H19 | `ended.reason`, `[data-view]`; `film.cutting` in samples, `#exitHint`, `#demoBadge` |
| P-I01 to P-I12 | The `/ground.html` table; P-I05 and P-I11 also Node, `nearestFeature`, `groundStateWords`; P-I12 `#groundLink` and the way back |
| P-J01, P-J04 | VIEW-17 |

## 15. Agreed with the server side

Everything this half needs is in the contracts and in [`ARCHITECTURE.md`](ARCHITECTURE.md). What a viewer builder must know:

- `visualsVersion` is in **every** snapshot in development mode, also before any file has changed, and in none otherwise.
  `clockHeld` is in a snapshot while the server's clock stands still.
- `POST /dev/clock` works on every server a test starts, also with live-shaped traffic. 404 means the clock cannot be moved.
- Pages come from the build folder at `/`, `/ground.html` and `/models.html`; `/cesium/` from
  `node_modules/cesium/Build/Cesium/`; models at the `baseUrl` in `/visuals`, which changes with the model's files.
- `start()` builds the pages before it listens, through the `buildPages` function that `main.ts` passes in. The server
  package never imports the viewer.
- The page policy: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'
  'unsafe-inline'; img-src 'self' data: blob: <tile origins>; connect-src 'self' <tile origins>; object-src 'none';
  base-uri 'none'; frame-ancestors 'none'`. Cesium sets inline styles. Without
  `wasm-unsafe-eval` the globe draws but logs errors.

The choices behind this document are entries 16 to 27 in [`DECISIONS.md`](DECISIONS.md).
