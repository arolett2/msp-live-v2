// The outlines and lights of an airport, worked out from its pack. Pure: metres east and north of the airport's centre.
import { createField, latLon } from '@msp-live/model'
import type { AirportPack, LonLat, RunwayEnd, XY } from '@msp-live/model'

const TAXIWAY_M = 23                   // the pack has lines only; this is what a large airliner needs
const RAD = Math.PI / 180

/** Filled by the nonzero rule. `kind` is missing for paint that is a part of the runway itself. */
export interface Shape { fill: 'taxiway' | 'terminal' | 'runway' | 'paint'; kind?: 'runway' | 'runway-marking' | 'taxiway' | 'terminal'; name: string; ring: XY[] }

/** In drawing order: what comes later lies on top. */
export function surfaceShapes(pack: AirportPack): Shape[] {
  const { toXY } = createField(pack.center), place = (p: LonLat): XY => toXY(latLon(p)), { runways, taxiways, terminals } = pack.geometry
  const shapes: Shape[] = [
    ...taxiways.map(({ ref = '', coords }): Shape => ({ fill: 'taxiway', kind: 'taxiway', name: ref, ring: strip(coords.map(place), TAXIWAY_M) })),
    ...terminals.map(({ name, coords }): Shape => ({ fill: 'terminal', kind: 'terminal', name, ring: coords.map(place) })),
  ]
  for (const { ref, widthM } of runways) {
    const ends = pack.runwayEnds.filter((end) => end.runway === ref), [first] = ends, half = widthM / 2
    if (!first) continue
    const at = fromEnd(pack, first), { lengthM } = first
    shapes.push({ fill: 'runway', kind: 'runway', name: ref, ring: box(at, 0, lengthM, -half, half) })
    // Along the whole runway: a line on each side, and dashes of 36.6 m with 24.4 m between them in the middle.
    const paint = (ring: XY[]): void => { shapes.push({ fill: 'paint', name: ref, ring }) }
    for (const side of [-1, 1]) paint(box(at, 0, lengthM, side * (half - 0.9), side * half))
    for (let along = 110; along + 36.6 < lengthM - 110; along += 61) paint(box(at, along, along + 36.6, -0.45, 0.45))
    for (const end of ends) shapes.push(...markings(fromEnd(pack, end), end.name, widthM).map((ring): Shape => ({ fill: 'paint', kind: 'runway-marking', name: end.name, ring })))
  }
  return shapes
}

type Along = (alongM: number, acrossM: number) => XY
/** Places as seen from the threshold, looking down the runway: metres along it, and to the right of its middle. */
export function fromEnd(pack: AirportPack, { threshold, trueBearingDeg }: RunwayEnd): Along {
  const { x, y } = createField(pack.center).toXY(latLon(threshold)), sin = Math.sin(trueBearingDeg * RAD), cos = Math.cos(trueBearingDeg * RAD)
  return (along, across) => ({ x: x + along * sin + across * cos, y: y + along * cos - across * sin })
}
const box = (at: Along, from: number, to: number, left: number, right: number): XY[] => [at(from, left), at(to, left), at(to, right), at(from, right)]

// ---------------------------------------------------------------- taxiways

/** The outline of a line drawn this wide. At a corner the inner side goes through the corner itself: every part of the
 * outline then turns the same way round, and the nonzero rule leaves no holes. */
export function strip(line: readonly XY[], widthM: number): XY[] {
  const points = line.filter((p, i) => i === 0 || p.x !== line[i - 1]!.x || p.y !== line[i - 1]!.y), half = widthM / 2
  // To the left of each piece.
  const beside = points.slice(1).map((p, i): XY => {
    const dx = p.x - points[i]!.x, dy = p.y - points[i]!.y, d = Math.hypot(dx, dy)
    return { x: -dy / d * half, y: dx / d * half }
  })
  if (beside.length === 0) return []
  const left: XY[] = [], right: XY[] = []
  points.forEach((p, i) => {
    const before = beside[i - 1] ?? beside[i]!, after = beside[i] ?? before, turnsLeft = before.x * after.y - before.y * after.x > 0
    for (const [side, sign] of [[left, 1], [right, -1]] as const) {
      const move = ({ x, y }: XY, by: number = sign): XY => ({ x: p.x + x * by, y: p.y + y * by }), dot = (before.x * after.x + before.y * after.y) / half ** 2
      if (dot > 0.9999) side.push(move(after))
      else if (turnsLeft === (sign === 1)) side.push(move(before), p, move(after))
      // A corner sharper than a right angle is cut off, any other is brought to a point.
      else if (dot < -0.1) side.push(move(before), move(after))
      else side.push(move({ x: before.x + after.x, y: before.y + after.y }, sign / (1 + dot)))
    }
  })
  // Round ends, so that two lines that meet at an angle leave no notch.
  const cap = ({ x: px, y: py }: XY, { x, y }: XY): XY[] => [1, 2, 3, 4, 5].map((i) => {
    const cos = Math.cos(i * Math.PI / 6), sin = Math.sin(i * Math.PI / 6)
    return { x: px + x * cos + y * sin, y: py + y * cos - x * sin }
  })
  const last = beside.at(-1)!, first = beside[0]!
  return [...left, ...cap(points.at(-1)!, last), ...right.reverse(), ...cap(points[0]!, { x: -first.x, y: -first.y })]
}

// ---------------------------------------------------------------- runway markings

// Three wide and five high, from the top. Read by a pilot who is landing.
const GLYPHS: Record<string, string> = {
  0: '###|#.#|#.#|#.#|###', 1: '.#.|.#.|.#.|.#.|.#.', 2: '###|..#|###|#..|###', 3: '###|..#|###|..#|###', 4: '#.#|#.#|###|..#|..#',
  5: '###|#..|###|..#|###', 6: '###|#..|###|#.#|###', 7: '###|..#|..#|..#|..#', 8: '###|#.#|###|#.#|###', 9: '###|#.#|###|..#|###',
  L: '#..|#..|#..|#..|###', C: '###|#..|#..|#..|###', R: '###|#.#|##.|#.#|#.#',
}
const CELL = { wideM: 2, longM: 3.6 }  // so a sign is 6 m wide and 18 m long

function markings(at: Along, name: string, widthM: number): XY[][] {
  const rings: XY[][] = [], stripes = widthM < 21 ? 2 : widthM < 27 ? 3 : widthM < 38 ? 4 : widthM < 53 ? 6 : 8 // on each side, by the runway's width
  for (const side of [-1, 1]) {
    for (let i = 0; i < stripes; i++) rings.push(box(at, 6, 51.7, side * (1.75 + i * 3.5), side * (3.5 + i * 3.5)))
    const inner = Math.min(11, widthM * 0.22)
    rings.push(box(at, 311, 356.7, side * inner, side * (inner + Math.min(9, widthM * 0.18)))) // where to aim
  }
  // The letter comes first, the number beyond it.
  const letters = /[LCR]$/.exec(name)?.[0] ?? '', number = name.slice(0, name.length - letters.length)
  let along = 64
  for (const word of [letters, number]) {
    if (word === '') continue
    ;[...word].forEach((sign, i) => {
      const left = (i - (word.length - 1) / 2) * 9 - 3
      ;(GLYPHS[sign] ?? '').split('|').forEach((row, down) => {
        // A row in one piece where it can be, so that no seam shows.
        for (const { 0: run, index } of row.matchAll(/#+/g)) {
          const top = along + (5 - down) * CELL.longM
          rings.push(box(at, top - CELL.longM, top, left + index * CELL.wideM, left + (index + run.length) * CELL.wideM))
        }
      })
    })
    along += 24
  }
  return rings
}

// ---------------------------------------------------------------- lights

export interface LightGroup { kind: 'light-edge' | 'light-centre' | 'light-threshold' | 'light-approach' | 'light-taxiway'; name: string; lights: { at: XY; heightM: number; sizePx: number }[] }

export function airportLights(pack: AirportPack): LightGroup[] {
  const groups: LightGroup[] = []
  for (const end of pack.runwayEnds) {
    const at = fromEnd(pack, end), half = end.lengthM / 2, side = pack.geometry.runways.find((r) => r.ref === end.runway)!.widthM / 2
    const group = (kind: LightGroup['kind'], heightM: number): ((along: number, across: number, sizePx: number) => void) => {
      const lights: LightGroup['lights'] = []
      groups.push({ kind, name: end.name, lights })
      return (along, across, sizePx) => { lights.push({ at: at(along, across), heightM, sizePx }) }
    }
    // Each end lights its own half of the runway, so the two ends together cover it once.
    const edge = group('light-edge', 1.2), centre = group('light-centre', 0.6), threshold = group('light-threshold', 1.2), approach = group('light-approach', 2)
    for (let s = 0; s <= half; s += 60) for (const across of [-side - 1.5, side + 1.5]) edge(s, across, 4)
    for (let s = 8; s <= half; s += 15) centre(s, 0, 3)
    const gaps = Math.round(side * 2 / 4)
    for (let i = 0; i <= gaps; i++) threshold(-2, -side + i * side * 2 / gaps, 4.5)
    for (let s = 60; s <= 900; s += 30) for (const across of [-6, -3, 0, 3, 6]) approach(-s, across, s < 330 ? 4 : 3.5)
    for (let across = -15; across <= 15; across += 3) approach(-300, across, 4)
  }
  const { toXY } = createField(pack.center)
  for (const { ref = '', coords } of pack.geometry.taxiways) {
    groups.push({ kind: 'light-taxiway', name: ref, lights: every(coords.map((p) => toXY(latLon(p))), 30).map((at) => ({ at, heightM: 0.8, sizePx: 2.6 })) })
  }
  return groups
}

/** Points on a line at equal steps, from its start. */
function every(line: XY[], stepM: number): XY[] {
  const points: XY[] = []
  let next = 0                         // how far into this piece the next point is
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, d = Math.hypot(b.x - a.x, b.y - a.y)
    for (; next < d; next += stepM) points.push({ x: a.x + (b.x - a.x) * next / d, y: a.y + (b.y - a.y) * next / d })
    next -= d
  }
  return points
}

/** Where the light that runs in to the threshold is, 900 to 330 m out, twice a second. */
export const runningM = (realNow: number): number => 900 - 30 * Math.floor((realNow % 500) / 500 * 20)
