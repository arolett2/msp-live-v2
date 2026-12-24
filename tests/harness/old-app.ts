import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { constants, cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

// Private tests only. Copies OLD_APP without its data folder and with a link to its installed packages, into a
// temporary folder outside the repository, and starts it there on a free port with BOARD=0, FEED_URLS set to
// `feedUrl` and HISTORY_DIR in the same temporary folder. Never runs it in place.
export interface OldApp { url: string; folder: string; close(): Promise<void> }

const NOT_COPIED = new Set(['data', 'node_modules', '.git'])
const START_MS = 30_000, TRIES = 5
const GUARD = new URL('./no-network.ts', import.meta.url).href

export const startOldApp = async ({ feedUrl }: { feedUrl: string }): Promise<OldApp> => {
  const from = oldAppFile(''), folder = mkdtempSync(join(realpathSync(tmpdir()), 'old-app-'))
  let running: ChildProcess | undefined
  const remove = (): void => { running?.kill('SIGKILL'); rmSync(folder, { recursive: true, force: true }) }
  process.once('exit', remove)
  try {
    const app = join(folder, 'app')
    cpSync(from, app, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (path) => !NOT_COPIED.has(relative(from, path)) })
    symlinkSync(join(from, 'node_modules'), join(app, 'node_modules'))
    for (let attempt = 1; ; attempt++) {
      // It takes port 0 for "not set" and then its owner's port, so it must be told a number. Another program can take
      // that port in between; the old app then ends, and gets another.
      const port = await freePort(), url = `http://127.0.0.1:${port}`
      const child = running = spawn(process.execPath, ['--import', GUARD, 'server.mjs'], {
        cwd: app, stdio: ['ignore', 'pipe', 'pipe'],
        // Only these: a setting in the environment of the test must not reach it. RECORD=0: nothing asks the feed but its page.
        env: { PATH: process.env['PATH'], PORT: String(port), BOARD: '0', RECORD: '0', FEED_URLS: feedUrl, HISTORY_DIR: join(folder, 'history') },
      })
      const ended = once(child, 'close')
      let output = ''
      for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (part) => { output += String(part) })
      const listens = await new Promise<boolean>((resolve) => {
        const late = setTimeout(() => resolve(false), START_MS), done = (it: boolean): void => { clearTimeout(late); resolve(it) }
        child.stdout!.on('data', () => { if (output.includes(`http://localhost:${port}`)) done(true) })
        ended.then(() => done(false), () => done(false))
      })
      if (listens) return {
        url, folder,
        async close() {
          child.kill('SIGTERM')
          await ended
          process.off('exit', remove)
          remove()
          const blocked = output.match(/^outgoing connection blocked: .*$/m)
          if (blocked) throw new Error(`the old app: ${blocked[0]}`)
        },
      }
      child.kill('SIGKILL')
      await ended.catch(() => {})
      if (!output.includes('EADDRINUSE') || attempt === TRIES) throw new Error(`the old app does not start:\n${output}`)
    }
  } catch (error) {
    process.off('exit', remove)
    remove()
    throw error
  }
}
export const oldAppFile = (path: string): string => { // to read a recording; throws when OLD_APP is not set
  const root = process.env['OLD_APP']
  if (!root) throw new Error('OLD_APP is not set: this test needs the folder of the old app')
  return join(root, path)
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return port
}
