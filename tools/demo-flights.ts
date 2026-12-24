// Plays two recorded flights of one aircraft, a take-off and its return, without live traffic and without any real data.
//
//   npm run demo:flights
//
// Takes any free port, or the one in PORT. The flights are made up when it starts and kept in memory: nobody is asked for
// anything, no live traffic is recorded, and the history on disk is neither read nor changed.
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Ms } from '@msp-live/model'
import { recordedMovementWords } from '@msp-live/model'
import { createApp, loadConfig, loadPack, recordScenario, systemClock } from '@msp-live/server'
import { writeLink } from '@msp-live/viewer'
import { buildViewer } from '@msp-live/viewer/build'
import { createScenario } from '../sources/simulator/index.ts'

const HISTORY_MS = 3 * 3_600_000       // it is back two and a half hours after it left

const root = fileURLToPath(new URL('..', import.meta.url)), clock = systemClock(), log = (line: string): void => console.log(line)
try {
  const { config } = loadConfig(undefined, { PORT: process.env['PORT'] || '0' })
  const pack = loadPack(join(root, 'airports', config.airport)), pagesDir = join(root, 'dist')
  await buildViewer(pagesDir)
  const app = createApp({
    config, devMode: false, epoch: 'demo', pack, sources: [], clock, log, pagesDir, cesiumDir: join(root, 'node_modules/cesium/Build/Cesium'),
    fetch: () => Promise.reject(new Error('the demo asks nobody')), visuals: [{ dir: join(root, 'visuals'), origin: 'public' }],
  })
  const history = app.history!, to: Ms = Math.floor(clock.now() / 1000) * 1000 // history is on unless the settings say otherwise
  await recordScenario(history, { pack, createScenario, name: 'round-trip', from: to - HISTORY_MS, to, everyMs: 1000, warmMs: 0 })
  const { url } = await app.listen()
  log(`Two recorded flights of one aircraft, all made up. No live traffic. ${url}`)
  for (const movement of history.movements().reverse()) log(`${recordedMovementWords(movement).text.padEnd(9)}  ${url}/${writeLink({ flight: movement.id })}`)
  log('Ctrl+C stops it.')
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close().finally(() => process.exit(0)) })
} catch (error) {
  console.error((error as Error).message)
  process.exit(1)                      // also when the port is taken: the app is running by then
}
