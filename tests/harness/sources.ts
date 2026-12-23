import type { Batch, Bulletin, Kind, LookupSource, Ms, PollSource, PositionReport, RouteInfo, ScheduleRow, StreamSource, WeatherReport } from '@msp-live/model'
import type { Scenario } from '@msp-live/source-kit'
import { testPack } from './test-app.ts'

export interface SampleSourceOptions {
  id?: string
  intervalMs?: number                  // default 2000
  idleIntervalMs?: number              // default 10000
  mayRecord?: boolean                  // default true
  simulated?: true                     // default absent: the app must treat it as real traffic
}

const terms = { attribution: 'Invented for a test', use: 'any', mayRecord: true, mayRedistribute: true } as const

// What every sample source has. The sources that answer from memory make no request, so their limits never matter.
function base<K extends Kind>(id: string, provides: K[], options: SampleSourceOptions) {
  return {
    interfaceVersion: 1 as const, id: options.id ?? id, name: `Sample ${options.id ?? id}`, provides,
    ...(options.simulated ? { simulated: true as const } : {}),
    limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 3000 },
    terms: { ...terms, mayRecord: options.mayRecord ?? true },
  }
}
const timing = (options: SampleSourceOptions) => ({ intervalMs: options.intervalMs ?? 2000, idleIntervalMs: options.idleIntervalMs ?? 10_000 })

// A scenario as an ordinary positions source. It answers from memory, without a request. Compare with a second
// scenario made with the same arguments, or with this one: truths may be asked for the last 120 s.
// With `receiver`, the id is the receiver's unless `id` is given, and a receiver that hears only a part is `partial`.
export const scenarioSource = (scenario: Scenario, options: SampleSourceOptions & { receiver?: string } = {}): PollSource => {
  const receiver = scenario.receivers.find((candidate) => candidate.id === (options.receiver ?? scenario.receivers[0]?.id))
  if (!receiver) throw new Error(`the scenario ${scenario.name} has no receiver "${options.receiver}"`)
  return {
    ...base(options.receiver ?? 'scenario', ['positions'], options), ...timing(options), mode: 'poll',
    config: { partial: { type: 'boolean', default: receiver.partial } },
    poll: async ({ now }) => scenario.batch(now(), receiver.id),
  }
}

// A source whose answers the test sets. `fail` makes the next polls throw until it is cleared.
export interface ControlledSource<S> { source: S; answer: (now: Ms) => Batch | Promise<Batch>; fail?: Error | undefined; polls: Ms[] }
export const controlledSource = (answer: (now: Ms) => Batch | Promise<Batch>, options: SampleSourceOptions & Partial<Omit<PollSource, 'poll' | 'mode'>> = {}): ControlledSource<PollSource> =>
  controlled('controlled', ['positions'], answer, options)

function controlled(id: string, provides: Kind[], answer: (now: Ms) => Batch | Promise<Batch>, options: SampleSourceOptions & Partial<Omit<PollSource, 'poll' | 'mode'>>): ControlledSource<PollSource> {
  const { mayRecord: _, ...given } = options
  const control: ControlledSource<PollSource> = {
    answer, polls: [],
    source: {
      ...base(id, provides, options), ...timing(options), ...given, mode: 'poll',
      async poll({ now }) {
        control.polls.push(now())
        if (control.fail) throw control.fail
        return control.answer(now())
      },
    },
  }
  return control
}

// push() and end() act on the stream the app has open now, and throw when it has none: what they say would be lost.
export const pushedSource = (options: SampleSourceOptions & Partial<Omit<StreamSource, 'stream' | 'mode'>> = {}): { source: StreamSource; push(batch: Batch): void; end(error?: Error): void } => {
  const { mayRecord: _, intervalMs: _i, idleIntervalMs: _d, ...given } = options
  let open: { emit(batch: Batch): void; end(error?: Error): void } | undefined
  const current = () => {
    if (!open) throw new Error('the app has no stream open from this source')
    return open
  }
  return {
    source: {
      ...base('pushed', ['positions'], options), ...given, mode: 'stream',
      stream: ({ signal }, emit) => new Promise((resolve, reject) => {
        const mine = {
          emit,
          end(error?: Error) {
            if (open === mine) open = undefined
            if (error) reject(error)
            else resolve()
          },
        }
        if (signal.aborted) { resolve(); return }
        open = mine
        signal.addEventListener('abort', () => mine.end(), { once: true })
      }),
    },
    push: (batch) => current().emit(batch),
    end: (error) => current().end(error),
  }
}

export const scheduleSource = (rows: () => ScheduleRow[], options: SampleSourceOptions = {}): ControlledSource<PollSource> => controlled('schedule', ['schedule'], () => ({ schedule: rows() }), options)
export const weatherSource = (report: () => WeatherReport, options: SampleSourceOptions = {}): ControlledSource<PollSource> => controlled('weather', ['weather'], () => ({ weather: report() }), options)
export const bulletinSource = (bulletins: () => Bulletin[], options: SampleSourceOptions = {}): ControlledSource<PollSource> => controlled('bulletins', ['bulletins'], () => ({ bulletins: bulletins() }), options)
// With `url` it makes one ctx.fetch for each question, so that limits, failures and counts can be tested. The request
// goes to `url` as it is; the answer still comes from `routes`.
export const routeSource = (routes: Record<string, RouteInfo>, options: { id?: string; url?: string } & Partial<Pick<LookupSource, 'limits' | 'cache' | 'terms'>> = {}): { source: LookupSource; asked: string[] } => {
  const { id = 'routes', url, ...given } = options
  const asked: string[] = []
  const source: LookupSource = {
    ...base(id, ['route'], {}), provides: ['route'], cache: { foundMs: 6 * 3_600_000, unknownMs: 6 * 3_600_000, errorMs: 60_000 }, ...given, mode: 'lookup',
    async lookup({ fetch }, { callsign }) {
      asked.push(callsign)
      if (url !== undefined) {
        const reply = await fetch(url)
        if (!reply.ok) throw new Error(`HTTP ${reply.status}`)
      }
      return Object.hasOwn(routes, callsign) ? { found: routes[callsign]! } : { unknown: true }
    },
  }
  return { source, asked }
}

// The rest: level flight 10 nm north of the made-up airport, 5,000 ft above it, eastbound.
export const report = (values: Partial<PositionReport> & Pick<PositionReport, 'aircraftId' | 'observedAt'>): PositionReport => {
  const { center, elevationMslFt } = field ??= testPack('testfield')
  return {
    lat: center.lat + 10 / 60, lon: center.lon, ground: 'air', altBaroFt: elevationMslFt + 5000, baroRateFpm: 0,
    groundSpeedKt: 250, trackDeg: 90, method: 'adsb', ...values,
  }
}
let field: ReturnType<typeof testPack> | undefined
