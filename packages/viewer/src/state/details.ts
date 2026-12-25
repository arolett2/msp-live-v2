// What the details panel says about one aircraft, line by line. Ports js/ui/panel.js; the sentences are the model's.
import type { Catalog } from '@msp-live/engine/shared'
import { feetWords } from '@msp-live/engine/shared'
import type { AcceptedPosition, AirportPack, Fact, Flight, Method, Ms, Resolved, SourceHealth, UnknownReason } from '@msp-live/model'
import { altitudeWords, conflictWords, createField, emergencyOf, estimateWords, factWords, gateWords, phaseWords, roleWords, runwayWords, scheduleWords } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { chartPlace, nearestFeature } from '../ground/rules.ts'
import { GROUPS, addressOf, nameOf, sizeOf } from './list.ts'

export type DetailId =
  | 'status' | 'role' | 'schedule' | 'gate' | 'place' | 'runway' | 'estimate' | 'note' | 'altitude' | 'speed' | 'length' | 'wingspan' | 'heading' | 'rate' | 'squawk'
  | 'distance' | 'age' | 'source'
export interface Detail {
  id: DetailId
  label: string; text: string
  title?: string                       // who said it and how long ago
  wide?: true                          // a line of its own
}
export interface DetailFacts {
  pack: AirportPack
  catalog: Catalog
  sources: readonly SourceHealth[]
  now: Ms                              // the shown clock
  estimate?: DrawnPose['estimate']     // what a camera draws through a gap in the reports
}

const METHODS: Record<Method, string | undefined> = {
  adsb: 'ADS-B', adsr: 'ADS-R rebroadcast', 'mode-s': 'Mode S', mlat: 'MLAT (multilateration)', tisb: 'TIS-B (radar)', other: undefined,
}
const whole = (value: number | undefined, unit: string): string => (value === undefined ? '—' : `${(Math.round(value) || 0).toLocaleString('en-US')}${unit}`) // never '-0'

// On the ground the track is where it last moved, so the nose counts; in the air the panel shows the way it goes.
const headingOf = ({ ground, trackDeg, trueHeadingDeg }: AcceptedPosition): number | undefined => ground === 'ground' ? trueHeadingDeg ?? trackDeg : trackDeg ?? trueHeadingDeg

// Without a listing there is a line only when the listing itself is at fault or cannot decide. That an aircraft is simply
// not listed, or that nobody installed a listing, is not worth a line.
const TOLD: ReadonlySet<UnknownReason> = new Set(['ambiguous', 'stale', 'source-down'])
const isTold = (fact: Resolved<unknown>): boolean => fact.state === 'known' || TOLD.has(fact.reason)

const runwayBasis = { landed: 'observed', on: 'observed', rolling: 'observed', aligned: 'lined up', likely: 'estimated from its track' }

/** The lines in order. One that does not apply is left out. */
export function detailLines(flight: Flight, { pack, catalog, sources, now, estimate }: DetailFacts): Detail[] {
  const { position, role, schedule, gate, runway, squawk } = flight, onGround = position.ground === 'ground'
  const says = (fact: Fact<unknown>): string => factWords(fact, [...sources], now)
  const reported = says({ value: undefined, basis: 'reported', source: position.source, asOf: position.observedAt })
  const known = (fact: Resolved<unknown>): { title?: string } => {
    const from = fact.state === 'known' ? fact : fact.candidates?.[0]
    return from ? { title: says(from) } : {}
  }
  const lines: Detail[] = [{ id: 'status', label: 'Status', text: phaseWords(flight), title: says(flight.phase), wide: true }]

  if (role.value !== 'ground' && role.value !== 'vehicle') { // for those the status has said it
    const { text, detail } = roleWords(role, pack)
    lines.push({ id: 'role', label: 'Flight', text: detail ? `${text} · ${detail}` : text, title: says(role), wide: true })
  }
  if (isTold(schedule)) {
    const row = schedule.state === 'known' ? schedule.value.row : undefined
    const which = row && `${row.direction === 'arrival' ? 'Arrival' : 'Departure'} ${row.airlineCode} ${row.flightNumber} · `
    const { title } = known(schedule)
    lines.push({ id: 'schedule', label: 'Schedule', text: scheduleWords(flight, now), ...(title !== undefined && { title: `${which ?? ''}${title}` }), wide: true })
  }
  // A listing that names no gate says so.
  if (schedule.state === 'known' || isTold(gate)) lines.push({ id: 'gate', label: 'Gate', text: gateWords(gate), ...known(gate), ...(gate.state !== 'known' && { wide: true }) })
  if (onGround) {
    // As on the ground map. Beside a listed gate too: that one is where it should be, and this one where it is.
    const { xM, yM } = chartPlace(pack)(position), place = nearestFeature(pack, xM, yM)
    if (place !== 'Airfield') lines.push({ id: 'place', label: 'Map estimate', text: place, title: `The nearest on the map to its position · ${reported}`, wide: true })
  }
  if (runway.state === 'known') lines.push({ id: 'runway', label: 'Runway', text: `${runwayWords(runway)} · ${runwayBasis[runway.value.relation]}`, ...known(runway), wide: true })
  if (estimate) lines.push({ id: 'estimate', label: 'Estimate', text: estimateWords({ forMs: estimate.sinceMs, touchdownNotObserved: estimate.onSurface && !onGround }), title: reported, wide: true })

  // A disproved route is explained in the route line.
  const conflicts = flight.conflicts.filter(({ code }) => code !== 'route-disproved')
  const notes = conflicts.map((conflict) => conflictWords(conflict, flight, pack)), from = conflicts.flatMap((conflict) => conflict.sources)
  if (flight.held) { notes.push('The position feed is not answering; this is the last report'); from.push(position.source) }
  const sourceName = (id: string): string => id === 'engine' ? 'its track' : sources.find((source) => source.id === id)?.name ?? id
  if (notes.length) lines.push({ id: 'note', label: 'Note', text: notes.join('. '), title: `From ${[...new Set(from)].map(sourceName).join(', ')}`, wide: true })

  const altitude = altitudeWords(position)
  const label = altitude.label === 'pressure altitude' ? 'Pressure altitude' : altitude.label === 'geometric altitude' ? 'Geometric altitude' : 'Altitude'
  const fromReport = (id: DetailId, label: string, text: string): Detail => ({ id, label, text, title: reported })
  lines.push(fromReport('altitude', label, altitude.text), fromReport('speed', 'Speed', whole(position.groundSpeedKt, ' kt')))
  const size = sizeOf(flight, catalog)
  if (size && flight.typeCode) {
    const title = `Usual for this type · type ${says(flight.typeCode)}`
    lines.push({ id: 'length', label: 'Length', text: feetWords(size.lengthM), title }, { id: 'wingspan', label: 'Wingspan', text: feetWords(size.spanM), title })
  }
  const emergency = emergencyOf(flight), heading = headingOf(position), method = METHODS[position.method] ?? position.methodDetail ?? '—'
  lines.push(
    fromReport('heading', 'Heading', heading === undefined ? '—' : `${Math.round(heading) % 360}°`),
    fromReport('rate', 'Vert. rate', onGround ? '—' : whole(position.verticalRateFpm, ' fpm')),
    { id: 'squawk', label: 'Squawk', text: emergency ? `${emergency.code} · ${emergency.meaning}` : squawk?.value ?? '—', ...(squawk && { title: says(squawk) }), ...(emergency && { wide: true }) },
    fromReport('distance', `From ${pack.shortName}`, `${createField(pack.center).nmFromCenter(position).toFixed(1)} nm`),
    fromReport('age', 'Pos. age', `${(Math.max(0, now - position.observedAt) / 1000).toFixed(1)} s${flight.held ? ' (feed down)' : ''}`),
    { ...fromReport('source', 'Source', `${method} · ${addressOf(flight.aircraftId)}`), wide: true },
  )
  return lines
}

// What the vehicle itself reports. What kind of truck it is, nobody says.
const VEHICLES: Record<string, string> = { C1: 'Emergency vehicle', C2: 'Service vehicle' }
const vehicleWords = ({ kind, category }: Flight): string | undefined => kind === 'vehicle' ? VEHICLES[category?.value ?? ''] ?? 'Airport ground vehicle' : undefined

/** 'N101DX · A321 · AIRBUS A-321 · SAMPLE AIR' */
export function identityWords(flight: Flight): string {
  const { registration, typeCode, description, operator } = flight
  return [vehicleWords(flight), registration?.value, typeCode?.value, description?.value, operator?.value].filter(Boolean).join(' · ') || 'No registration data'
}

/** 'squawk 7700, emergency' */
export const emergencyWords = ({ code, meaning }: NonNullable<ReturnType<typeof emergencyOf>>): string => `squawk ${code}, ${meaning}`
/** For the ear: 'DAL101, A321, Arriving, 9,400 feet, 12.0 nautical miles from MSP' */
export function spokenWords(flight: Flight, pack: AirportPack): string {
  const { position, typeCode, role, goAround } = flight, emergency = emergencyOf(flight), { text, label } = altitudeWords(position)
  const height = label === 'on the ground' ? label : label === 'unknown' ? undefined : text.replace(/ ft$/, ' feet')
  const distance = `${createField(pack.center).nmFromCenter(position).toFixed(1)} nautical miles from ${pack.shortName}`
  return [nameOf(flight), typeCode?.value, (vehicleWords(flight) ?? GROUPS[role.value].name) + (goAround ? ', go-around' : ''), emergency && emergencyWords(emergency), height, distance].filter(Boolean).join(', ')
}
