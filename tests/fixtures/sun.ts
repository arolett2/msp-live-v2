// The height of the sun's middle above the horizon, without refraction, for the tests that need a reference. It goes by the
// equation of time, as the NOAA solar calculator does (Meeus, Astronomical Algorithms, chapters 25 and 28), and so
// shares no step with the product's formula. Good to about 0.02 degrees in this century.
const RAD = Math.PI / 180
const sin = (deg: number) => Math.sin(deg * RAD), cos = (deg: number) => Math.cos(deg * RAD), tan = (deg: number) => Math.tan(deg * RAD)

export function referenceSunHeight(ms: number, lat: number, lon: number): number {
  const day = ms / 86_400_000 + 2440587.5, T = (day - 2451545) / 36525
  const mean = 280.46646 + T * (36000.76983 + T * 0.0003032), M = 357.52911 + T * (35999.05029 - 0.0001537 * T), e = 0.016708634 - T * 0.000042037
  const centre = sin(M) * (1.914602 - 0.004817 * T) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289
  const node = 125.04 - 1934.136 * T, long = mean + centre - 0.00569 - 0.00478 * sin(node)
  const tilt = 23 + (26 + 21.448 / 60) / 60 - T * 0.0130042 + 0.00256 * cos(node), declination = Math.asin(sin(tilt) * sin(long)) / RAD
  const y = tan(tilt / 2) ** 2
  const equationMin = (4 / RAD) * (y * sin(2 * mean) - 2 * e * sin(M) + 4 * e * y * sin(M) * cos(2 * mean) - 0.5 * y * y * sin(4 * mean) - 1.25 * e * e * sin(2 * M))
  const minutes = (((ms / 60_000) % 1440) + 1440) % 1440, hourAngle = (minutes + equationMin + 4 * lon) / 4 - 180
  return Math.asin(sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hourAngle)) / RAD
}
export const nightAt = (sunHeightDeg: number): number => { const k = Math.min(1, Math.max(0, -sunHeightDeg / 6)); return k * k * (3 - 2 * k) } // PARITY P-C21; js/sun.js:17-22

/** Published almanac times for the airport of the pack kmsp, with the sun's height that defines each of them. */
export const ALMANAC: [what: string, iso: string, heightDeg: number][] = [
  ['civil dawn', '2026-12-11T13:09:00Z', -6], ['sunrise', '2026-12-11T13:41:00Z', -0.833], ['sunset', '2026-12-11T22:32:00Z', -0.833], ['civil dusk', '2026-12-11T23:04:00Z', -6],
]
