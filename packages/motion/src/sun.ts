import { notBuilt } from '@msp-live/model'

/** Height of the sun in degrees, within about 0.1. */
export function sunElevationDeg(now: number, lat: number, lon: number): number { return notBuilt('sunElevationDeg') }
/** 0 at sunset or above, 1 at -6 degrees or below, smooth between. */
export function nightFactor(elevationDeg: number): number { return notBuilt('nightFactor') }
