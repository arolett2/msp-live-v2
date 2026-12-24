// PAR-3P: what tools/compare/ writes, and how the test looks at it. A person judges the pictures; the test makes sure that
// there is a pair of everything, that the two of a pair show the same thing, and that no picture is empty.
//   node tools/compare/index.ts --out <a folder inside plugins/>
// It refuses any folder that git would track. In `out` it leaves the pictures as PNG files and pairs.json, a PairReport.
import assert from 'node:assert/strict'
import type { AirportPack } from '@msp-live/model'
import { lightness } from './stage.ts'
import type { Picture } from './stage.ts'

export const LIGHTS = ['day', 'night'] as const, CAMERAS = ['arrival', 'takeoff', 'tour'] as const
export const PICTURE = { width: 1440, height: 900 }
export type PairOf =
  | { kind: 'view'; view: string; light: (typeof LIGHTS)[number] } // `view`: the name on the button, the same in both apps
  | { kind: 'camera'; camera: (typeof CAMERAS)[number] }           // while its film runs
  | { kind: 'ground' }                                             // the ground map
export interface PictureInfo {
  file: string                         // in `out`, without a folder
  aircraft: string[]                   // every aircraft the page has at that moment, by its six-digit address in small letters, sorted
  camera?: { lon: number; lat: number; heightM: number; headingDeg: number; pitchDeg: number } // read from the page's own map; none on the ground map
  film?: { camera: (typeof CAMERAS)[number]; aircraft?: string } // the film that is running and, but for the tour, whom it follows
}
export type Pair = PairOf & { old: PictureInfo; new: PictureInfo; both: string } // `both`: the file with the two side by side, old on the left
export interface PairReport {
  pairs: Pair[]
  errors: string[]                     // what either page threw
  outside: string[]                    // addresses outside this computer that were asked for and not answered here. Map tiles are answered here
  tiles: { old: number; new: number }  // map tiles answered with a local picture, the same one for the same address
}

/** The names on the view buttons, in their order: old js/camera.js:41-67, PARITY P-C01 and P-C02. */
export const viewNames = (pack: AirportPack): string[] =>
  [...pack.views.map(({ name }) => name), 'Close-up', ...pack.runwayEnds.map(({ name }) => `Rwy ${name}`).sort((a, b) => a.localeCompare(b))]
export const nameOf = (pair: PairOf): string => pair.kind === 'view' ? `${pair.view}, ${pair.light}` : pair.kind === 'camera' ? `${pair.camera} cam` : 'ground map'
export const wantedPairs = (pack: AirportPack): string[] => [
  ...viewNames(pack).flatMap((view) => LIGHTS.map((light) => nameOf({ kind: 'view', view, light }))), ...CAMERAS.map((camera) => nameOf({ kind: 'camera', camera })), nameOf({ kind: 'ground' }),
]

// ---------------------------------------------------------------- pictures

export interface Look { mean: number; spread: number; colours: number }
const COLUMNS = 48, ROWS = 30
/** The lightness of a grid of points, and how many different colours are among them. */
export const lookOf = (picture: Picture): Look => {
  const light: number[] = [], colours = new Set<number>()
  for (let row = 0; row < ROWS; row++) for (let column = 0; column < COLUMNS; column++) {
    const [r, g, b] = picture.at(((column + 0.5) / COLUMNS) * picture.width, ((row + 0.5) / ROWS) * picture.height)
    light.push(lightness([r, g, b])); colours.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3))
  }
  const mean = light.reduce((sum, one) => sum + one, 0) / light.length
  return { mean, spread: Math.sqrt(light.reduce((sum, one) => sum + (one - mean) ** 2, 0) / light.length), colours: colours.size }
}
/** The mean difference in lightness between two pictures of one size, 0 to 255, over the whole of them. */
export const unlike = (a: Picture, b: Picture): number => {
  let sum = 0, count = 0
  for (let y = 2; y < a.height; y += 6) for (let x = 2; x < a.width; x += 6) { sum += Math.abs(lightness(a.at(x, y)) - lightness(b.at(x, y))); count++ }
  return sum / count
}

// ---------------------------------------------------------------- the two of a pair

const M_PER_DEG = 111_320
/**
 * Fails unless both cameras stand at one place, to 2% of the height or 5 m, and look one way. Close-up goes along with an
 * aircraft that each app draws for itself, and there 15 m is near enough: less than half an airliner's length.
 */
export const sameCamera = (what: string, a: PictureInfo['camera'], b: PictureInfo['camera']): void => {
  assert.ok(a && b, `${what}: the report has both cameras`)
  const metres = Math.hypot((a.lat - b.lat) * M_PER_DEG, (a.lon - b.lon) * M_PER_DEG * Math.cos((a.lat * Math.PI) / 180), a.heightM - b.heightM)
  const turn = (x: number, y: number): number => Math.abs((((x - y) % 360) + 540) % 360 - 180)
  assert.ok(metres <= Math.max(what.startsWith('Close-up') ? 15 : 5, 0.02 * a.heightM), `${what}: the cameras are ${metres.toFixed(1)} m apart`)
  assert.ok(turn(a.pitchDeg, b.pitchDeg) <= 0.5, `${what}: they look ${a.pitchDeg} and ${b.pitchDeg} degrees down`)
  // Straight down, the heading is the turn of the picture, and still counts.
  assert.ok(turn(a.headingDeg, b.headingDeg) <= 0.5, `${what}: they look towards ${a.headingDeg} and ${b.headingDeg} degrees`)
}
