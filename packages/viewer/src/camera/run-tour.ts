// The Tour running: seven beats in about two minutes, each begun on time and chosen as it begins. A beat that shows a
// recording opens it first, while the last picture is still there, and does without it when it does not come.
import { Math as CesiumMath } from 'cesium'
import type { AircraftId, LatLon, Ms } from '@msp-live/model'
import { createField, latLon } from '@msp-live/model'
import type { FrameInfo } from '../scene/frame.ts'
import { isShown } from '../state/filters.ts'
import { lowerThirdWords } from '../ui/captions.ts'
import type { LowerThird } from '../ui/captions.ts'
import type { Point, ShotSubject, Waypoint } from './shots.ts'
import type { Film, Runner, StudioParts } from './studio.ts'
import { BEATS, chooseBeat, tourWords } from './tour.ts'
import type { Beat, BeatName, TourScene } from './tour.ts'

const SEC = 1000
/** How long a recording may take to come, and its aircraft to be in it. */
const COMES_WITHIN_MS = 3 * SEC
/** Half of the hero's beat: then an arrival is seen from the side. */
const FROM_SIDE_AFTER_MS = 15.75 * SEC
const BARS_OPEN_MS = 700               // before the end
const TOTAL_MS = BEATS.reduce((sum, { seconds }) => sum + seconds, 0) * SEC
const RINGS_TURN_DEG = [20, 30] as const // from where the orbit left off, and to where the pull-back ends

export function runTour(film: Film, { store, shown, motion, widget }: StudioParts): Runner {
  const { pack, map } = store.state, field = createField(pack.center), { camera } = widget.scene
  const terminal = latLon(pack.tour.terminal.at), view = pack.views[0]! // checkPack wants one
  let now: Ms = 0
  let passedMs: Ms | undefined         // of the Tour, as far as it was seen: a hidden tab draws no frames, and no beat may pass in it
  let next = 0, nextAt = 0             // the beat to come, and when, since the start
  let beat: Beat | undefined, beatAt: Ms = 0 // the one on screen, and since when, like `nextAt`
  let leaving = false                  // on the way into the dark: what is said stays true of the old picture
  let said: LowerThird | undefined
  let opening: { beat: Beat; since: Ms; open: boolean } | undefined
  let mayRecord = true                 // false: this beat's recording did not come
  let fromSide = false

  // ---------------------------------------------------------------- what is next

  const allowed: NonNullable<TourScene['allowed']> = (flight) => {
    const { ui: { filters, selected }, catalog } = store.state
    return isShown(flight, filters, catalog, selected)
  }
  const choose = (name: BeatName): Beat =>
    chooseBeat(name, { traffic: store.state.live, drawn: motion.drawn, history: mayRecord ? store.state.history : undefined, pack, now, allowed })

  function begin(): void {
    // The live aircraft have their places again only in the frame after the replay is closed.
    if (store.state.replay) return film.closeReplay()
    const chosen = choose(BEATS[next]!.name)
    if (chosen.branch !== 'recorded-arrival' && chosen.branch !== 'last-hour') return cutTo(chosen)
    const mine: NonNullable<typeof opening> = opening = { beat: chosen, since: passedMs!, open: false }
    const give = (came: boolean | undefined): void => {
      if (opening !== mine) return
      if (came) mine.open = true
      else giveUp()
    }
    film.openReplay(chosen.branch === 'last-hour' ? { at: chosen.from, rate: chosen.rate } : { at: chosen.at, rate: 1 }).then(give, () => give(false))
  }
  function giveUp(): void {
    opening = undefined
    mayRecord = false
    film.closeReplay()                 // also one that is still on its way
  }
  function whenOpen({ beat: chosen, since, open }: NonNullable<typeof opening>): void {
    if (open && !('subject' in chosen)) return cutTo(chosen)
    const flight = open && 'subject' in chosen ? store.shown?.flights.get(chosen.subject) : undefined
    if (flight && !allowed(flight)) return giveUp()
    if (flight && motion.drawn.has(flight.aircraftId)) return cutTo(chosen)
    if (passedMs! - since >= COMES_WITHIN_MS) giveUp()
  }
  function cutTo(chosen: Beat): void {
    const { name, branch } = chosen, goesOn = name === 'airspace' || name === 'return'
    opening = undefined
    mayRecord = true
    fromSide = false
    leaving = true
    aim(chosen)
    nextAt += BEATS[next++]!.seconds * SEC
    film.cut({ name, branch, close: name === 'hero' || name === 'surface' || name === 'runway', ...(goesOn ? { noDip: true } : {}) }, () => {
      leaving = false
      beat = chosen
      beatAt = passedMs!
      place(chosen)
    })
  }
  function aim(chosen: Beat): void {
    if (!('subject' in chosen)) return film.aim(undefined)
    const { subject: aircraftId, branch } = chosen, runway = store.shown?.flights.get(aircraftId)?.runway
    film.aim({ aircraftId, runway: runway?.state === 'known' ? runway.value.name : '', mayCoast: branch === 'arrival' || branch === 'recorded-arrival' })
  }

  // ---------------------------------------------------------------- the shots

  // Bound to one aircraft: the old shot must not swing round to the next one while the picture goes dark.
  const only = (id: AircraftId) => (): ShotSubject | undefined => (film.subject?.aircraftId === id ? film.who() : undefined)
  const placeOf = (id: AircraftId) => (): Point | undefined => {
    const pose = only(id)()?.pose
    return pose && { lat: pose.lat, lon: pose.lon, heightM: pose.trackingHeightM }
  }
  const onGround = (at: LatLon): Point => ({ ...at, heightM: 0 })
  /** From so far away, looking down at it. */
  const seenFrom = (at: LatLon, headingDeg: number, pitchDeg: number, rangeM: number): Waypoint => {
    const pitch = CesiumMath.toRadians(pitchDeg)
    return { at: { ...field.offset(at, headingDeg + 180, rangeM * Math.cos(pitch)), heightM: -rangeM * Math.sin(pitch) }, look: onGround(at) }
  }

  function place(chosen: Beat): void {
    const { shots } = film, headingDeg = CesiumMath.toDegrees(camera.heading)
    const orbit = (at: () => Point | undefined, rangeM: number, pitchDeg: number, degPerS: number): void => shots.orbit(at, { rangeM, pitchDeg, degPerS })
    switch (chosen.branch) {
      case 'orbit': return chosen.name === 'establishing' ? shots.orbit(() => onGround(pack.center), { rangeM: 9000, pitchDeg: -30, degPerS: 25 / 12, headingDeg: 200 })
        : orbit(() => onGround(pack.center), 12_000, -62, 18)
      case 'pull-back': return shots.flyPath(['camera', seenFrom(pack.center, headingDeg + RINGS_TURN_DEG[0], -34, 28_000), seenFrom(pack.center, headingDeg + RINGS_TURN_DEG[1], -35, 70_000)], 15.5 * SEC)
      case 'arrival': case 'recorded-arrival': case 'departure': return shots.chase(only(chosen.subject), 3.5, 0.8)
      case 'taxiing': return orbit(placeOf(chosen.subject), 140, -18, 8)
      case 'terminal': return shots.flyPath([seenFrom(terminal, 330, -28, 2600), seenFrom(terminal, 20, -35, 1500), seenFrom(terminal, 80, -42, 1100)], 31.5 * SEC)
      case 'moving': return orbit(placeOf(chosen.subject), 95, -22, 7)
      case 'parked': return orbit(placeOf(chosen.subject), 110, -24, 6)
      case 'empty': return orbit(() => onGround(terminal), 700, -32, 6)
      case 'in-use': case 'default': return downRunway(chosen.runway)
      case 'last-hour': return shots.flyPath([seenFrom(pack.center, 0, -89, 12_500)], 1)
      case 'first-view': return shots.flyPath(['camera', seenFrom(latLon(view.target), view.headingDeg, view.pitchDeg, view.rangeM)], 6 * SEC)
    }
  }
  /** As a pilot on short final sees it. */
  function downRunway(name: string): void {
    const { threshold, trueBearingDeg } = pack.runwayEnds.find((end) => end.name === name)!
    const along = (metres: number): LatLon => field.offset(latLon(threshold), trueBearingDeg, metres)
    const way = ([[1300, 170, 1400], [950, 140, 1600], [500, 95, 1800]] as const).map(([before, heightM, aim]): Waypoint => ({ at: { ...along(-before), heightM }, look: onGround(along(aim)) }))
    film.shots.flyPath(way, 14.5 * SEC)
  }

  return {
    step({ serverNow, realElapsedMs }: FrameInfo) {
      now = serverNow
      passedMs = passedMs === undefined ? 0 : passedMs + realElapsedMs
      if (passedMs >= TOTAL_MS) return film.finish('finished', '', 0) // no end card: it is back on the first view already
      if (passedMs >= TOTAL_MS - BARS_OPEN_MS) document.body.classList.remove('letterbox')
      if (opening) whenOpen(opening)
      else if (next < BEATS.length && passedMs >= nextAt && !film.cutting) begin()
      else if ((beat?.branch === 'arrival' || beat?.branch === 'recorded-arrival') && !leaving && !fromSide && passedMs - beatAt >= FROM_SIDE_AFTER_MS) {
        fromSide = true
        const who = only(beat.subject)
        film.dip(() => film.shots.side(who, 7, { sideSign: 1 }))
      }
    },
    words() {
      if (!beat || leaving) return said
      const { live, history, replay, ui: { layers: { trails } } } = store.state, { subject } = film
      const { caption, third, badge } = tourWords(beat, {
        live, pack, now, passedMs: passedMs! - beatAt, someSimulated: (history?.simulatedFrames ?? 0) > 0, photo: map.tiles.length > 0, trails,
        ...(subject ? { subject } : {}), ...(replay ? { replay: { at: shown.now(), simulated: store.shown?.simulated === true } } : {}),
      })
      film.caption(caption)
      film.badge(badge)
      return said = third ?? (subject && lowerThirdWords({ ...subject, now: shown.now(), pack }))
    },
  }
}
