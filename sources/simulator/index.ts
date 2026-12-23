// Made-up traffic as a normal positions source, so it goes through the real pipeline.
import { defineSource, isScenarioName, SCENARIOS } from '@msp-live/source-kit'
import type { Scenario } from '@msp-live/source-kit'
import type { ConfigValues, Ms, SourceContext } from '@msp-live/model'
import { createScenario } from './scenario.ts'

export { createScenario }

// The scenario starts at the first poll and belongs to the `config` object it was started with. `at` is its own time,
// which falls behind the clock after a long pause; `polledAt` is the clock's.
interface Run { scenario: Scenario; at: Ms; polledAt: Ms }
const running = new WeakMap<ConfigValues, Run>()
// Every missed half second is worked out in one go, while the server answers nobody: eight hours of `rush` took 34 s.
// Five minutes take a third of a second, and are longer than any outage worth playing in full.
const CATCH_UP_MS = 5 * 60_000
const start = ({ config, pack, now }: SourceContext): Run => {
  const name = String(config.scenario), seed = Number(config.seed)
  if (!isScenarioName(name)) throw new Error(`There is no scenario "${name}". There are: ${SCENARIOS.join(', ')}.`)
  const run = { scenario: createScenario(name, seed, pack, { startMs: now() }), at: now(), polledAt: now() }
  running.set(config, run)
  return run
}

export default defineSource({
  interfaceVersion: 1, id: 'simulator', name: 'Simulated traffic', provides: ['positions'], simulated: true, mode: 'poll',
  limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 3000 },
  terms: { attribution: 'Simulated traffic', use: 'any', mayRecord: true, mayRedistribute: true },
  intervalMs: 1000, idleIntervalMs: 10000,
  config: { scenario: { type: 'string', default: 'rush' }, seed: { type: 'number', default: 7 } },
  poll: async (ctx) => {
    const run = running.get(ctx.config) ?? start(ctx)
    const now = ctx.now()
    // A computer's clock can be set back a little; made-up time cannot.
    run.at += Math.min(Math.max(0, now - run.polledAt), CATCH_UP_MS)
    run.polledAt = now
    const batch = run.scenario.batch(run.at), behindMs = now - run.at
    if (behindMs === 0) return batch
    return {
      ...batch,
      ...(batch.providerNow === undefined ? {} : { providerNow: batch.providerNow + behindMs }),
      ...(batch.positions && { positions: batch.positions.map((r) => ({ ...r, observedAt: r.observedAt + behindMs })) }),
    }
  },
})
