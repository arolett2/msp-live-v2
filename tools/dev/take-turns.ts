// One full run at a time in all worktrees of this repository. Each uses every processor, and two at once make each
// other's tests run out of time. A run of single tests (--only) does not wait. In a clone of its own it never waits, nor in
// a folder inside a worktree: that is a small repository of a unit test, and the full run it belongs to has the turn.
import { execFileSync } from 'node:child_process'
import { linkSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const isRunning = (pid: number): boolean => {
  try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}

/** Waits until no other run holds the turn, and holds it until this process ends. */
export async function takeTurn(root: string, say: (text: string) => void, everyMs = 2000): Promise<void> {
  let folder: string
  try {
    const [top, common] = execFileSync('git', ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n') as [string, string]
    if (realpathSync(top) !== realpathSync(root)) return
    folder = common
  } catch { return } // not a git repository: nobody to wait for
  const turn = join(folder, 'verify-turn'), mine = `${turn}.${process.pid}`
  // A link appears whole or not at all, so nobody ever reads a file without its number.
  writeFileSync(mine, String(process.pid))
  try {
    for (let told = false; ; ) {
      try { linkSync(mine, turn); break } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return }
      let holder = 0
      try { holder = Number(readFileSync(turn, 'utf8')) } catch { continue } // it has just ended
      if (!isRunning(holder)) { rmSync(turn, { force: true }); continue }
      if (!told) say(`Another full run (process ${holder}) is under way; this one starts when it ends.`)
      told = true
      await sleep(everyMs)
    }
  } finally { rmSync(mine, { force: true }) }
  process.on('exit', () => {
    try { if (readFileSync(turn, 'utf8') === String(process.pid)) rmSync(turn) } catch { /* it is gone already */ }
  })
}
