// The Tour's plan: which seven beats, and what each shows. Chosen from what is really there.
import type { AircraftId, AirportPack, HistoryIndex, Ms } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { notBuilt } from '@msp-live/model'
import type { Traffic } from '../state/store.ts'

export const BEATS = [
  { name: 'establishing', seconds: 12 }, { name: 'airspace', seconds: 16 }, { name: 'hero', seconds: 32 },
  { name: 'surface', seconds: 20 }, { name: 'runway', seconds: 15 }, { name: 'timelapse', seconds: 20 }, { name: 'return', seconds: 7 },
] as const
export type BeatName = (typeof BEATS)[number]['name']

export type Beat =
  | { name: 'establishing'; branch: 'orbit' }
  | { name: 'airspace'; branch: 'pull-back' }
  | { name: 'hero'; branch: 'arrival' | 'departure' | 'taxiing'; subject: AircraftId }
  | { name: 'hero'; branch: 'recorded-arrival'; subject: AircraftId; at: Ms; simulated: boolean }
  | { name: 'hero'; branch: 'terminal' }
  | { name: 'surface'; branch: 'moving' | 'parked'; subject: AircraftId }
  | { name: 'surface'; branch: 'empty' }
  | { name: 'runway'; branch: 'in-use' | 'default'; runway: string }
  | { name: 'timelapse'; branch: 'last-hour'; from: Ms; to: Ms; rate: number; simulated: boolean }
  | { name: 'timelapse'; branch: 'orbit' }
  | { name: 'return'; branch: 'first-view' }

export interface TourScene {
  traffic: Traffic | undefined; drawn: ReadonlyMap<AircraftId, DrawnPose>
  history: HistoryIndex | undefined; pack: AirportPack; now: Ms
}
/** Chosen when the beat starts, not when the Tour starts. */
export function chooseBeat(name: BeatName, scene: TourScene): Beat { return notBuilt('chooseBeat') }
