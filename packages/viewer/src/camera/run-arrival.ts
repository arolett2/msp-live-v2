// Arrival Cam running: rides an arrival down final. A chase to 2.5 nm, from the side to 0.35 nm, a camera beside the
// threshold to the drawn touchdown, and the rollout to 40 kt.
import type { Flight } from '@msp-live/model'
import { NM_M, createField, latLon, movementWords, runwayOffset } from '@msp-live/model'
import { clipStart } from '../replay/controller.ts'
import { lowerThirdWords } from '../ui/captions.ts'
import { ARRIVAL_SHOTS, arrivalOffers, arrivalReplayStart, chooseArrival, firstArrivalShot, nextArrivalStep } from './arrival.ts'
import type { ArrivalShot } from './arrival.ts'
import { sunSide } from './shots.ts'
import type { CameraParts, Choice, SubjectCameraRules } from './subject-camera.ts'
import type { Film, Runner } from './studio.ts'

const FINISHED_MS = 4000, LOST_MS = 2500

export const arrivalRules: SubjectCameraRules = {
  camera: 'arrival', direction: 'arrival', button: 'btnChase', prefersSelected: false,
  waitsFor: 'Waiting for the next arrival within 25 nm', nothingShown: 'That replay did not show an arrival',
  choose: chooseArrival, offers: arrivalOffers, replayFrom: arrivalReplayStart, replayUntil: ({ t }) => t, clipFrom: clipStart,
  nobody: () => 'No arrivals inside 25 nm right now.',
  run: runArrival,
}

function runArrival(film: Film, choice: Choice, { store, shown }: CameraParts): Runner {
  const { pack } = store.state, field = createField(pack.center), end = pack.runwayEnds.find(({ name }) => name === choice.runway)!, sideSign = sunSide(end.trueBearingDeg)
  film.aim({ ...choice, mayCoast: true })
  let startM = 0

  const begins: Record<ArrivalShot, () => void> = {
    chase: () => film.shots.chase(film.who, 3.5, 0.8),
    side: () => film.shots.side(film.who, 7, { sideSign }),
    threshold() {
      // Past the numbers and low, so that it comes in over the runway in front. A long lens, or it is a dot at 0.35 nm.
      const { lat, lon } = field.offset(field.offset(latLon(end.threshold), end.trueBearingDeg, 450), end.trueBearingDeg + 90 * sideSign, 150)
      film.shots.fixedTrack({ lat, lon, heightM: 6 }, film.who, { fill: 0.2, minFovDeg: 12 })
    },
    rollout: () => film.shots.chase(film.who, 2.5, 0.45, { lead: 1.5, omega: 3 }),
  }
  const toGoM = (): number => { const pose = film.subject?.pose; return pose ? -runwayOffset(field, end, pose).alongM : 0 }
  const cut = (shot: ArrivalShot): void =>
    film.cut({ name: shot, close: true, inset: `shot ${ARRIVAL_SHOTS.indexOf(shot) + 1}/4 · ${shot}`, distanceM: toGoM }, begins[shot])

  function finish(flight: Flight, observed: boolean): void {
    const { name, pose } = film.subject!, s = Math.max(0, Math.round(((pose?.touchdownDrawnAt ?? shown.now()) - film.startedAt) / 1000))
    const what = !observed && flight.goAround && !pose?.onSurface ? 'went around'
      : movementWords('arrival', { observed, runway: flight.runway.state === 'known' ? flight.runway.value : { name: end.name, relation: 'likely' } })
    const way = startM > 0 && `${(startM / NM_M).toFixed(1)} nm ${observed ? 'to touchdown' : 'flown'} in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
    film.finish('finished', [name, what, way].filter(Boolean).join(' · '), FINISHED_MS)
  }

  return {
    step() {
      const { subject } = film
      if (!subject) return
      const { pose, flight, name } = subject, lose = (): void => film.finish('lost', `Lost contact with ${name}`, LOST_MS)
      if (!film.shot) {
        if (!pose) return              // a replay has just opened: it has its place in the next frame
        startM = toGoM()
        return cut(firstArrivalShot(startM, pose.onSurface))
      }
      if (!pose) return lose()
      const next = nextArrivalStep({ shot: film.shot as ArrivalShot, distanceM: toGoM(), pose, flight, reportAgeMs: pose.ageS * 1000 })
      if (next.do === 'lose') lose()
      else if (next.do === 'cut') cut(next.to)
      else if (next.do === 'finish') finish(flight, next.touchdownReported)
      else if (store.state.replay?.atEnd) finish(flight, flight.landedHere) // the recording goes no further
    },
    words: () => film.subject && lowerThirdWords({ ...film.subject, now: shown.now(), pack }),
  }
}
