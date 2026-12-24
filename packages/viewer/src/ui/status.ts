// The top bar: how fresh the data is, the counts, the runways in use and the clock. Also the problem banner, the badge for
// simulated traffic, and what is said aloud when the page changes its mode.
import type { Clock, Ms } from '@msp-live/model'
import { localTimeWords, runwaysInUseWords } from '@msp-live/model'
import { feedStatus } from '../state/feed-status.ts'
import type { FilmState, LightingMode, Store } from '../state/store.ts'
import { byId, setText, setTitle } from './elements.ts'

export interface StatusParts {
  store: Store
  clock: Clock                         // the server's time
  shown: { now(): Ms }                 // the shown clock: the replay's while one is open
}

const REFRESH_MS = 250
const PATIENCE_MS = 10_000             // a page just opened has no banner about data that has never come
const COUNTS = [['n-arr', 'arriving'], ['n-dep', 'departing'], ['n-gnd', 'ground'], ['n-air', 'passing']] as const
const LIGHTING: Record<LightingMode, string> = { auto: 'Auto', day: 'Day', night: 'Night' }
const CAMERAS: Record<FilmState['camera'], string> = { arrival: 'Arrival cam', takeoff: 'Takeoff cam', tour: 'Tour' }

export function startStatus({ store, clock, shown }: StatusParts): void {
  const line = byId('status'), text = byId('statusText'), banner = byId('banner'), bannerText = byId('bannerText'), runways = byId('rwyUse'), time = byId('clock'), simulated = byId('simChip'), announce = byId('announce')
  let opened = clock.now()
  runways.title = 'Runway ends that arrivals have lined up with in the last 20 minutes (inferred from positions)'

  let kind: string | undefined
  const draw = (): void => {
    const { state } = store, { pack, live, replay } = state, traffic = store.shown, now = clock.now(), status = feedStatus(state, now)
    opened = Math.min(opened, now)     // a held server sets the page's clock back once
    line.dataset['level'] = status.level
    setText(text, status.text)
    setTitle(line, status.tooltip)
    document.body.classList.toggle('stale', status.failing)

    const neverAnswered = live?.positions.lastOkAt === undefined, problem = neverAnswered && now - opened < PATIENCE_MS ? undefined : status.banner
    banner.hidden = !problem
    if (problem) {
      banner.dataset['kind'] = problem.kind
      setText(bannerText, problem.text)
      setTitle(banner, problem.tooltip)
      // Said once. The banner itself is not read aloud, because it counts down every second.
      if (problem.kind !== kind) announce.textContent = `${problem.text.split(' · ')[0]}.`
    }
    kind = problem?.kind

    const known = traffic && (traffic.kind === 'replay' || !neverAnswered || traffic.flights.size > 0)
    for (const [id, role] of COUNTS) setText(byId(id), known ? String(traffic.counts[role]) : '–')
    const landing = runwaysInUseWords(traffic?.runwaysInUse.map(({ name }) => name) ?? [])
    runways.hidden = !landing
    setText(runways, landing)
    simulated.hidden = !live?.simulated || replay !== undefined // a replay has its own badge
    setText(time, replay ? `${localTimeWords(shown.now(), pack.timeZone, 'clock-seconds')} replay` : `${localTimeWords(now, pack.timeZone, 'clock')} ${pack.shortName}`)
  }

  const modes = () => ({ lighting: LIGHTING[store.state.ui.lighting], replay: store.state.replay !== undefined, camera: store.state.film && CAMERAS[store.state.film.camera] })
  let before = modes()
  const speak = (): void => {
    const { lighting, replay, camera } = modes(), was = before
    before = { lighting, replay, camera }
    if (lighting !== was.lighting) announce.textContent = `Night lighting: ${lighting}`
    if (replay !== was.replay) announce.textContent = replay ? 'Replay' : 'Live'
    if (camera && camera !== was.camera) announce.textContent = camera
  }
  store.on('ui', speak)
  store.on('film', speak)
  store.on('replay', () => { speak(); draw() }) // a replay must not look live for a quarter of a second
  const refresh = (): void => {
    draw()
    clock.setTimer(refresh, REFRESH_MS)
  }
  refresh()
}
