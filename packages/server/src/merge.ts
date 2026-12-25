// One track for each aircraft from every positions source. No timers: time comes with each call.
// SPEC section 7: which report counts, who the aircraft is, and when it is gone.
import { createField, emergencyOf, IDENTITY_FIELDS, KT_MS } from '@msp-live/model'
import type { AcceptedPosition, AircraftId, AircraftKind, AirportPack, EngineInput, IdentityFacts, IdentityField, LatLon, Ms, PositionReport } from '@msp-live/model'
import { createProviderClock } from './provider-clock.ts'
import type { ProviderClock } from './provider-clock.ts'
import type { ReceivedBatch, SourceStanding } from './scheduler.ts'

export interface MergeSettings { switchAfterMs: number; preferAfterMs: number; jumpExcessM: number; removeAfterMs: number; holdMaxMs: number }
export const DEFAULT_MERGE: MergeSettings = { switchAfterMs: 4_000, preferAfterMs: 10_000, jumpExcessM: 10_000, removeAfterMs: 30_000, holdMaxMs: 10 * 60_000 }

export interface Track {               // replaced, never changed in place
  aircraftId: AircraftId
  kind: AircraftKind
  position: AcceptedPosition           // without altCorrectedFt
  identity: IdentityFacts              // each field's newest non-empty value; asOf: when that value was first sent
  held: boolean
}
export type MergeEvent =
  | { type: 'accepted'; track: Track; input: EngineInput }
  | { type: 'updated'; track: Track }  // held or identity changed without a new position
  | { type: 'removed'; aircraftId: AircraftId }

export interface Merge {
  batch(received: ReceivedBatch): MergeEvent[] // in the order things happened
  setStandings(standings: SourceStanding[], now: Ms): MergeEvent[]
  tick(now: Ms): MergeEvent[]
  tracks(): ReadonlyMap<AircraftId, Track>
  clockSuspect(sourceId: string): boolean
}

const OLDEST_MS = 60_000               // an older report counts as absent
const STREAM_SILENCE_MS = 60_000       // a stream that has not mentioned an aircraft for this long has lost it
const NEW_START_MS = 60_000            // after this long without news, a source has to prove itself again
const ITS_OWN_MS = 60_000              // after this long as the only one to report an aircraft, a partial source has made it its own
const REACH = 1.25                     // of the pack's feedNm
// Feeds give the age of a position in tenths of a second, so one report sent again seems to move by up to 0.1 s: 14,500
// of the 54,000 repeats in the 11 December recording. A new position comes half a second later at the earliest.
const SAME_REPORT_MS = 500

// What one source has said about one aircraft.
interface Voice {
  last?: LatLon & { reportTime: Ms; observedAt: Ms } // its last report; reportTime is on the provider's clock
  listed: boolean                      // the last good answer of a poll source had the aircraft
  silentMs: Ms                         // age of the last report of a stream, not counting time in which the stream failed and the aircraft was held
  heardAt: Ms                          // observedAt of its newest report
  direct: boolean
  goodSince: Ms; newsAt: Ms            // its present run of reports: the first and the last, as received
  doubt?: AcceptedPosition | undefined // its last report, when that was rejected as a jump
  // `at`: when it last said so. `weighed`: the value has had its chance to be the newest
  said: Partial<Record<IdentityField, { value: string; at: Ms; weighed: boolean }>>
}
interface Known {
  track?: Track | undefined            // absent once removed. The rest is kept while a source still mentions the aircraft:
                                       // a late or repeated old report must not bring it back
  accepted?: { observedAt: Ms; source: string }
  voices: Map<string, Voice>
  mentionedAt: Ms
  missingMs: Ms                        // the 30 s countdown
  heldMs: Ms                           // held while some source worked
}

const isDirect = (method: PositionReport['method']): boolean => method === 'adsb' || method === 'adsr'

const kindOf = (category: string | undefined): AircraftKind => {
  if (category === 'C1' || category === 'C2') return 'vehicle' // airport service or emergency vehicle
  if (category === 'A7') return 'heli'
  if (category === 'A1' || category === 'B1' || category === 'B4') return 'light'
  return 'jet'
}

export const createMerge = (options: { pack: AirportPack; priority: string[]; settings?: Partial<MergeSettings>; tracks?: Track[] }): Merge => {
  const { pack, priority } = options
  const limits = { ...DEFAULT_MERGE, ...options.settings }
  const field = createField(pack.center)
  const clocks = new Map<string, ProviderClock>()
  const known = new Map<AircraftId, Known>()
  const shown = new Map<AircraftId, Track>()
  let working = new Map<string, SourceStanding>() // positions sources only
  const answeredAt = new Map<string, Ms>() // by poll sources, the last good answer
  let countedTo: Ms | undefined

  const newVoice = (): Voice => ({ listed: true, silentMs: Infinity, heardAt: -Infinity, direct: false, goodSince: 0, newsAt: -Infinity, said: {} })
  for (const track of options.tracks ?? []) {
    const { source, observedAt, receivedAt } = track.position
    known.set(track.aircraftId, {
      track, accepted: { observedAt, source }, voices: new Map([[source, { ...newVoice(), silentMs: 0, heardAt: observedAt }]]), mentionedAt: receivedAt, missingMs: 0, heldMs: 0,
    })
    shown.set(track.aircraftId, track)
  }
  const show = (aircraft: Known, track: Track): Track => {
    aircraft.track = track
    shown.set(track.aircraftId, track)
    return track
  }

  // ---------------------------------------------------------------- which report

  const outranks = (a: { direct: boolean; source: string }, b: { direct: boolean; source: string }): boolean => {
    if (a.direct !== b.direct) return a.direct
    const place = (source: string) => { const i = priority.indexOf(source); return i < 0 ? priority.length : i }
    return place(a.source) !== place(b.source) ? place(a.source) < place(b.source) : a.source < b.source
  }

  const isBetter = (current: AcceptedPosition, source: string, direct: boolean): boolean => outranks({ direct, source }, { direct: isDirect(current.method), source: current.source })

  const isJump = (a: AcceptedPosition, b: AcceptedPosition): boolean => {
    const from = field.toXY(a), to = field.toXY(b)
    const fastest = Math.max(a.groundSpeedKt ?? 0, b.groundSpeedKt ?? 0) * KT_MS
    return Math.hypot(to.x - from.x, to.y - from.y) > fastest * Math.abs(b.observedAt - a.observedAt) / 1000 + limits.jumpExcessM
  }

  const accepts = (aircraft: Known, voice: Voice, report: AcceptedPosition): boolean => {
    const { accepted, track } = aircraft
    const { source, observedAt, receivedAt } = report
    if (accepted && (observedAt < accepted.observedAt || (observedAt === accepted.observedAt && source === accepted.source))) return false
    const doubt = voice.doubt
    voice.doubt = undefined
    if (!track) return true
    const current = track.position
    if (source !== current.source && observedAt - current.observedAt < limits.switchAfterMs) {
      if (!isBetter(current, source, voice.direct) || receivedAt - voice.goodSince < limits.preferAfterMs) return false
    }
    if (!isJump(current, report) || (doubt && !isJump(doubt, report))) return true
    voice.doubt = report
    return false
  }

  // ---------------------------------------------------------------- who it is

  // The newest value of each field. A source that repeats what it said before has no news: otherwise two sources that
  // disagree about a type would change it back and forth with every answer. Its value counts again when the source of
  // the present one has not said so for a minute. A value that came too late to be the newest is still news the next time.
  const identify = (aircraft: Known, voice: Voice, row: PositionReport, source: string, at: Ms): IdentityFacts => {
    const before = aircraft.track?.identity ?? {}
    const after = { ...before }
    let changed = false
    for (const name of IDENTITY_FIELDS) {
      const value = row[name], said = voice.said[name], has = before[name]
      if (!value || (said && at < said.at)) continue
      const repeats = said?.value === value && said.weighed
      const now = { value, at, weighed: true }
      voice.said[name] = now
      if (has?.value === value) continue
      if (has) {
        const holder = aircraft.voices.get(has.source)?.said[name]
        const confirmedAt = holder?.value === has.value ? holder.at : has.asOf
        if (at < confirmedAt) { now.weighed = repeats; continue }
        if (repeats && at - confirmedAt <= NEW_START_MS) continue
      }
      after[name] = { value, basis: 'reported', source, asOf: at }
      changed = true
    }
    // A code that calls for help and never came again once it could count was only dialled in passing.
    const code = after.squawk, holder = code && aircraft.voices.get(code.source)?.said.squawk
    const calls = (observedAt: Ms): boolean => code !== undefined && emergencyOf({ squawk: code, position: { observedAt } }) !== undefined
    if (code && calls(at) && !calls(holder?.value === code.value ? holder.at : code.asOf)) { delete after.squawk; changed = true }
    return changed ? after : before
  }

  // ---------------------------------------------------------------- one row of a batch

  // Gives the event it causes, if any. `heard` collects the aircraft the batch really has.
  const read = (row: PositionReport, { source, mode, receivedAt }: ReceivedBatch, clock: ProviderClock, heard: Set<AircraftId>): MergeEvent | undefined => {
    const { aircraftId, lat, lon } = row
    let aircraft = known.get(aircraftId)
    if (aircraft) aircraft.mentionedAt = receivedAt
    const ours = clock.observedAt(row.observedAt)
    const last = aircraft?.voices.get(source)?.last
    // The same report keeps its first time. By a fast clock an old copy would otherwise look new each time it is sent.
    const repeated = last?.lat === lat && last.lon === lon && Math.abs(row.observedAt - last.reportTime) < SAME_REPORT_MS
    const observedAt = repeated ? last.observedAt : ours
    if (receivedAt - observedAt > OLDEST_MS || !(field.nmFromCenter(row) <= pack.range.feedNm * REACH)) return undefined

    if (!aircraft) known.set(aircraftId, aircraft = { voices: new Map(), mentionedAt: receivedAt, missingMs: 0, heldMs: 0 })
    let voice = aircraft.voices.get(source)
    if (!voice) aircraft.voices.set(source, voice = newVoice())
    heard.add(aircraftId)
    voice.listed = true
    // A poll says "it is here now". A stream says "it was here then", and may say so late or twice.
    const age = mode === 'poll' ? 0 : receivedAt - observedAt
    voice.silentMs = Math.min(voice.silentMs, age)
    aircraft.missingMs = Math.min(aircraft.missingMs, age)

    const identity = identify(aircraft, voice, row, source, observedAt)
    if (!repeated) {
      voice.last = { lat, lon, reportTime: row.observedAt, observedAt }
      voice.heardAt = Math.max(voice.heardAt, observedAt)
      // The run counts for the rank it was sent with, or a source that is received directly now and then would win and
      // lose the aircraft again and again. One that ranks higher either way goes on.
      const direct = isDirect(row.method), current = aircraft.track?.position
      const sameRank = direct === voice.direct || (current && isBetter(current, source, direct) && isBetter(current, source, voice.direct))
      if (receivedAt - voice.newsAt >= NEW_START_MS || !sameRank) voice.goodSince = receivedAt
      voice.newsAt = receivedAt
      voice.direct = direct

      const report = positionOf(row, source, observedAt, receivedAt, current)
      if (accepts(aircraft, voice, report)) {
        aircraft.accepted = { observedAt, source }
        const track = show(aircraft, { aircraftId, kind: kindOf(identity.category?.value), position: report, identity, held: false })
        const values = Object.fromEntries(Object.entries(identity).map(([name, fact]) => [name, fact.value]))
        return { type: 'accepted', track, input: { aircraftId, report, identity: values } }
      }
    }
    if (!aircraft.track || identity === aircraft.track.identity) return undefined
    return { type: 'updated', track: show(aircraft, { ...aircraft.track, kind: kindOf(identity.category?.value), identity }) }
  }

  // ---------------------------------------------------------------- when it is gone

  // 'listed': a working poll source has it. 'missing': one that may say so does not, and the countdown runs. 'held':
  // nobody who works can tell. A partial source or a stream does not see everything, so it decides only about aircraft
  // of its own: those that no source which is down now had reported within a minute of the last report of one that works.
  // While nobody looks and nothing is recorded, nothing is asked. What the last answer listed is then as old as any other
  // report: over a minute, and it counts as absent. Otherwise a page opened an hour later would show aircraft long gone.
  const situation = (aircraft: Known, now: Ms): 'listed' | 'missing' | 'held' => {
    let byWorking = -Infinity, byOthers = -Infinity
    for (const [source, { heardAt }] of aircraft.voices) {
      if (working.has(source)) byWorking = Math.max(byWorking, heardAt)
      else byOthers = Math.max(byOthers, heardAt)
    }
    let someoneCanTell = byWorking - byOthers >= ITS_OWN_MS // false when none that works ever had it
    for (const standing of working.values()) {
      if (standing.mode !== 'poll') continue
      if (aircraft.voices.get(standing.id)?.listed && now - answeredAt.get(standing.id)! <= OLDEST_MS) return 'listed'
      if (!standing.partial) someoneCanTell = true
    }
    return someoneCanTell ? 'missing' : 'held'
  }

  // Adds the time since the last call to every count, under the conditions of that time.
  const count = (now: Ms): void => {
    const passed = Math.max(0, now - (countedTo ?? now))
    countedTo = now
    if (passed === 0) return
    for (const aircraft of known.values()) {
      const state = situation(aircraft, now)
      for (const [source, voice] of aircraft.voices) if (state !== 'held' || working.has(source)) voice.silentMs += passed
      if (state === 'missing') aircraft.missingMs += passed
      if (state === 'held' && working.size > 0) aircraft.heldMs += passed
    }
  }

  const settle = (now: Ms): MergeEvent[] => {
    const events: MergeEvent[] = []
    for (const [aircraftId, aircraft] of known) {
      const { track } = aircraft
      if (!track) {
        if (now - aircraft.mentionedAt > OLDEST_MS) known.delete(aircraftId)
        continue
      }
      const state = situation(aircraft, now)
      if (state !== 'held') aircraft.heldMs = 0
      const inStream = [...aircraft.voices].some(([source, voice]) => working.get(source)?.mode === 'stream' && voice.silentMs < STREAM_SILENCE_MS)
      if ((state === 'missing' && aircraft.missingMs >= limits.removeAfterMs && !inStream) || aircraft.heldMs >= limits.holdMaxMs) {
        aircraft.track = undefined
        shown.delete(aircraftId)
        events.push({ type: 'removed', aircraftId })
      } else if (track.held !== (state === 'held')) {
        events.push({ type: 'updated', track: show(aircraft, { ...track, held: state === 'held' }) })
      }
    }
    return events
  }

  return {
    batch(received) {
      const { source, mode, receivedAt, batch } = received
      count(receivedAt)
      let clock = clocks.get(source)
      if (!clock) clocks.set(source, clock = createProviderClock())
      // A plugin may answer from its own cache: the provider's time belongs to the moment the copy was read.
      clock.reply(Math.min(batch.readAt ?? receivedAt, receivedAt), batch.providerNow)
      const events: MergeEvent[] = []
      if (batch.positions) {
        const heard = new Set<AircraftId>()
        for (const row of batch.positions) {
          const event = read(row, received, clock, heard)
          if (event) events.push(event)
        }
        // A successful poll is a complete picture. Missing from a stream's batch means nothing.
        if (mode === 'poll') {
          answeredAt.set(source, receivedAt)
          for (const [aircraftId, { voices }] of known) {
            const voice = voices.get(source)
            if (voice && !heard.has(aircraftId)) voice.listed = false
          }
        }
      }
      return [...events, ...settle(receivedAt)]
    },
    setStandings(standings, now) {
      count(now)
      const before = working
      working = new Map(standings.filter((standing) => standing.working && standing.provides.includes('positions')).map((standing) => [standing.id, standing]))
      for (const id of working.keys()) if (!before.has(id)) answeredAt.set(id, now) // it works because it has just answered
      return settle(now)
    },
    tick(now) { count(now); return settle(now) },
    tracks: () => shown,
    clockSuspect: (sourceId) => clocks.get(sourceId)?.suspect() ?? false,
  }
}

// Everything about the motion comes from this one report. `before` only tells whether the aircraft moved.
const positionOf = (row: PositionReport, source: string, observedAt: Ms, receivedAt: Ms, before: AcceptedPosition | undefined): AcceptedPosition => {
  const { lat, lon, ground, method = 'other', altBaroFt, altGeomHaeFt, groundSpeedKt, trackDeg, trueHeadingDeg } = row
  const verticalRateFpm = row.baroRateFpm ?? row.geomRateFpm
  return {
    observedAt, receivedAt, movedAt: before?.lat === lat && before.lon === lon ? before.movedAt : observedAt, source, method, lat, lon, ground,
    ...(altBaroFt === undefined ? {} : { altBaroFt }), ...(altGeomHaeFt === undefined ? {} : { altGeomHaeFt }),
    ...(groundSpeedKt === undefined ? {} : { groundSpeedKt }), ...(trackDeg === undefined ? {} : { trackDeg }),
    ...(trueHeadingDeg === undefined ? {} : { trueHeadingDeg }), ...(verticalRateFpm === undefined ? {} : { verticalRateFpm }),
  }
}
