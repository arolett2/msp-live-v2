# MSP Live v2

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

Then look at it on `/models.html` of the running app: its size beside the real aircraft, its wheels and lights, and the
model whose place it takes. With `DEV_MODE=1` that page and the map follow each change you save, without a restart.
Without it, restart the app and reload the page. To take a model away, delete its folder.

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

The 33 bundled models are written by `node tools/build-models/index.ts`.
