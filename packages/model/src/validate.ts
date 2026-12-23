// Checks for everything that comes from outside: plugins, packs, model and map folders. Pure; reads no file.
import { notBuilt } from './not-built.ts'
import type { AircraftModel, AirportPack, Batch, Kind, MapSetup, VisualItem } from '../../../spec/contracts.ts'

export interface Problem { severity: 'error' | 'warning'; path: string; message: string } // path: 'runwayEnds[2].name'
export type Checked<T> = { value: T; problems: Problem[] } | { value?: never; problems: Problem[] } // no value: it cannot be used

// Thrown by a plugin or by checkBatch for a reply in the wrong shape. The core reports it as 'bad-payload'.
export class BadPayload extends Error { override name = 'BadPayload' }

// Drops bad rows one by one and counts them in `rejected`, on top of what the plugin counted. Throws BadPayload when
// the batch is not an object, or a list is not a list. Kinds outside `provides` are dropped and counted.
// A position row is bad without a valid aircraftId, a finite observedAt, a latitude and a longitude in range. A bad
// optional field is removed and the row kept. '' and null count as missing. Zero is kept.
export const checkBatch = (batch: unknown, provides: Kind[]): Batch => notBuilt('checkBatch')

export const isAircraftId = (id: unknown): boolean => notBuilt('isAircraftId')
export const isLookupCallsign = (callsign: string | undefined): boolean => notBuilt('isLookupCallsign') // 2 to 8 letters and digits

export const checkPack = (raw: unknown): Checked<AirportPack> => notBuilt('checkPack')
export const checkMap = (raw: unknown, origin: 'public' | 'private'): Checked<MapSetup> => notBuilt('checkMap')
export const checkModel = (raw: unknown, origin: 'public' | 'private'): Checked<AircraftModel> => notBuilt('checkModel')
export const checkVisualItem = (raw: unknown, origin: 'public' | 'private'): Checked<VisualItem> => notBuilt('checkVisualItem')

export const isSafeLink = (url: string): boolean => notBuilt('isSafeLink') // absolute http or https, no user name or password
