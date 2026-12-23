// History made on request for ?simulation=. In memory, kept 30 minutes, apart from everything live.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, Clock } from '@msp-live/model'
import type { CreateScenario } from '@msp-live/source-kit'
import type { HistoryStore } from './history.ts'

export type SimulatedHistoryName = 'rush' | 'arrival' | 'departure'
// Length and spacing: arrival 330 s and departure 150 s, a frame a second; rush 1 h, a frame every 5 s, after 10 min
// that are thrown away. It ends at the whole second before the first request.
export interface SimulatedHistories { get(name: SimulatedHistoryName): HistoryStore }
export const createSimulatedHistories = (options: { pack: AirportPack; clock: Clock; createScenario: CreateScenario }): SimulatedHistories => notBuilt('createSimulatedHistories')
