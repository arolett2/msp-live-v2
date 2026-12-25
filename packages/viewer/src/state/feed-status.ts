// The words for how fresh the data is. A lost server, failing sources and quiet skies are three different things.
import type { Ms, SourceHealth } from '@msp-live/model'
import { agoWords, sourceErrorWords } from '@msp-live/model'
import type { StoreState } from './store.ts'

/** The source named in the line: every positions source that gave a good answer in the last 20 s, in the server's
 * order, joined with ' + '. */
export interface FeedStatus {
  level: 'connecting' | 'live' | 'delayed' | 'old' | 'replay'
  text: string
  tooltip: string
  banner?: { kind: 'sources-failing' | 'server-lost' | 'bad-rows'; text: string; tooltip: string }
  /** True when positions are held: slower fade, page marked stale. */
  failing: boolean
}

const LIVE_MS = 6000, DELAYED_MS = 20_000
const FAILING_MS = 10_000              // without good positions
const BAD_ROWS_MS = 15_000             // how long the notice stays
const SCHEDULE_MS = 15 * 60_000        // the server uses no older copy
const TOOLTIP = 'Flight data feed status'

const gives = (sources: SourceHealth[], kind: SourceHealth['provides'][number]): SourceHealth[] => sources.filter(({ provides }) => provides.includes(kind))
const agePlain = (ageMs: Ms): string => ageMs < 90_000 ? `${Math.round(ageMs / 1000)} s` : `${Math.round(ageMs / 60_000)} min`

// Switched on, asked, and without a copy that may still be used. One that has not answered yet is not missed.
const scheduleMissing = (sources: SourceHealth[], now: Ms): boolean => {
  const asked = gives(sources, 'schedule').filter(({ state }) => state !== 'off' && state !== 'standby')
  return asked.length > 0 && !asked.some(({ state, dataAt }) => state === 'starting' || (dataAt !== undefined && now - dataAt <= SCHEDULE_MS))
}

const badRows = (sources: SourceHealth[], now: Ms): FeedStatus['banner'] => {
  const [latest] = sources.flatMap(({ name, rejectedRows }) => rejectedRows && now - rejectedRows.at < BAD_ROWS_MS ? [{ name, ...rejectedRows }] : []).sort((a, b) => b.at - a.at)
  return latest && { kind: 'bad-rows', text: `Bad data from feed – ${latest.count} ${latest.count === 1 ? 'entry' : 'entries'} skipped`, tooltip: `Details: ${latest.name}: ${latest.sample}` }
}

/** With no good answer ever, the banner is there as soon as an error is known: only the page knows when it was opened. */
export function feedStatus(state: StoreState, now: Ms): FeedStatus {
  if (state.replay) return { level: 'replay', text: 'Replay · recorded traffic, not live', tooltip: TOOLTIP, failing: false }
  const { live, connection } = state, sources = live ? gives(live.sources, 'positions') : [], lastOkAt = live?.positions.lastOkAt
  const age = lastOkAt === undefined ? undefined : Math.max(0, now - lastOkAt)
  const errors = sources.flatMap(({ name, state, lastError }) => lastError && (state === 'failing' || state === 'resting') ? [`${name} ${sourceErrorWords(lastError)}`] : []).join(', ')
  const suspect = sources.filter(({ clockSuspect }) => clockSuspect).map(({ name }) => `the clock of ${name} seems wrong`)
  // It stays 'lost' while it tries again. 'connecting' is a page or a hidden tab that has just been opened.
  const lost = connection.state === 'lost'
  const down = lost || (live !== undefined && !live.positions.ok)

  let level: FeedStatus['level'], text: string
  if (age === undefined) [level, text] = errors || connection.state === 'lost' ? ['old', 'No data yet'] : ['connecting', 'Connecting…']
  else if (age < LIVE_MS) {
    const answered = sources.filter((source) => source.lastOkAt !== undefined && now - source.lastOkAt <= DELAYED_MS).map(({ name }) => name).join(' + ')
    level = 'live'
    text = `${live?.simulated ? 'Simulated' : 'Live'} · updated ${(age / 1000).toFixed(1)}s ago${live?.simulated ? '' : ` · ${answered}`}`
  } else if (age < DELAYED_MS) [level, text] = ['delayed', `Delayed · last update ${Math.round(age / 1000)}s ago`]
  else [level, text] = ['old', `No update for ${agePlain(age)}`]
  if (live && !live.simulated && age !== undefined && age < DELAYED_MS && scheduleMissing(live.sources, now)) text += ' · flight schedule unavailable, routes are estimates'

  const failing = down && age !== undefined && age > FAILING_MS
  let banner = badRows(sources, now)
  if (failing || (age === undefined && (connection.state === 'lost' || errors))) {
    const retryAt = lost ? connection.retryAt : live?.positions.retryAt, retryS = Math.max(0, Math.ceil(((retryAt ?? now) - now) / 1000))
    banner = {
      kind: lost ? 'server-lost' : 'sources-failing',
      text: `${lost ? 'Lost contact with the server' : 'Live feeds not responding'} – ${age === undefined ? 'no data yet' : 'showing last known positions'} · retrying in ${retryS}s`,
      tooltip: `Details: ${(!lost && errors) || 'no response'}${age === undefined ? '' : ` · last good data ${agoWords(age)}`}`,
    }
  }
  const notes = [errors && `Last error: ${errors}`, ...suspect].filter(Boolean).join(' · ')
  return { level, text, tooltip: notes || TOOLTIP, ...(banner && { banner }), failing }
}

/** True while the page can't say who is there: no good positions yet, or not any more. A replay waits for nobody. */
export const isWaiting = (state: StoreState, now: Ms): boolean => !state.replay && (state.live?.positions.lastOkAt === undefined || feedStatus(state, now).failing)

/** True once, for the first picture with good positions after more than 10 s without: sources failing, or the server
 * lost. That is MotionFrame.easeFast. After a hidden tab the jump comes first, and this is false. */
export interface RecoveryWatch { next(state: StoreState, now: Ms, jump: boolean): boolean }
export function createRecoveryWatch(): RecoveryWatch {
  let last: Ms | undefined
  return {
    // Measured between good answers, not by `now`: the picture in hand may be the late one.
    next({ live, replay }, _now, jump) {
      const before = last, good = live?.positions.lastOkAt
      last = good ?? last
      return before !== undefined && good !== undefined && good - before > FAILING_MS && !jump && !replay
    },
  }
}
