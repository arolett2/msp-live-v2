// Builds a jet airliner or business jet from its published dimensions. Proportions are approximate (public figures and
// photos, no drawings) and details are simplified.
import type { Vec3 } from '@msp-live/model'
import { BELLY, DARK, DOOR, FRAME, Mesh, STRUT, WHITE, box, fin, lerp, loft, nacelle, strut, surface, tan, wheel, wings } from './parts.ts'
import type { Colour, Section } from './parts.ts'
import type { Shape } from './shapes.ts'

// Metres. Stations (doors, windows, wing, engines, tail, gear) are measured from the tip of the nose.
export interface Airliner {
  length: number; span: number         // the wing is drawn so that its tips, winglets included, are this far apart
  width: number; height: number        // of the fuselage
  belly: number                        // its underside above the ground
  nose: keyof typeof NOSES; noseLength: number; tailLength: number; tailUp: number
  hump?: { to: number; height: number }
  wing: { /* z: above the belly */ lead: number; root: number; tip: number; sweep: number; dihedral: number; z: number; tipStyle?: TipStyle; tipHeight?: number }
  engines: { x: number[]; diameter: number; length: number; clear: number; forward: number; flat?: number; inTail?: boolean } // under the wing
    | { station: number; diameter: number; length: number; z: number; gap: number } // on the rear fuselage
  tail: { lead: number; height: number; root: number; tip: number; sweep: number; dorsal?: number; statusFrom?: number
    plane: { lead: number; z?: number } | 'on top'; planeSpan: number; planeRoot: number; planeTip: number; planeSweep: number; planeDihedral?: number }
  gear: { main: number; nose: number; track: number; wheels?: 2 | 4; mainR: number; mainWidth: number; noseR: number; noseWidth: number; body?: [x: number, station: number, wheels: 2 | 4][] }
  doors: [station: number, width: number, height: number][]
  windows: { from: number; to: number; pitch: number; width: number; height: number }
}
export type TipStyle = 'sharklet' | 'blended' | 'ejet' | 'split' | 'canted' | 'fence'

// Nose profiles: fraction along the nose from its tip, radius factor, drop of the centre as a fraction of the radius.
const NOSES = {
  airbus: [[0, 0.05, -0.36], [0.05, 0.4, -0.31], [0.16, 0.64, -0.23], [0.33, 0.81, -0.14], [0.55, 0.93, -0.06], [0.78, 0.985, -0.015], [1, 1, 0]],
  boeing: [[0, 0.04, -0.42], [0.07, 0.34, -0.36], [0.2, 0.58, -0.27], [0.4, 0.79, -0.15], [0.64, 0.93, -0.06], [0.85, 0.985, -0.015], [1, 1, 0]],
  a220: [[0, 0.05, -0.34], [0.06, 0.38, -0.3], [0.18, 0.62, -0.22], [0.36, 0.8, -0.13], [0.6, 0.93, -0.05], [0.82, 0.985, -0.01], [1, 1, 0]],
  crj: [[0, 0.04, -0.3], [0.08, 0.3, -0.27], [0.24, 0.56, -0.19], [0.45, 0.77, -0.1], [0.7, 0.93, -0.03], [1, 1, 0]],
  ejet: [[0, 0.06, -0.3], [0.06, 0.44, -0.25], [0.18, 0.68, -0.16], [0.38, 0.85, -0.08], [0.65, 0.96, -0.02], [1, 1, 0]],
  wide: [[0, 0.05, -0.3], [0.06, 0.42, -0.26], [0.18, 0.66, -0.18], [0.36, 0.83, -0.1], [0.6, 0.95, -0.03], [1, 1, 0]],
} satisfies Record<string, [number, number, number][]>

// The blades at a wing tip with chord `c`, relative to the tip's leading edge; x is outwards.
interface Blade { from: Vec3; fromChord: number; to: Vec3; toChord: number; thick: number }
function tipBlades(style: TipStyle | undefined, c: number, h: number): Blade[] {
  switch (style) {
    case undefined: return []
    case 'sharklet': case 'blended': case 'ejet': return [
      { from: [0, 0, 0], fromChord: c, to: [0.18, -c * 0.15, h * 0.28], toChord: c * 0.8, thick: 0.1 },
      { from: [0.18, -c * 0.15, h * 0.28], fromChord: c * 0.8, to: [0.32, -c * (style === 'ejet' ? 0.75 : 0.55), h], toChord: c * (style === 'blended' ? 0.42 : 0.32), thick: 0.09 }]
    case 'split': return [
      { from: [0, 0, 0], fromChord: c, to: [0.15, -c * 0.15, h * 0.25], toChord: c * 0.8, thick: 0.1 },
      { from: [0.15, -c * 0.15, h * 0.25], fromChord: c * 0.8, to: [0.3, -c * 0.7, h], toChord: c * 0.3, thick: 0.09 },
      { from: [0, -c * 0.05, 0], fromChord: c * 0.6, to: [0.25, -c * 0.5, -h * 0.35], toChord: c * 0.25, thick: 0.09 }]
    case 'canted': return [{ from: [0, 0, 0], fromChord: c, to: [h * 0.55, -c * 0.6, h * 0.8], toChord: c * 0.4, thick: 0.1 }]
    case 'fence': return [
      { from: [0, -c * 0.1, 0], fromChord: c * 0.8, to: [0.05, -c * 0.45, 0.8], toChord: c * 0.3, thick: 0.06 },
      { from: [0, -c * 0.1, 0], fromChord: c * 0.6, to: [0.05, -c * 0.35, -0.6], toChord: c * 0.25, thick: 0.06 }]
  }
}
const reach = (blades: Blade[]): number => Math.max(0, ...blades.flatMap((b) => [b.from[0] + (b.thick * b.fromChord) / 2, b.to[0] + (b.thick * b.toChord) / 2]))

export function airliner(plan: Airliner): Shape {
  const body = new Mesh(), status = new Mesh(), gear = new Mesh()
  const { length, span, belly, noseLength, tailLength } = plan, rx = plan.width / 2, rz = plan.height / 2, zc = belly + rz
  const yOf = (station: number) => length / 2 - station

  // The fuselage: nose, constant section, and a tail cone sweeping up.
  const nose = NOSES[plan.nose]
  const sections: Section[] = nose.map(([f, k, drop]) => ({ y: yOf(f * noseLength), z: zc + drop * rz, rx: rx * k, rz: rz * k }))
  for (const [f, k] of [[0, 1], [0.3, 0.88], [0.6, 0.62], [0.85, 0.36], [1, 0.14]] as const)
    sections.push({ y: -length / 2 + tailLength * (1 - f), z: zc + plan.tailUp * rz * f + (1 - k) * rz * 0.1, rx: rx * k, rz: rz * (k * 0.86 + 0.14 * (1 - f)) })
  loft(body, sections, { n: 24 })
  loft(body, sections.filter((q) => Math.abs(q.rx - rx) < 1e-6), { n: 24, colour: BELLY, from: Math.PI * 1.22, to: Math.PI * 1.78, scale: 1.005, caps: false })
  if (plan.hump) { // the 747's upper deck
    const { to, height: h } = plan.hump, front = yOf(noseLength * 0.55), back = yOf(to)
    loft(body, [{ y: front, z: zc + rz * 0.35, rx: rx * 0.5, rz: rz * 0.5 }, { y: front - 4, z: zc + rz * 0.35 + h * 0.6, rx: rx * 0.62, rz: rz * 0.62 },
      { y: back + 4, z: zc + rz * 0.4 + h * 0.62, rx: rx * 0.64, rz: rz * 0.62 }, { y: back - 3, z: zc + rz * 0.5, rx: rx * 0.4, rz: rz * 0.35 }], { n: 18 })
  }

  // The cross-section at any y.
  const sectionAt = (y: number): Section => {
    for (let i = 1; i < sections.length; i++) {
      const a = sections[i - 1]!, b = sections[i]!
      if (y > a.y || y < b.y || a.y === b.y) continue
      const u = (a.y - y) / (a.y - b.y)
      return { y, z: lerp(a.z, b.z, u), rx: lerp(a.rx, b.rx, u), rz: lerp(a.rz, b.rz, u) }
    }
    return { y, z: zc, rx, rz }
  }
  // Windscreen, and the cockpit's side windows behind it; the crown above stays painted.
  const noseAt = (f: number) => sectionAt(yOf(f * noseLength))
  loft(body, [noseAt(0.2), noseAt(0.28), noseAt(0.36)], { n: 24, colour: DARK, from: Math.PI * 0.27, to: Math.PI * 0.73, scale: 1.014, caps: false })
  for (const [from, to] of [[0.17, 0.3], [0.7, 0.83]] as const)
    loft(body, [noseAt(0.34), noseAt(0.49), noseAt(0.62)], { n: 48, colour: DARK, from: Math.PI * from, to: Math.PI * to, scale: 1.012, caps: false })

  // Cabin windows on both sides, none where a door is.
  const windowAngle = 0.14 * Math.PI, windowX = rx * Math.cos(windowAngle) * 1.012, windowZ = zc + rz * Math.sin(windowAngle), { windows } = plan
  for (let s = windows.from; s <= windows.to; s += windows.pitch) {
    if (plan.doors.some(([station, width]) => Math.abs(station - s) < width / 2 + windows.width * 0.7)) continue
    const y = yOf(s), w = windows.width / 2, h = windows.height / 2
    for (const side of [1, -1]) {
      const x = side * windowX
      body.quad([x, y + w, windowZ - h], [x, y - w, windowZ - h], [x, y - w, windowZ + h], [x, y + w, windowZ + h], DARK, [0, y, windowZ])
    }
  }
  // A door is a panel curved to the fuselage: strips that follow the local cross-section, 1 to 2 cm proud of the skin. A
  // flat panel at the cabin's full width stood out from the curve, more so on the tapering nose, and read as an open door.
  // Its height is kept inside the section, so near the nose it bends in with the skin.
  const panel = (y: number, w: number, h: number, z: number, colour: Colour, side: number, proud: number): void => {
    const front = sectionAt(y + w / 2), back = sectionAt(y - w / 2), strips = 6
    const point = (q: Section, height: number): Vec3 => {
      const at = Math.max(q.z - 0.9 * q.rz, Math.min(q.z + 0.9 * q.rz, height))
      return [side * (q.rx * Math.sqrt(1 - ((at - q.z) / q.rz) ** 2) + proud), q.y, at]
    }
    for (let i = 0; i < strips; i++) {
      const low = z - h / 2 + (h * i) / strips, high = z - h / 2 + (h * (i + 1)) / strips
      body.quad(point(front, low), point(back, low), point(back, high), point(front, high), colour, [0, y, (low + high) / 2])
    }
  }
  for (const [station, w, h] of plan.doors) for (const side of [1, -1]) {
    const y = yOf(station), z = windowZ - (h > 1.5 ? h * 0.32 : 0.05)
    panel(y, w + 0.12, h + 0.12, z, FRAME, side, 0.01)
    panel(y, w, h, z, DOOR, side, 0.02)
  }

  // Wings. A published span counts the winglets, so the wing itself ends that much earlier.
  const { wing } = plan, wingY = yOf(wing.lead), wingZ = belly + wing.z, x0 = rx * 0.85
  const blades = tipBlades(wing.tipStyle, wing.tip, wing.tipHeight ?? 2), half = span / 2 - reach(blades)
  const tip = wings(body, { y: wingY, z: wingZ, half, root: wing.root, tip: wing.tip, sweep: wing.sweep, dihedral: wing.dihedral, thick: 0.13, x0 })
  const undersideAt = (x: number) => wingZ + tan(wing.dihedral) * (Math.abs(x) - x0), leadAt = (x: number) => wingY - tan(wing.sweep) * (Math.abs(x) - x0)
  const chordAt = (x: number) => lerp(wing.root, wing.tip, (Math.abs(x) - x0) / (half - x0))
  for (const side of [1, -1]) for (const b of blades) {
    const at = ([x, y, z]: Vec3): Vec3 => [side * (tip[0] + x), tip[1] + y, tip[2] + z]
    surface(body, at(b.from), b.fromChord, at(b.to), b.toChord, b.thick, [side, 0, 0])
  }
  // The fairing between wing and body.
  loft(body, [{ y: wingY + 0.6, z: wingZ - 0.05, rx: rx * 0.6, rz: 0.35 }, { y: wingY - wing.root * 0.3, z: wingZ - 0.12, rx: rx * 0.95, rz: 0.55 },
    { y: wingY - wing.root * 0.85, z: wingZ - 0.1, rx: rx * 0.9, rz: 0.5 }, { y: wingY - wing.root * 1.15, z: wingZ, rx: rx * 0.4, rz: 0.25 }], { colour: BELLY })

  // Fin, then engines, one of which may sit at its foot.
  const { tail, engines } = plan, r = engines.diameter / 2, finY = yOf(tail.lead)
  const finZ = zc + rz * 0.82 + ((sections.find((q) => q.y <= finY)?.z ?? zc) - zc) * 0.6
  if ('station' in engines) {
    const front = yOf(engines.station), z = zc + rz * engines.z, x = rx + r + engines.gap, y = front - engines.length * 0.3
    for (const side of [1, -1]) {
      nacelle(body, side * x, front, z, engines.length, r)
      surface(body, [side * rx * 0.6, y, z], engines.length * 0.5, [side * (x - r * 0.5), y, z], engines.length * 0.5, 0.18, [0, 0, 1])
    }
  } else {
    const flat = engines.flat ?? 0, z = engines.clear + r * (1 - flat) - flat * r * 0.5, top = z + r * (1 - flat * 0.5) - 0.05
    for (const out of engines.x) for (const x of [out, -out]) {
      const front = leadAt(x) + engines.forward
      nacelle(body, x, front, z, engines.length, r, { flat })
      surface(body, [x, front - engines.length * 0.18, top], engines.length * 0.75, [x, leadAt(x) - 0.2, undersideAt(x) + 0.05], chordAt(x) * 0.8, 0.14, [1, 0, 0]) // pylon
    }
    if (engines.inTail) nacelle(body, 0, finY + engines.length * 0.55, finZ + r * 0.55, engines.length * 0.95, r * 0.95)
  }
  const finTop = fin(body, status, { y: finY, z: finZ, h: tail.height, root: tail.root, tip: tail.tip, sweep: tail.sweep, statusFrom: tail.statusFrom ?? 0.42 })
  if (tail.dorsal) surface(body, [0, finY + tail.dorsal, finZ - 0.1], tail.dorsal + tail.root * 0.3, [0, finY - tan(tail.sweep) * tail.height * 0.28, finZ + tail.height * 0.28], tail.root * 0.4, 0.1, [1, 0, 0], WHITE)
  const plane = { half: tail.planeSpan / 2, root: tail.planeRoot, tip: tail.planeTip, sweep: tail.planeSweep, thick: 0.1 }
  if (tail.plane === 'on top') wings(body, { ...plane, y: finTop[1] + tail.planeRoot * 0.15, z: finTop[2] - 0.05, dihedral: tail.planeDihedral ?? -2, x0: 0 })
  else wings(body, { ...plane, y: yOf(tail.plane.lead), z: zc + rz * (tail.plane.z ?? 0.15) + plan.tailUp * rz * 0.5, dihedral: tail.planeDihedral ?? 6, x0: rx * 0.25 })

  // Landing gear: main legs from the wing or the body, and a nose leg.
  const { gear: g } = plan, mainY = yOf(g.main), noseY = yOf(g.nose), R = g.mainR
  const wheels: Shape['wheels'] = []
  for (const [x, station, count] of [[g.track / 2, g.main, g.wheels ?? 2], [-g.track / 2, g.main, g.wheels ?? 2], ...(g.body ?? [])] as const) {
    const y = yOf(station)
    strut(gear, x, y, R, Math.abs(x) > rx * 0.9 ? undersideAt(x) - 0.15 : belly + 0.3, Math.max(0.09, R * 0.2))
    if (count === 4) box(gear, [x, y, R], [0.18, R * 3.4, 0.16], STRUT) // the beam between two axles
    for (const axle of count === 4 ? [y + R * 1.25, y - R * 1.25] : [y]) for (const side of [-1, 1]) wheel(gear, [x + (side * (g.mainWidth + 0.12)) / 2, axle, R], R, g.mainWidth)
    wheels.push({ at: [x, y, 0], main: true })
  }
  strut(gear, 0, noseY, g.noseR, belly + rz * 0.15, Math.max(0.07, g.noseR * 0.22))
  for (const side of [1, -1]) wheel(gear, [side * (g.noseWidth / 2 + 0.06), noseY, g.noseR], g.noseR, g.noseWidth)
  wheels.push({ at: [0, noseY, 0], main: false })

  const wingLight = (side: number): Vec3 => [side * tip[0], tip[1] - wing.tip * 0.4, tip[2] + 0.05]
  return {
    length, span, body, status, gear, wheels,
    lights: { leftWing: wingLight(-1), rightWing: wingLight(1), tail: [0, -length / 2 + 0.1, sections.at(-1)!.z],
      beacon: [0, mainY + 2, zc + rz + (plan.hump ? plan.hump.height * 0.6 : 0) + 0.05], landing: [0, noseY + 0.6, g.noseR * 2 + 0.4] },
  }
}
