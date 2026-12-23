import { notBuilt } from '@msp-live/model'
import type { Batch, Bulletin, LookupSource, Ms, PollSource, PositionReport, RouteInfo, ScheduleRow, StreamSource, WeatherReport } from '@msp-live/model'
import type { Scenario } from '@msp-live/source-kit'

export interface SampleSourceOptions {
  id?: string
  intervalMs?: number                  // default 2000
  idleIntervalMs?: number              // default 10000
  mayRecord?: boolean                  // default true
  simulated?: true                     // default absent: the app must treat it as real traffic
}
// A scenario as an ordinary positions source. It answers from memory, without a request. Compare with a second
// scenario made with the same arguments, or with this one: truths may be asked for the last 120 s.
export const scenarioSource = (scenario: Scenario, options?: SampleSourceOptions & { receiver?: string }): PollSource => notBuilt('scenarioSource')

// A source whose answers the test sets. `fail` makes the next polls throw until it is cleared.
export interface ControlledSource<S> { source: S; answer: (now: Ms) => Batch | Promise<Batch>; fail?: Error | undefined; polls: Ms[] }
export const controlledSource = (answer: (now: Ms) => Batch | Promise<Batch>, options?: SampleSourceOptions & Partial<Omit<PollSource, 'poll' | 'mode'>>): ControlledSource<PollSource> => notBuilt('controlledSource')
export const pushedSource = (options?: SampleSourceOptions & Partial<Omit<StreamSource, 'stream' | 'mode'>>): { source: StreamSource; push(batch: Batch): void; end(error?: Error): void } => notBuilt('pushedSource')

export const scheduleSource = (rows: () => ScheduleRow[], options?: SampleSourceOptions): ControlledSource<PollSource> => notBuilt('scheduleSource')
export const weatherSource = (report: () => WeatherReport, options?: SampleSourceOptions): ControlledSource<PollSource> => notBuilt('weatherSource')
export const bulletinSource = (bulletins: () => Bulletin[], options?: SampleSourceOptions): ControlledSource<PollSource> => notBuilt('bulletinSource')
// With `url` it makes one ctx.fetch for each question, so that limits, failures and counts can be tested.
export const routeSource = (routes: Record<string, RouteInfo>, options?: { id?: string; url?: string } & Partial<Pick<LookupSource, 'limits' | 'cache' | 'terms'>>): { source: LookupSource; asked: string[] } => notBuilt('routeSource')

export const report = (values: Partial<PositionReport> & Pick<PositionReport, 'aircraftId' | 'observedAt'>): PositionReport => notBuilt('report') // the rest: level flight near the field
