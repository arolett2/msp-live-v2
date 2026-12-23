// npm start. The one server file that uses the real clock, network, environment and process.
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { StartupError } from './config.ts'
import { systemClock } from './clock.ts'
import { start } from './start.ts'

try {
  const { close } = await start({
    root: fileURLToPath(new URL('../../../', import.meta.url)),
    // Step 5 adds: buildPages: buildViewer, from '@msp-live/viewer/build'
    epoch: randomUUID(),
    args: process.argv.slice(2),
    env: process.env,
    clock: systemClock(),
    fetch: (url, init) => fetch(url, init),
    log: (line) => console.log(line),
  })
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void close().finally(() => process.exit(0)) })
} catch (error) {
  console.error(error instanceof StartupError ? error.message : error)
  process.exit(1)
}
