// Made-up traffic as a normal positions source, so it goes through the real pipeline.
import { notBuilt } from '@msp-live/model'
import { defineSource } from '@msp-live/source-kit'

export { createScenario } from './scenario.ts'

export default defineSource({
  interfaceVersion: 1, id: 'simulator', name: 'Simulated traffic', provides: ['positions'], simulated: true, mode: 'poll',
  limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 3000 },
  terms: { attribution: 'Simulated traffic', use: 'any', mayRecord: true, mayRedistribute: true },
  intervalMs: 1000, idleIntervalMs: 10000,
  config: { scenario: { type: 'string', default: 'rush' }, seed: { type: 'number', default: 7 } },
  // The scenario starts at the first poll and belongs to the `config` object it was started with.
  poll: async () => notBuilt('simulator poll'),
})
