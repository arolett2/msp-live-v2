// Paints the picture of a detailed airliner: what is too small for triangles, or would flicker as triangles from far
// away. A neutral scheme of nobody's: white above, grey below, one thin line.
import { lerp } from './parts.ts'
import type { Colour } from './parts.ts'
import { fromFront, fromSide, rim } from './fuselage.ts'
import type { Body, Patch } from './fuselage.ts'
import type { Airframe } from './airframe.ts'
import { Picture } from './picture.ts'
import type { Finish, Vec2 } from './skin.ts'

export const WIDE = 4096, HIGH = 1024
// Pixels. The body fills the whole width, from the crown at the top to the keel; left and right share it.
const BODY = 512
interface Region { x: number; y: number; wide: number; high: number }
const UPPER: Region = { x: 0, y: 520, wide: 2048, high: 240 }, LOWER: Region = { x: 0, y: 776, wide: 2048, high: 240 }
const PLANE: Region = { x: 2112, y: 520, wide: 640, high: 240 }, FIN: Region = { x: 2112, y: 776, wide: 640, high: 240 }, COWL: Region = { x: 2816, y: 520, wide: 640, high: 240 }
const CELL = 64, SWATCHES = { x: 3520, y: 520 }

const inPicture = ([x, y]: Vec2): Vec2 => [x / WIDE, y / HIGH]
const place = ({ x, y, wide, high }: Region, along: number, across: number): Vec2 => [x + along * wide, y + 4 + across * (high - 8)]
export const uvOf = {
  body: (length: number) => (station: number, turn: number): Vec2 => inPicture([(station / length) * WIDE, 2 + turn * (BODY - 4)]),
  wing: (along: number, share: number, side: 'upper' | 'lower'): Vec2 => inPicture(place(side === 'upper' ? UPPER : LOWER, along, share)),
  plane: (along: number, share: number): Vec2 => inPicture(place(PLANE, along, share)),
  fin: (along: number, share: number): Vec2 => inPicture(place(FIN, along, share)),
  cowl: (along: number, turn: number): Vec2 => inPicture(place(COWL, along, turn)),
}

// Gloss and metal of the finishes that have a colour of their own.
const GLOSS = { paint: [0.24, 0], satin: [0.45, 0], metal: [0.27, 0.35], rubber: [0.85, 0], glass: [0.07, 0], hot: [0.42, 0.45] } as const
const swatch = (kind: keyof typeof GLOSS): Vec2 => inPicture([SWATCHES.x + (Object.keys(GLOSS).indexOf(kind) + 0.5) * CELL, SWATCHES.y + CELL / 2])
const finish = (kind: keyof typeof GLOSS, colour: Colour, mirror?: Finish['mirror']): Finish => ({ colour, swatch: swatch(kind), ...(mirror ? { mirror } : {}) })
const PLAIN: Colour = [1, 1, 1]        // the picture has the colour
const WHITE: Colour = [0.88, 0.89, 0.9], GREY: Colour = [0.47, 0.49, 0.51], SLATE: Colour = [0.1, 0.14, 0.2]
export const LOOKS = {
  pictured: finish('paint', PLAIN), white: finish('paint', WHITE), grey: finish('satin', GREY),
  metal: finish('metal', [0.66, 0.68, 0.7], { ground: 0.5, sky: 1.2 }), steel: finish('metal', [0.42, 0.44, 0.46], { ground: 0.6, sky: 1.15 }), chrome: finish('metal', [0.75, 0.77, 0.8], { ground: 0.4, sky: 1.2 }),
  glass: finish('glass', [0.022, 0.03, 0.04], { ground: 0.5, sky: 1.7 }), rubber: finish('rubber', [0.02, 0.02, 0.022]), dark: finish('rubber', [0.018, 0.019, 0.021]), duct: finish('satin', [0.2, 0.21, 0.22]),
  blade: finish('satin', [0.1, 0.105, 0.115], { ground: 0.8, sky: 1.5 }), hot: finish('hot', [0.32, 0.305, 0.29], { ground: 0.6, sky: 1.3 }), strut: finish('satin', [0.6, 0.62, 0.64]),
  red: finish('glass', [0.5, 0.02, 0.02]), lamp: finish('glass', [0.8, 0.8, 0.76]),
}

const LINE: Colour = [0.2, 0.21, 0.22], GAP: Colour = [0.07, 0.075, 0.08]
// The same uneven numbers each time.
const uneven = (i: number): number => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v) }

export function paintLivery(plan: Omit<Airframe, 'fin' | 'plane'>, body: Body, alongWing: (x: number) => number): Picture {
  const picture = new Picture(WIDE, HIGH)
  picture.box(0, 0, WIDE, HIGH, { colour: PLAIN, rough: 0.45, metal: 0 })
  paintBody(picture, plan, body)
  paintWing(picture, plan, alongWing)
  paintTail(picture, plan.wing.plain ? WHITE : GREY)
  paintCowl(picture)
  Object.values(GLOSS).forEach(([rough, metal], i) => picture.box(SWATCHES.x + i * CELL, SWATCHES.y, CELL, CELL, { colour: PLAIN, rough, metal }))
  return picture
}

function paintBody(picture: Picture, { glass, windows, upperWindows, doors, body: { height, nose, tail } }: Omit<Airframe, 'fin' | 'plane'>, body: Body): void {
  const { length } = body, scale = height / 4.14, tailLong = tail.at(-1)![0], noseLong = Math.min(nose.at(-1)![0], 1.5 * height), at = ([station, turn]: [number, number]): Vec2 => [(station / length) * WIDE, 2 + turn * (BODY - 4)], perMetre = WIDE / length
  const box = (station: number, z: number, wide: number, high: number): Patch => fromSide(body, [[station - wide / 2, z - high / 2], [station + wide / 2, z - high / 2], [station + wide / 2, z + high / 2], [station - wide / 2, z + high / 2]])
  const outline = (patch: Patch, metres: number, opacity: number): void => { const edge = rim(patch).map(at); picture.line([...edge, edge[0]!], metres * perMetre, { colour: LINE, opacity }) }
  picture.box(0, 0, WIDE, BODY, { colour: WHITE, rough: 0.24 })

  // Grey below a line that climbs with the tail and leaves under the nose, and the thin line above it.
  const edgeAt = (s: number): number => scale * (-1.02 + 1.97 * Math.max(0, (s - length + tailLong) / tailLong) ** 2 - 1.1 * Math.max(0, 1 - s / noseLong / 0.89) ** 2)
  const along = Array.from({ length: 241 }, (_, i) => (i / 240) * length)
  const size = (s: number): number => Math.min(1, (body.crownAt(s) - body.at(s, 1)[2]) / height) * scale // everything narrows with the body
  const under = (raise: number): Vec2[] => along.map((s) => at([s, body.turnAt(s, body.middle + edgeAt(s) + raise * size(s))]))
  picture.fill([...under(0), [WIDE, BODY], [0, BODY]], { colour: GREY, rough: 0.38 })
  picture.fill([...under(0.17), ...under(0.07).reverse()], { colour: SLATE })

  // Where the sheets of the skin meet, and sheets that are not quite alike.
  const joints = [noseLong * 0.16, noseLong * 0.32, ...Array.from({ length: Math.floor((length - noseLong - 1.8) / 3.2) }, (_, i) => noseLong * 0.95 + i * 3.2)]
  joints.forEach((s, i) => {
    const next = joints[i + 1] ?? length
    for (const [k, from, to] of [[0, 0, 0.2], [1, 0.2, 0.62], [2, 0.62, 1]] as const) {
      const shade = uneven(i * 3 + k)
      picture.box(at([s, 0])[0], from * BODY, (next - s) * perMetre, (to - from) * BODY, { colour: shade > 0.5 ? PLAIN : [0.3, 0.3, 0.31], opacity: 0.05 * Math.abs(shade - 0.5) * 2, rough: 0.22 + 0.06 * shade })
    }
    picture.box(at([s, 0])[0], 0, 1.6, BODY, { colour: LINE, opacity: i ? 0.22 : 0.5 })
  })
  for (const turn of [0.2, 0.62, 0.8]) picture.box(at([noseLong * 0.95, 0])[0], turn * BODY, (length - noseLong - tailLong * 0.6) * perMetre, 1.4, { colour: LINE, opacity: 0.16 })

  // Doors: a line round them, a sill of bare metal, a small window and a handle.
  for (const { station: middle, z, wide, high, exit } of doors) {
    const station = exit ? windows.from + Math.round((middle - windows.from) / windows.pitch) * windows.pitch : middle // the hatch has a cabin window in it
    picture.fill(rim(box(station, z, wide, high)).map(at), { colour: PLAIN, opacity: 0.12 })
    outline(box(station, z, wide, high), 0.035, 0.85)
    if (exit) continue
    picture.fill(rim(box(station, z - high / 2 - 0.03, wide, 0.05)).map(at), { colour: [0.5, 0.51, 0.53], rough: 0.3, metal: 0.4 })
    picture.fill(rim(box(station, z + high * 0.2, 0.14, 0.2)).map(at), { colour: [0.02, 0.025, 0.03], rough: 0.1 })
    picture.fill(rim(box(station + wide * 0.22, z - 0.05, 0.2, 0.06)).map(at), { colour: LINE, opacity: 0.8 })
  }

  // Cabin windows: a pane in a light frame. Some have their blind down.
  for (const row of [windows, ...(upperWindows ? [upperWindows] : [])]) for (let i = 0, s = row.from; s <= row.to; s = row.from + ++i * row.pitch) {
    if (doors.some(({ station, z, wide, exit }) => !exit && Math.abs(z - row.z) < 1 && Math.abs(station - s) < wide / 2 + row.wide)) continue
    const oval = (grow: number): Vec2[] => Array.from({ length: 20 }, (_, k) => {
      const a = (k / 20) * 2 * Math.PI, bent = (v: number): number => Math.sign(v) * Math.sqrt(Math.abs(v)), z = body.middle + row.z + bent(Math.sin(a)) * (row.high / 2 + grow)
      const station = s + bent(Math.cos(a)) * (row.wide / 2 + grow)
      return at([station, body.turnAt(station, z)])
    })
    picture.fill(oval(0.035), { colour: [0.5, 0.52, 0.54], rough: 0.4 })
    picture.fill(oval(0), uneven(i * 7.3) > 0.88 ? { colour: [0.5, 0.5, 0.49], rough: 0.2 } : { colour: [0.018, 0.024, 0.032], rough: 0.1 })
  }

  // The cockpit: seals first, so that none lies over the pane beside it.
  const panes = [fromFront(body, glass.front), ...glass.side.map((corners) => fromSide(body, corners))]
  if (glass.mask) for (const pane of panes) { const edge = rim(pane).map(at); picture.line([...edge, edge[0]!], 0.42 * perMetre, { colour: [0.03, 0.033, 0.038], rough: 0.2 }) }
  for (const pane of panes) { const edge = rim(pane).map(at); picture.fill(edge, { colour: GAP, rough: 0.6 }); picture.line([...edge, edge[0]!], 0.075 * perMetre, { colour: GAP, rough: 0.6 }) }
  for (const pane of panes) picture.fill(rim(pane).map(at), { colour: [0.022, 0.03, 0.04], rough: 0.08 })
}

function paintWing(picture: Picture, { wing }: Pick<Airframe, 'wing'>, alongWing: (x: number) => number): void {
  const outboard = alongWing(wing.half) // where the winglet begins to rise
  for (const [region, side] of [[UPPER, 'upper'], [LOWER, 'lower']] as const) {
    const at = (along: number, share: number): Vec2 => place(region, along, share)
    const stretch = (from: number, to: number, front: number, back: number, colour: Colour, opacity = 1, rough = 0.42): void => picture.fill([at(from, front), at(to, front), at(to, back), at(from, back)], { colour, opacity, rough })
    const line = (points: [number, number][], width: number, opacity: number, colour = LINE): void => picture.line(points.map(([a, s]) => at(a, s)), width, { colour, opacity })
    stretch(0, 1, -0.02, 1.02, wing.plain ? WHITE : GREY)
    if (side === 'upper' && !wing.plain) stretch(0, outboard, 0.16, 0.6, [0.4, 0.42, 0.44]) // the box between the spars is darker
    stretch(outboard * 1.002, 1, -0.02, 1.02, WHITE, 1, 0.3)
    // Slats of bare metal, in five pieces; the engine hangs between the first two.
    const slat = wing.plain ? 0 : side === 'upper' ? 0.14 : 0.06, x = (metres: number): number => alongWing(metres)
    if (!wing.plain) picture.fill([at(0, -0.02), at(outboard, -0.02), at(outboard, slat), at(0, slat)], { colour: [0.72, 0.74, 0.76], rough: 0.3, metal: 0.12 })
    if (!wing.plain) line([[0, slat], [outboard, slat]], 1.6, 0.75, GAP)
    const { flaps, aileron } = wing
    for (const at of flaps.slats) line([[x(at), 0], [x(at), slat]], 2, 0.7, GAP)
    // Flaps and the aileron, with the gaps that a parked wing shows as dark lines.
    const [first, last] = [x(flaps.from), x(flaps.to)], hinge = side === 'upper' ? 0.76 : 0.68
    if (!wing.plain) stretch(first, last, hinge, 1.02, [0.5, 0.52, 0.54])
    line([[first, hinge], [last, hinge]], 2.4, 0.9, GAP); line([[x(flaps.split), hinge], [x(flaps.split), 1]], 2.4, 0.85, GAP); line([[last, hinge], [last, 1]], 2.4, 0.85, GAP)
    line([[x(aileron.from), 0.75], [x(aileron.to), 0.75], [x(aileron.to), 1]], 2.4, 0.85, GAP); line([[x(aileron.from), 0.75], [x(aileron.from), 1]], 2.4, 0.85, GAP)
    if (side === 'upper') {
      line([[first, 0.58], [last, 0.58]], 1.4, 0.45)
      for (let i = 0; i <= 5; i++) { const at = lerp(first, last, 0.12 + i * 0.176); line([[at, 0.58], [at, hinge]], 1.6, 0.6) }
      line([[first, 0.2], [x(flaps.split), 0.2], [x(flaps.split), 0.56], [first, 0.56]], 1.6, 0.5, SLATE) // where one may walk
    } else for (let i = 0; i < 18; i++) {
      const middle = lerp(first, outboard * 0.97, (i + 0.5) / 18) // hatches of the tanks
      picture.fill(Array.from({ length: 14 }, (_, k): Vec2 => { const a = (k / 14) * 2 * Math.PI; return at(middle + Math.cos(a) * 0.012, 0.36 + Math.sin(a) * 0.055) }), { colour: LINE, opacity: 0.2 })
    }
    for (let i = 1; i < 9; i++) line([[(outboard * i) / 9, slat], [(outboard * i) / 9, hinge]], 1.2, 0.18)
  }
}

function paintTail(picture: Picture, plane: Colour): void {
  for (const [region, colour] of [[PLANE, plane], [FIN, WHITE]] as const) {
    const at = (along: number, share: number): Vec2 => place(region, along, share), wide = (a: number, b: number, front: number, back: number): Vec2[] => [at(a, front), at(b, front), at(b, back), at(a, back)]
    picture.fill(wide(0, 1, -0.02, 1.02), { colour, rough: region === FIN ? 0.3 : 0.42 })
    picture.fill(wide(0, 1, -0.02, 0.05), { colour: [0.72, 0.74, 0.76], rough: 0.3, metal: 0.12 })
    picture.line([at(0.05, 0.69), at(0.97, 0.69), at(0.97, 1)], 2.4, { colour: GAP, opacity: 0.8 }) // rudder and elevator
    for (const along of [0.33, 0.66]) picture.line([at(along, 0.05), at(along, 0.69)], 1.3, { colour: LINE, opacity: 0.2 })
  }
}
function paintCowl(picture: Picture): void {
  const at = (along: number, turn: number): Vec2 => place(COWL, along, turn), ring = (along: number, width: number, opacity: number): void => picture.line([at(along, 0), at(along, 1)], width, { colour: GAP, opacity })
  picture.box(COWL.x - 8, COWL.y, COWL.wide + 16, COWL.high, { colour: WHITE, rough: 0.3 })
  picture.box(COWL.x + COWL.wide * 0.9, COWL.y, COWL.wide * 0.1 + 8, COWL.high, { colour: [0.42, 0.44, 0.46], rough: 0.35, metal: 0.3 })
  ring(0.2, 2, 0.55); ring(0.56, 3, 0.7); ring(0.9, 1.6, 0.4)
  for (const turn of [0.02, 0.98]) picture.line([at(0.2, turn), at(0.9, turn)], 1.2, { colour: GAP, opacity: 0.6 }) // the latches, underneath
  picture.fill([at(0.3, 0.22), at(0.42, 0.22), at(0.42, 0.29), at(0.3, 0.29)], { colour: LINE, opacity: 0.15 })
}
