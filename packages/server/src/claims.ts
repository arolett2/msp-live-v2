// The newest good schedule, weather, bulletins and links from each source, and which of them to use now.
import { SCHEDULE_STALE_MS, WEATHER_STALE_MS, indexSchedule } from '@msp-live/engine'
import { isSafeLink } from '@msp-live/model'
import type { AirportInfoReply, AirportPack, Batch, Bulletin, Clock, Kind, Ms, Resolved, ScheduleRow, WeatherReport } from '@msp-live/model'
import type { ScheduleClaim, ScheduleIndex, WeatherClaim } from '@msp-live/engine'
import type { ConfiguredSource } from './plugins.ts'
import type { ReceivedBatch, SourceStanding } from './scheduler.ts'

// Of several usable sources of a kind, the first in `priority`, then by id. Content is as old as `readAt`, else
// receivedAt. A stream's batch adds to what it sent before; a poll's replaces it.
export interface Claims {
  batch(received: ReceivedBatch): void
  setStandings(standings: SourceStanding[]): void
  schedule(): ScheduleClaim            // 'ok' while the last good copy is young enough, even if the source now fails
  weather(): WeatherClaim | undefined  // undefined when missing or over 90 min old
  weatherReply(): Resolved<WeatherReport>
  bulletins(): Pick<AirportInfoReply, 'bulletins' | 'bulletinsState'> // issued and updated under 90 min ago (js/ground-data.mjs:66-76)
  links(): AirportInfoReply['links']   // the pack's, then the sources'; unsafe addresses left out
  dataAt(sourceId: string): number | undefined
}

// A standing does not tell a source that has failed from one that has not answered yet; its health does. The app adds it.
export interface ClaimStanding extends SourceStanding { starting?: boolean }

const BULLETIN_STALE_MS = 90 * 60_000, CLOCK_SLACK_MS = 60_000
const ROW_KEPT_MS = 24 * 3_600_000     // a stream's rows are kept this long past their time; none matches an aircraft by then

interface Copy {                       // what one source said last, kind by kind
  readAt: Partial<Record<Kind, Ms>>
  rows: ScheduleRow[]; index: ScheduleIndex
  saidAt?: Map<string, Ms>             // of a stream: when each row was last sent
  weather?: WeatherReport
  bulletins: Bulletin[]
  links: AirportInfoReply['links']
}

export const createClaims = (options: { pack: AirportPack; sources: ConfiguredSource[]; priority: Partial<Record<string, string[]>>; clock: Clock }): Claims => {
  const { pack, priority, clock } = options
  const enabled = options.sources.filter((one) => one.enabled).map((one) => one.source)
  const staleAfter = new Map(enabled.map((source) => [source.id, (source.mode === 'poll' ? source.staleAfterMs : undefined) ?? Infinity]))
  const copies = new Map<string, Copy>()
  let standings = new Map<string, ClaimStanding>()

  // Those that give a kind, the one to believe first in front. A standby at rest comes last: its copy is an old one.
  const givers = (kind: Kind): string[] => {
    const place = (id: string): number => { const i = priority[kind]?.indexOf(id) ?? -1; return i < 0 ? Infinity : i }
    const resting = (id: string): number => (standings.get(id)?.active === false ? 1 : 0)
    return enabled.filter((source) => (source.provides as Kind[]).includes(kind)).map((source) => source.id).sort((a, b) =>
      resting(a) - resting(b) || (place(a) === place(b) ? 0 : place(a) - place(b)) || (a < b ? -1 : 1))
  }
  // What each source said of a kind, in that order. `isOld`: the plugin itself says not to use it any more.
  const said = (kind: Kind) => givers(kind).flatMap((source) => {
    const copy = copies.get(source), readAt = copy?.readAt[kind]
    return copy && readAt !== undefined ? [{ source, copy, readAt, isOld: clock.now() - readAt > staleAfter.get(source)! }] : []
  })
  const whyNothing = (kind: Kind): 'source-off' | 'pending' | 'source-down' => {
    const ids = givers(kind)
    return ids.length === 0 ? 'source-off' : ids.some((id) => standings.get(id)?.starting) ? 'pending' : 'source-down'
  }
  const reports = () => said('weather').flatMap(({ source, copy: { weather }, isOld }) =>
    weather ? [{ source, report: weather, isOld: isOld || clock.now() - weather.observedAt > WEATHER_STALE_MS }] : [])
  const weather = (): WeatherClaim | undefined => {
    const found = reports().find(({ isOld }) => !isOld)
    return found && { source: found.source, report: found.report }
  }
  // The feed may send the same bulletin again and again, so the time of issue counts as well as that of the update.
  const isCurrent = ({ issuedAt, updatedAt }: Bulletin): boolean => [issuedAt, updatedAt].every((t) => {
    const age = clock.now() - t
    return age >= -CLOCK_SLACK_MS && age < BULLETIN_STALE_MS
  })

  return {
    batch({ source, mode, receivedAt, batch }) {
      const readAt = Math.min(batch.readAt ?? receivedAt, receivedAt), adds = mode === 'stream'
      let copy = copies.get(source)
      if (!copy) copies.set(source, copy = { readAt: {}, rows: [], index: new Map(), bulletins: [], links: [] })
      // A kind that is not in the batch is not news. An empty list is.
      const joined = <T>(before: T[], news: T[], key: (item: T) => string): T[] =>
        adds ? [...new Map([...before, ...news].map((item) => [key(item), item])).values()] : news
      const { schedule, weather: report, bulletins, links } = batch
      if (schedule) {
        copy.rows = joined(copy.rows, schedule, (row) => row.rowId)
        if (adds) {
          copy.rows = copy.rows.filter((row) => receivedAt - row.scheduledAt < ROW_KEPT_MS)
          const now = new Set(schedule.map((row) => row.rowId)), before = copy.saidAt
          copy.saidAt = new Map(copy.rows.map(({ rowId }) => [rowId, now.has(rowId) ? readAt : before!.get(rowId)!]))
        }
        copy.index = indexSchedule(copy.rows)
      }
      if (report && !(adds && copy.weather && copy.weather.observedAt > report.observedAt)) copy.weather = report
      if (bulletins) copy.bulletins = joined(copy.bulletins, bulletins, (bulletin) => bulletin.channel)
      if (links) copy.links = joined(copy.links, links, (link) => link.id)
      for (const kind of ['positions', 'schedule', 'weather', 'bulletins', 'links'] satisfies (keyof Batch)[]) if (batch[kind]) copy.readAt[kind] = readAt
    },
    setStandings(next) { standings = new Map(next.map((standing) => [standing.id, standing])) },
    schedule() {
      const found = said('schedule'), fresh = found.find(({ isOld, readAt }) => !isOld && clock.now() - readAt <= SCHEDULE_STALE_MS)
      if (fresh) return { state: 'ok', source: fresh.source, asOf: fresh.readAt, index: fresh.copy.index, ...(fresh.copy.saidAt ? { saidAt: fresh.copy.saidAt } : {}) }
      const [last] = found.sort((a, b) => b.readAt - a.readAt)
      if (last) return { state: 'stale', source: last.source, asOf: last.readAt }
      return { state: whyNothing('schedule') }
    },
    weather,
    weatherReply() {
      const found = weather()
      if (found) return { state: 'known', value: found.report, basis: 'reported', source: found.source, asOf: found.report.observedAt }
      const observed = reports().map(({ report }) => report.observedAt), why = whyNothing('weather')
      if (observed.length) return { state: 'unknown', reason: 'stale', asOf: Math.max(...observed) }
      // One that answers and has no report is not one that is down.
      return { state: 'unknown', reason: why === 'source-down' && givers('weather').some((id) => standings.get(id)?.working) ? 'not-found' : why }
    },
    bulletins() {
      for (const { source, copy, isOld } of said('bulletins')) {
        const current = isOld ? [] : copy.bulletins.filter(isCurrent)
        if (current.length) return { bulletinsState: 'ok', bulletins: current.map((value) => ({ value, basis: 'reported', source, asOf: value.updatedAt })) }
      }
      const ids = givers('bulletins')
      return { bulletinsState: ids.length === 0 ? 'source-off' : ids.some((id) => standings.get(id)?.working) ? 'none-current' : 'source-down', bulletins: [] }
    },
    links: () => [...pack.links, ...said('links').flatMap(({ copy, isOld }) => (isOld ? [] : copy.links))].filter(({ url }) => isSafeLink(url)),
    dataAt(sourceId) {
      const times = Object.values(copies.get(sourceId)?.readAt ?? {})
      return times.length ? Math.max(...times) : undefined
    },
  }
}
