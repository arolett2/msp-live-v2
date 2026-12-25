# MSP Live v2

A live 3D view of the aircraft at and around an airport, in your browser. It shows who arrives, departs, taxis or passes
by, from which source each fact comes and how old it is, and it says so when something is not known. It comes set up for
Minneapolis–Saint Paul (MSP).

**Not for navigation.** Positions are late, sometimes wrong and sometimes missing.

![Arrival Cam follows an airliner on its way in, and the viewer drags round it to the front](docs/pictures/look-around.webp)

*Arrival Cam on an A321. Drag to look around it, scroll to come closer; the film goes on meanwhile.*

## Gallery

| | |
| --- | --- |
| ![An A330 touches down and the camera cuts to the runway behind it](docs/pictures/landing.webp) | ![A 737 lifts its nose and leaves the runway](docs/pictures/takeoff.webp) |
| **Arrival Cam** (`C`): from final approach to the runway, in four shots | **Takeoff Cam** (`D`): lined up, rolling, rotating, climbing |
| ![The airport from above, with labelled aircraft, lit runways in use and the list of flights](docs/pictures/airport.webp) | ![The airport at night with lit runways and taxiways](docs/pictures/night.webp) |
| **The whole airport**: who arrives, departs, taxis and passes by, and which runways are in use | **Night**: runway, taxiway and aircraft lights, by the real sun or by hand |
| ![Two airliners near the terminal while another taxis past](docs/pictures/apron.webp) | ![One flight followed, with its details beside the map](docs/pictures/details.webp) |
| **On the ground**: 34 models of aircraft and vehicles, true to size | **One flight**: what it is doing, how that is known and how old it is |

All flights in these pictures are made up by the simulator, also those with an airline's name. Ground pictures: USGS The
National Map. Runways, taxiways and buildings: © OpenStreetMap contributors (ODbL). `npm run gallery` takes them again.

## Start it

You need Node 24 or newer, git, and a current Chrome, Edge or Safari with 3D graphics.

```
git clone https://github.com/arolett2/msp-live-v2.git
cd msp-live-v2
npm ci
npm start -- --simulate rush
```

Then open the address it prints, http://localhost:5500. All of this traffic is made up, and the page says so. No traffic
provider is asked for anything; only the pictures of the ground come from the internet, from the state of Minnesota and the
US Geological Survey.

Other made-up situations: `arrival`, `departure`, `go-around`, `touch-and-go`, `rejected-takeoff` and more. A wrong name
prints them all. `--seed 8` gives the same situation with other aircraft.

## Real traffic

```
npm start
```

This asks other people's free services for data. They have terms of their own, and it is you who agrees to them.

| Source | Gives | On without a setting |
| --- | --- | --- |
| `adsb-fi` | Positions from adsb.fi, for personal use | Yes |
| `adsb-lol` | Positions from adsb.lol | Yes, but asked only while the others fail |
| `metar` | Wind, visibility, clouds and air pressure from the US aviation weather service. The pressure corrects altitudes | Yes |
| `vrs-routes` | Origin and destination by callsign, from the free list of Virtual Radar Server that volunteers keep. Only for a flight that somebody looks at | Yes |
| `adsbdb` | Airline, origin and destination by callsign | No: its terms are not confirmed |
| `readsb-local` | Positions from your own receiver | No: it needs the address of its `aircraft.json` |

Run one copy only. The providers limit how often one address may ask, and two copies soon get refusals. When that happens the
app waits as long as it is told to, and the page says that its data is old. The address `/api/v1/sources` of the running app
says how each source is doing.

Without a key adsb.lol allows 500 requests a day, which is about 17 minutes of standing in for the others.
[A free key](https://www.adsb.lol/request) allows 1,000, and people who send adsb.lol their own receiver's data get 7,200. What
your key allows goes into `config.json`, described below:

```json
{ "sources": { "adsb-lol": { "perDay": 1000 } } }
```

The key itself does not go into a file. Give it at each start:

```
ADSB_LOL_KEY=your-key npm start
```

## Settings

Everything has a default. To change something, make a file `config.json` in this folder; git ignores it. For example:

```json
{
  "server": { "port": 5500 },
  "sources": {
    "adsbdb": { "enabled": true },
    "readsb-local": { "enabled": true, "url": "http://raspberrypi.local/tar1090/data/aircraft.json" }
  }
}
```

| Setting | Default | What it does |
| --- | --- | --- |
| `airport` | `kmsp` | The folder in `airports/` |
| `map` | the airport's, `minnesota-2025` | The folder in `visuals/map/`. `usgs` has older and less sharp photos, of the whole country. `plain` has no pictures and needs no internet |
| `server.port` | 5500 | Port 0 takes any free one |
| `server.bind` | `127.0.0.1` | Who can reach it: only this computer |
| `server.allowedHosts` | none | Other names under which the page may be opened |
| `sources.<id>` | | `enabled`, `standby` (asked only while the others fail), `partial` (sees only a part of the sky), and the source's own settings |
| `priority.<kind>` | | The order of sources for `positions`, `schedule`, `route`, `weather`, `bulletins` or `links` |
| `history.enabled` | `true` | Records 24 hours for replays and flight search |
| `history.dir`, `history.maxMb` | `data/history`, 150 | Where, and how much at most |
| `history.recordWhenIdle` | `true` | Goes on recording while no page is open, and so goes on asking the sources |

A mistake in the file stops the start and is named. These environment variables win over the file: `PORT`, `BIND`,
`ALLOWED_HOSTS` (with commas), `HISTORY` and `RECORD` (0 or 1), `HISTORY_DIR`, `HISTORY_MAX_MB`. `CONFIG_PATH` names another
file. `DEV_MODE=1` is for working on models and maps.

**There is no login.** Whoever can reach the server sees everything on it. Before you change `bind`, put it behind something
that knows who may come in.

## Replays

The app records what it shows, and **Replay** and **History** play it back. To try them before there is anything to play:

```
npm run demo:flights     # a take-off and its return, made up, nothing saved
npm run history:fill     # fills an empty history with made-up traffic; stop the app first
```

## Add a source

A source is a folder with an `index.ts`: in `sources/` if you share it, in `plugins/` if it is yours alone. Git ignores
`plugins/`. The server finds it at the next start.

> **A plugin has full access to your computer**, like any program you run. Nothing holds it back. Use only plugins that you
> wrote or have read.

```ts
import { defineSource, fetchJson, readReadsb } from '@msp-live/source-kit'

export default defineSource({
  interfaceVersion: 1, id: 'my-feed', name: 'My feed', provides: ['positions'], mode: 'poll',
  limits: { minRequestGapMs: 1000, maxConcurrent: 1, timeoutMs: 3000 },
  terms: { attribution: 'My feed', use: 'personal', mayRecord: true, mayRedistribute: false },
  intervalMs: 2000, idleIntervalMs: 10_000,
  poll: async (ctx) => readReadsb(await fetchJson(ctx, 'https://example.com/aircraft.json'), { sourceId: 'my-feed', list: 'aircraft' }),
})
```

`id` is the name of the folder. The core keeps the limits, waits after failures, shows the credit and drops bad rows, so a
source only asks and reads. `mode` is `poll`, `lookup` (one answer for one callsign) or `stream`. A source with `use:
'unconfirmed'` stays off until its settings say `"enabled": true`. All types are in [`spec/contracts.ts`](spec/contracts.ts),
and the folders in `sources/` are examples.

## Aircraft models

Each aircraft model is a folder. It holds a `.glb` file, which every 3D program can write, and a `model.json` that says what
the model is for. Being in the folder is what registers it: there is no list to edit.

| Folder | For |
| --- | --- |
| `visuals/aircraft/` | Models that everybody may use. A licence is required |
| `plugins/visuals/aircraft/` | Models for this computer only, such as those you may not share. Git ignores `plugins/` |

### Add a model

```
npm run model:add -- my-a321.glb --type A321 --licence CC-BY-4.0 --credit "Who made it"
```

This makes the folder, copies the file, measures it, guesses the unit, the nose direction, the wheels and the lights, and
writes `model.json`. It says what it guessed and what looks wrong. It downloads nothing and changes nothing else.

| Option | Meaning |
| --- | --- |
| `--type A321` | The ICAO type code of the aircraft. A shape such as `generic:heli` stands for all helicopters without a model of their own |
| `--licence`, `--credit` | Under which terms it may be used, and who made it. The page shows both |
| `--private` | Put it into `plugins/`. Then no licence is needed |
| `--airline DAL` | Use it only for this airline, by the three letters its callsigns begin with |
| `--id name` | The name of the folder. Otherwise it comes from the file's name |

Then look at it on `/models.html` of the running app. Drag to turn it, scroll to come closer.

- **Size.** The page gives its measurements next to those of the real aircraft. If they are far apart, the app stretches the
  model, and the file may show another aircraft: compare its engines and tail with a photo.
- **Nose.** It is right when "nose wheel" and "landing light" are at the front and "tail light" is at the back. If not,
  change `noseAxis`.
- **Wheels and lights.** Their points should lie on them. The page also names the model whose place this one takes.

With `DEV_MODE=1 npm start -- --simulate rush` that page and the map follow each change you save. Without `DEV_MODE=1`,
restart the app and reload the page. The made-up traffic has only some types. To see a model of another type on the map, add
one that is there, such as `{ "type": "A320", "fit": "exact" }`, to its `draws` for a moment.

To use a model for one airline, on your computer only:

```
npm run model:add -- my-a321.glb --type A321 --airline DAL --private --id my-a321-dal
```

To take a model away, delete its folder.

`npm run model:check` looks at every model and map, says what is wrong with each, and ends with 1 when one cannot be used.

### `model.json`

The smallest one that works:

```json
{
  "modelVersion": 1, "kind": "aircraft", "id": "better-a321", "name": "Detailed A321", "file": "model.glb",
  "draws": [{ "type": "A321", "fit": "exact" }],
  "credit": "Made at home", "licence": "MIT"
}
```

`id` is the name of the folder. In `draws`, `"fit": "scaled"` is for a similar aircraft that is stretched to the type's size.
Everything else is optional:

| Field | What it does |
| --- | --- |
| `noseAxis`, `metresPerUnit` | Which way the nose points in the file (`+z` unless you say so, with `+y` up) and how long one unit is |
| `sizeM` | The model's `length` and `span` in metres. Otherwise it is taken to be as large as the real type |
| `wheels` | Points that touch the ground: `{ "at": [x, y, z], "main": true }`. The nose wheel has `"main": false` |
| `lights` | `leftWing`, `rightWing`, `tail`, `beacon` and `landing`, each `[x, y, z]`. Without them it is dark at night |
| `statusPart` | The material that shows the arriving or departing colour, `status` unless you say so. Without one, only the outline does |
| `gearPart` | The part that is hidden in cruise, `gear` unless you say so. Without one, the wheels always show |
| `spinParts` | Parts that turn: `{ "node": "rotor", "axis": [0, 1, 0], "turnsPerSecond": 6.5 }`. The axis is in the part's own directions |
| `farFile` | A simpler `.glb` in the same folder, for when the aircraft is far away |
| `catalog` | Describes an aircraft type that the app does not know yet. `model:add` writes it when needed |
| `priority` | Between two models for the same use, the higher one wins. The bundled models have -100, any other 0 |

Wheels and lights are always in metres from the model's origin, whatever the file's own unit and direction: `x` to the left
wing, `y` up, `z` to the nose.

A model may have 100,000 triangles and 10 MB. One with over 10,000 is drawn for the 12 nearest aircraft only; the others get
its `farFile` or the next best model.

### Which model is drawn

The first of these that there is, and that loads: the airline's own model of the exact type; the exact type; the airline's
scaled one; a scaled one; the shape for the type; the shape for its size. Between two equals, one in `plugins/` wins, then the
higher `priority`, then the name of the folder. A model that is broken is passed over: `model:check` and the models page say why.

The 34 bundled models are written by `node tools/build-models/index.ts`.

## Tests

```
npx playwright install chromium     # once: the browser that the tests use
npm run verify
```

This takes a while and uses the whole computer. GitHub runs the same tests for each pull request. Tests ask nobody on the
internet for anything. How the app is built is in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), what it must do in [`SPEC.md`](SPEC.md), and what was tested and what was not in
[`docs/STATUS.md`](docs/STATUS.md).

## Licences and credits

Our code is under the [MIT licence](LICENSE). These are not ours:

| What | From | Licence |
| --- | --- | --- |
| Runways, taxiways and buildings of MSP | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | ODbL 1.0 |
| Pictures of the ground | [Metropolitan Council and MnGeo](https://mnatlas.org/metadata/2025_7_county.html), April 2025; USGS The National Map | Public domain |
| The 3D globe | [CesiumJS](https://cesium.com/platform/cesiumjs/) | Apache 2.0 |

The origin and licence of each data file is in the `licences.json`, `airport.json`, `model.json` or `map.json` beside it. Live
data belongs to those who provide it; the page names them.
