// What a camera shows over the picture: lower third, caption, shot, end card, exit hint, badge, letterbox and the dark
// dip. Everything goes in as text. What the lower third says of an aircraft is a rule of its own, below.
import { airlineOf } from '@msp-live/engine/shared'
import type { AirportPack, Flight, Ms } from '@msp-live/model'
import { NM_M, altitudeWords, createField, routeWords, runwayOffset, runwayWords } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import type { EndReason } from '../camera/pose.ts'
import { nameOf } from '../state/list.ts'
import type { FilmState } from '../state/store.ts'
import { byId, make, setText } from './elements.ts'

export type PartName = 'airline' | 'type' | 'route' | 'runway' | 'state' | 'altitude' | 'speed' | 'distance' | 'age' | 'estimate'
/** The second line is either parts or a plain sentence. */
export interface LowerThird { title: string; sub: Partial<Record<PartName, string>> | string; big?: boolean }
export interface Badge { text: string; simulated: boolean }

export interface Captions {
  /** The overlay for this camera, or everything away. With `letterbox` a new film begins, and nothing of the last stays. */
  film(film: FilmState | undefined, letterbox?: boolean): void
  lowerThird(words: LowerThird | undefined): void
  caption(text: string): void          // '' takes it away, here and below
  inset(text: string): void            // 'shot 2/4 · side'
  endCard(text: string, reason?: EndReason): void
  badge(badge: Badge | undefined): void
  dip(darkness: number): void          // 0 to 1
  byHand(looking: boolean): void       // the button back to the film's own shots
}

export function createCaptions(): Captions {
  const demo = byId('demo'), third = byId('lowerThird'), title = byId('ltTitle'), sub = byId('ltSub'), card = byId('endCard'), badgeBox = byId('demoBadge'), dark = byId('dip')
  let drawn = ''
  // The overlay is read out as it changes. Speed and distance change all the time, and would never let anyone else speak.
  third.ariaLive = 'off'
  const say = (box: HTMLElement, text: string): void => {
    setText(box, text)
    box.hidden = !text
  }
  const captions: Captions = {
    film(film, letterbox) {
      if (letterbox !== undefined) document.body.classList.toggle('letterbox', letterbox)
      for (const [key, value] of [['camera', film?.camera], ['shot', film?.shot], ['subject', film?.subject]] as const) {
        if (value === undefined) delete demo.dataset[key]
        else demo.dataset[key] = value
      }
      byId('exitHint').hidden = !film
      setText(byId('exitHint'), film && film.camera !== 'tour' ? 'Drag to look around · scroll to zoom · Esc to exit' : 'Esc or click to exit')
      byId('filmExit').hidden = !film || film.camera === 'tour'
      if (film && letterbox === undefined) return
      if (!film) document.body.classList.remove('letterbox')
      captions.lowerThird(undefined)
      captions.badge(undefined)
      captions.byHand(false)
      for (const clear of [captions.caption, captions.inset, captions.endCard]) clear('')
    },
    lowerThird(words) {
      third.hidden = !words
      const key = JSON.stringify(words) ?? ''
      if (!words || key === drawn) return
      drawn = key
      third.classList.toggle('big', words.big === true)
      const joined = (nodes: Node[]): (Node | string)[] => nodes.flatMap((node, i) => i > 0 ? [' · ', node] : [node])
      if (typeof words.sub === 'string') {
        setText(title, words.title)
        sub.replaceChildren(...joined(words.sub.split(' · ').map((text) => {
          const [, count, rest] = /^([↓↑•→] \d+)(.*)$/.exec(text) ?? [], span = make('span', '', rest ?? text)
          if (count) span.prepend(make('b', '', count))
          return span
        })))
        return
      }
      const { airline, ...parts } = words.sub, partOf = ([part, text]: [string, string]): HTMLElement => {
        const span = make('span', '', text)
        span.dataset['part'] = part
        return span
      }
      title.replaceChildren(...joined([make('span', '', words.title), ...(airline ? [partOf(['airline', airline])] : [])]))
      sub.replaceChildren(...joined(Object.entries(parts).map(partOf)))
    },
    caption: (text) => say(byId('caption'), text),
    inset: (text) => say(byId('shotInset'), text),
    endCard(text, reason) {
      if (reason) card.dataset['reason'] = reason
      else delete card.dataset['reason']
      say(card, text)
    },
    badge(badge) {
      say(badgeBox, badge?.text ?? '')
      badgeBox.dataset['simulated'] = String(badge?.simulated === true)
    },
    byHand(looking) { byId('filmView').hidden = !looking },
    dip(darkness) { dark.style.opacity = String(darkness) },
  }
  return captions
}

// ---------------------------------------------------------------- what is said of an aircraft

export interface LowerThirdFacts {
  flight: Flight                       // as last reported
  pose: DrawnPose | undefined          // for the distance, and for what is only estimated
  now: Ms                              // the shown clock
  pack: AirportPack
  runway?: string                      // the one the camera has settled on, for as long as the flight itself names none
  ageFrom?: Ms                         // from which age it is said. Default 8 s, below which a report is an ordinary one
}

/** Only what was reported, or what is said to be an estimate. A part with nothing to say is not there. */
export function lowerThirdWords({ flight, pose, now, pack, runway, ageFrom = 8000 }: LowerThirdFacts): LowerThird {
  const { position, role, route } = flight, estimate = pose?.estimate, speedKt = estimate ? pose?.groundSpeedKt : position.groundSpeedKt
  const down = position.ground === 'ground', ageMs = now - position.observedAt
  const arriving = estimate !== undefined || role.value === 'arriving' || (down && flight.landedHere && (speedKt ?? 0) > 30)
  const known = flight.runway.state === 'known' ? flight.runway.value.name : undefined, name = known ?? (arriving ? runway : undefined)
  const state = stateWords(flight, estimate)
  const parts: [PartName, string | false | undefined][] = [
    ['airline', (route.state === 'known' ? route.value.airline : undefined) ?? airlineOf(flight.callsign?.value)],
    ['type', flight.typeCode?.value],
    ['route', routeWords(flight, pack).text || (arriving && `to ${pack.shortName}`)],
    ['runway', known ? runwayWords(flight.runway) : name && `likely Rwy ${name}`],
    ['state', state],
    ['altitude', !state && (estimate ? `${(Math.round(estimate.altMslFt / 10) * 10).toLocaleString('en-US')} ft` : altitudeWords(position).text.replace('—', ''))],
    ['speed', speedKt !== undefined && `${Math.round(speedKt)} kt`],
    ['distance', arriving && !down && pose && toThreshold(pack, name, pose)],
    ['age', !estimate && ageMs > ageFrom && `report ${Math.round(ageMs / 1000)} s old`],
    ['estimate', estimate && `position estimated${estimate.onSurface && !down ? ' · touchdown not observed' : ''}`],
  ]
  return { title: nameOf(flight), sub: Object.fromEntries(parts.filter(([, text]) => text)) }
}

// Instead of a height: what it is doing on the ground. '' for one that flies.
function stateWords({ position, phase, takeoff }: Flight, estimate: DrawnPose['estimate']): string {
  if (estimate) return estimate.onSurface ? 'on the runway' : ''
  // The ground flag may clear while it still rolls. What it is doing is then the better word.
  if (takeoff?.phase === 'lineup') return 'lined up'
  if (takeoff?.phase === 'roll') return 'take-off roll'
  if (takeoff?.phase === 'rejected') return 'slowing on the runway'
  if (position.ground !== 'ground') return ''
  return { 'on-runway': 'on the runway', taxiing: 'taxiing', stopped: 'parked' }[phase.value as string] ?? 'on the ground'
}

function toThreshold(pack: AirportPack, runway: string | undefined, pose: DrawnPose): string | undefined {
  const end = pack.runwayEnds.find(({ name }) => name === runway)
  if (!end) return undefined
  const nm = -runwayOffset(createField(pack.center), end, pose).alongM / NM_M
  return nm > 0 ? `${nm.toFixed(1)} nm to threshold` : 'past the threshold'
}
