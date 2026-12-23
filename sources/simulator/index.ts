// Made-up traffic as a normal positions source, so it goes through the real pipeline.
import { defineSource, isScenarioName, SCENARIOS } from '@msp-live/source-kit'
import type { Scenario } from '@msp-live/source-kit'
import type { ConfigValues, Ms, SourceContext } from '@msp-live/model'
import { createScenario } from './scenario.ts'

export { createScenario }

// The scenario starts at the first poll and belongs to the `config` object it was started with.
const running = new WeakMap<ConfigValues, { scenario: Scenario; at: Ms }>()
const start = ({ config, pack, now }: SourceContext): { scenario: Scenario; at: Ms } => {
  const name = String(config.scenario), seed = Number(config.seed)
  if (!isScenarioName(name)) throw new Error(`There is no scenario "${name}". There are: ${SCENARIOS.join(', ')}.`)
  const run = { scenario: createScenario(name, seed, pack, { startMs: now() }), at: now() }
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
    run.at = Math.max(run.at, ctx.now()) // a computer's clock can be set back a little; made-up time cannot
    return run.scenario.batch(run.at)
  },
})
