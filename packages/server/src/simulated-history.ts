// History made on request for ?simulation=. In memory, kept 30 minutes, apart from everything live.
import type { AirportPack, Clock, Ms } from '@msp-live/model'
import type { CreateScenario, ScenarioName } from '@msp-live/source-kit'
import { nextTurn } from './clock.ts'
import { createHistoryStore, HISTORY } from './history.ts'
import type { HistoryStore } from './history.ts'
import { createPicture } from './picture.ts'

export type SimulatedHistoryName = 'rush' | 'arrival' | 'departure'
// Length and spacing: arrival 330 s and departure 150 s, a frame a second; rush 1 h, a frame every 5 s, after 10 min
// that are thrown away. It ends at the whole second before the first request.
export interface SimulatedHistories { get(name: SimulatedHistoryName): Promise<HistoryStore> } // two who ask at once share one

const SHAPES: Record<SimulatedHistoryName, { lengthMs: number; everyMs: number; warmMs: number }> = {
  arrival: { lengthMs: 330_000, everyMs: 1000, warmMs: 0 },
  departure: { lengthMs: 150_000, everyMs: 1000, warmMs: 0 },
  rush: { lengthMs: 3_600_000, everyMs: 5000, warmMs: 600_000 },
}
const KEPT_MS = 30 * 60_000

// Plays a scenario through the same merge and engine as live traffic, with a frame at `from`, at `to` if it falls on a
// step, and at each step between. What happens in the `warmMs` before `from` fills the sky and is not recorded.
// An hour of rush is seconds of work, so everything else has a turn after each step: a stream must get its heartbeat.
export const recordScenario = async (store: HistoryStore, options: {
  pack: AirportPack; createScenario: CreateScenario; name: ScenarioName; from: Ms; to: Ms; everyMs: number; warmMs: number
}): Promise<void> => {
  const { pack, from, to, everyMs } = options, source = 'simulation', startMs = from - options.warmMs
  const scenario = options.createScenario(options.name, 7, pack, { startMs })
  const picture = createPicture({ pack, priority: [], simulated: true, wanted: () => false })
  picture.setStandings([{ id: source, mode: 'poll', provides: ['positions'], partial: false, active: true, working: true }], startMs)
  for (let t = startMs; t <= to; t += everyMs) {
    await nextTurn()
    picture.tick(t)
    picture.batch({ source, mode: 'poll', receivedAt: t, batch: scenario.batch(t) })
    const movements = picture.takeMovements()
    if (t < from) continue
    store.add(picture.frame(t))
    // One from before the first frame can still be given again, longer. The others begin no earlier than the frames do.
    store.addMovements(movements.filter((m) => m.notBefore >= from).map((m) => ({ ...m, since: Math.max(from, m.since) })))
  }
}

export const createSimulatedHistories = ({ pack, clock, createScenario }: { pack: AirportPack; clock: Clock; createScenario: CreateScenario }): SimulatedHistories => {
  const kept = new Map<SimulatedHistoryName, { madeAt: Ms; history: Promise<HistoryStore> }>()
  const make = async (name: SimulatedHistoryName, now: Ms): Promise<HistoryStore> => {
    const { lengthMs, ...shape } = SHAPES[name], to = Math.floor(now / 1000) * 1000
    const history = createHistoryStore({ pack, clock, maxMb: HISTORY.withoutStorageMb, log() {} }) // it has no file to report on
    await recordScenario(history, { pack, createScenario, name, from: to - lengthMs, to, ...shape })
    history.flush()                    // compresses it
    return history
  }
  return {
    get(name) {
      const now = clock.now()
      for (const [other, { madeAt }] of kept) if (now - madeAt >= KEPT_MS) kept.delete(other)
      const known = kept.get(name)
      if (known) return known.history
      const history = make(name, now)
      kept.set(name, { madeAt: now, history })
      history.catch(() => { if (kept.get(name)?.history === history) kept.delete(name) }) // whoever asks next tries again
      return history
    },
  }
}
