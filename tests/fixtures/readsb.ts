// A position report written as the readsb feeds send it, without its age: `seen_pos` is for the feed to add.
import type { PositionReport } from '@msp-live/model'

export interface ReadsbRow { hex: string; [key: string]: unknown }
export const rowOf = (r: PositionReport): ReadsbRow => {
  const row = {
    hex: r.aircraftId.replace(/^icao:/, ''), type: 'adsb_icao', flight: r.callsign, r: r.registration, t: r.typeCode, category: r.category, lat: r.lat, lon: r.lon,
    alt_baro: r.ground === 'ground' ? 'ground' : r.altBaroFt, alt_geom: r.altGeomHaeFt, baro_rate: r.baroRateFpm, geom_rate: r.geomRateFpm, gs: r.groundSpeedKt, track: r.trackDeg, true_heading: r.trueHeadingDeg,
  }
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as ReadsbRow
}
