// Takeoff Cam running: a fixed camera ahead of the one that is lined up, a ride beside its nose in the roll, another
// behind its wing as it rotates, and then the camera stays where it is and watches it climb away.
import type { AirportPack, Flight, Ms } from '@msp-live/model'
import { createField, routeWords } from '@msp-live/model'
import { lowerThirdWords } from '../ui/captions.ts'
import type { LowerThird, PartName } from '../ui/captions.ts'
import { sunSide } from './shots.ts'
import type { Film, Runner } from './studio.ts'
import type { CameraParts, Choice, SubjectCameraRules } from './subject-camera.ts'
import {
  TAKEOFF_CARD_MS, TAKEOFF_SHOTS, chooseDeparture, firstTakeoffShot, nextTakeoffStep, noDepartureWords, takeoffCardWords, takeoffOffers, takeoffReplayStart,
} from './takeoff.ts'
import type { TakeoffEnding, TakeoffShot } from './takeoff.ts'

export const takeoffRules: SubjectCameraRules = {
  camera: 'takeoff', direction: 'departure', button: 'btnTakeoff', prefersSelected: true,
  waitsFor: 'Waiting for the next aircraft to line up on a runway', nothingShown: 'That replay did not show a take-off',
  choose: chooseDeparture, offers: takeoffOffers, replayFrom: takeoffReplayStart,
  replayUntil: ({ t }) => t + 20_000,
  clipFrom: ({ t }) => t - 16_000,
  nobody({ state: { ui, catalog, pack }, shown }, now) {
    return noDepartureWords(ui.selected === undefined ? undefined : shown?.flights.get(ui.selected), now, ui.filters, catalog, pack)
  },
  run: runTakeoff,
}

function runTakeoff(film: Film, choice: Choice, { store, shown }: CameraParts): Runner {
  const { pack } = store.state, field = createField(pack.center)
  film.aim({ ...choice, mayCoast: false })
  let { runway } = choice, rollSeen = false, climbAt: Ms | undefined
  // The runway's direction, or without one its own.
  const bearing = (): number => pack.runwayEnds.find(({ name }) => name === runway)?.trueBearingDeg ?? film.subject?.pose?.headingDeg ?? 0
  const sideSign = sunSide(bearing())

  const begins: Record<TakeoffShot, () => void> = {
    lineup() {
      const subject = film.who()
      if (!subject) return
      const ahead = field.offset(subject.pose, bearing(), Math.max(260, 7 * subject.lengthM))
      film.shots.fixedTrack({ ...field.offset(ahead, bearing() + 90 * sideSign, 38), heightM: 4 }, film.who, { fill: 0.3, minFovDeg: 8 })
    },
    roll: () => film.shots.groundRide(film.who, bearing(), { ahead: 1.5, abeam: 2.6, heightM: 4, sideSign }),
    rotation: () => film.shots.groundRide(film.who, bearing(), { ahead: -1.1, abeam: 2.2, heightM: 3.5, sideSign, aimAhead: 0.6, omega: 2.2 }),
    // The riding camera stops and turns after it, the runway still in the picture. The lens tightens only as it goes.
    climb: () => film.shots.fixedTrack('camera', film.who, { fill: 0.13, minFovDeg: 12 }),
  }
  const alreadyUp = (): void => film.shots.chase(film.who, 3.2, 0.5, { lead: 1.5 })
  const cut = (shot: TakeoffShot, place = begins[shot]): void =>
    film.cut({ name: shot, close: true, inset: `shot ${TAKEOFF_SHOTS.indexOf(shot) + 1}/4 · ${shot}`, ...(shot === 'climb' ? { noDip: true } : {}) }, place)
  function finish(ending: TakeoffEnding, name: string, flight: Flight): void {
    film.finish(ending, takeoffCardWords(ending, { name, runway, flight, rollSeen, now: shown.now(), startedAt: film.startedAt }, pack), TAKEOFF_CARD_MS[ending])
  }

  return {
    step() {
      const { subject } = film
      if (!subject) return
      const { pose, flight, name } = subject, { takeoff } = flight
      if (!rollSeen && (takeoff?.phase === 'roll' || takeoff?.phase === 'airborne')) {
        rollSeen = true
        runway = takeoff.runway ?? runway
      }
      const first = film.shot || !pose ? undefined : firstTakeoffShot(flight) // a replay has just opened: it has its place in the next frame
      if (first) return first === 'climb' ? cut(first, alreadyUp) : cut(first)
      if (film.shot === 'climb') climbAt ??= shown.now()

      const next = nextTakeoffStep({
        shot: (film.shot || 'lineup') as TakeoffShot, flight, pose, now: shown.now(), startedAt: film.startedAt, rollSeen,
        ...(climbAt === undefined ? {} : { climbAt }), distanceNm: pose ? field.nmFromCenter(pose) : 0,
      })
      if (next.do === 'end') finish(next.reason, name, flight)
      else if (next.do === 'finish') finish('finished', name, flight)
      // The recording goes no further, and its clock stands still: nothing more would ever end it.
      else if (store.state.replay?.atEnd) finish(film.shot === 'climb' || takeoff?.liftoff ? 'finished' : 'lost', name, flight)
      else if (next.do === 'cut' && film.shot) cut(next.to)
    },
    words: () => film.subject && takeoffLowerThird(film.subject.flight, runway, shown.now(), pack),
  }
}

/** Always with the age of the report that all of it comes from. */
export function takeoffLowerThird(flight: Flight, runway: string, now: Ms, pack: AirportPack): LowerThird {
  const { takeoff, position, route } = flight, { title, sub } = lowerThirdWords({ flight, pose: undefined, now, pack, ageFrom: -Infinity })
  const { airline, type, state, altitude, speed, age } = sub as Partial<Record<PartName, string>>
  // Only a route that begins here can be the one it flies now.
  const origin = route.state === 'known' && route.value.shows === 'route' ? route.value.origin : undefined
  const isFromHere = origin !== undefined && (origin.iata === pack.iata || origin.icao === pack.icao)
  // The wheels leave between two reports: said from the fast part of the roll until the climb is well under way.
  const isEstimate = (takeoff?.phase === 'roll' && (position.groundSpeedKt ?? 0) >= 100) || (takeoff?.liftoff !== undefined && now - takeoff.liftoff.notAfter < 12_000)
  const parts: [PartName, string | false | undefined][] = [
    ['airline', airline], ['type', type], ['route', isFromHere ? routeWords(flight, pack).text : `from ${pack.shortName}`],
    ['runway', runway && `Rwy ${runway} (inferred from its position)`], ['state', state], ['altitude', altitude], ['speed', speed], ['age', age],
    ['estimate', isEstimate && 'lift-off moment not observed: rotation drawn is an estimate'],
  ]
  return { title, sub: Object.fromEntries(parts.filter(([, text]) => text)) }
}
