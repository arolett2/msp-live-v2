// The low-precision almanac formulas: good to about 0.1 degree over this century, plenty for day, twilight and night.
const RAD = Math.PI / 180
const J2000_MS = Date.UTC(2000, 0, 1, 12)

/** Height of the sun in degrees, within about 0.1. */
export function sunElevationDeg(now: number, lat: number, lon: number): number {
  const days = (now - J2000_MS) / 86_400_000
  const anomaly = (357.529 + 0.98560028 * days) * RAD
  const longitude = (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD
  const tilt = (23.439 - 0.00000036 * days) * RAD
  const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude))
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude))
  const siderealDeg = ((18.697374558 + 24.06570982441908 * days) % 24) * 15
  const hourAngle = (siderealDeg + lon) * RAD - rightAscension
  return Math.asin(Math.sin(lat * RAD) * Math.sin(declination) + Math.cos(lat * RAD) * Math.cos(declination) * Math.cos(hourAngle)) / RAD
}

/** 0 at sunset or above, 1 at -6 degrees or below, smooth between. */
export function nightFactor(elevationDeg: number): number {
  const u = Math.min(1, Math.max(0, -elevationDeg / 6)) // -6 degrees: the end of civil twilight
  return u * u * (3 - 2 * u)
}
/** The share of night to draw next. The sun moves in every frame of a dusk; its lights are not coloured anew each time. */
export function nightStep(drawn: number, night: number): number {
  return Math.abs(night - drawn) > 0.004 || night === 0 || night === 1 ? night : drawn
}
