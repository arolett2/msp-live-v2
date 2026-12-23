// The browser side of API v1. The only file that calls fetch.
import type {
  AircraftId, AirportInfoReply, AirportReply, FlightDetail, HistoryFlights, HistoryIndex, HistoryRange, Ms, VisualsReply,
} from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export type Simulation = 'rush' | 'arrival' | 'departure'
export interface Api {
  airport(): Promise<AirportReply>
  info(): Promise<AirportInfoReply>
  visuals(): Promise<VisualsReply>
  flight(id: AircraftId): Promise<FlightDetail | undefined> // undefined: not here any more
  historyIndex(simulation?: Simulation): Promise<HistoryIndex>
  history(from: Ms, to: Ms, simulation?: Simulation): Promise<HistoryRange> // splits ranges over 30 min
  historyFlights(simulation?: Simulation): Promise<HistoryFlights>
}
export function createApi(fetch: typeof globalThis.fetch): Api { return notBuilt('createApi') }
