// Lets createTestApp end an app without closing it.
import type { Clock } from '@msp-live/model'
import type { Fetch, Storage } from '@msp-live/server'

export interface World { clock: Clock; fetch: Fetch; storage: Storage; log(line: string): void }

// What one run of the app gets of the world. After end() its timers are gone, its requests are cut off and it writes
// nothing, as when a process is killed, though its objects are still in memory.
export function createLife({ clock, fetch, storage, log }: World): World & { end(): void } {
  const died = new AbortController()
  const timers = new Set<() => void>()
  const alive = <A extends unknown[]>(act: (...args: A) => void) => (...args: A): void => { if (!died.signal.aborted) act(...args) }
  const lifeClock: Clock = {
    now: clock.now,
    setTimer(fn, delayMs) {
      if (died.signal.aborted) return () => {}
      const cancel = clock.setTimer(() => { timers.delete(stop); fn() }, delayMs)
      const stop = (): void => { timers.delete(stop); cancel() }
      timers.add(stop)
      return stop
    },
  }
  const lifeStorage: Storage = {
    list: () => storage.list(), read: (name) => storage.read(name),
    write: alive((name, data) => storage.write(name, data)),
    rename: alive((from, to) => storage.rename(from, to)),
    remove: alive((name) => storage.remove(name)),
  }
  return {
    clock: lifeClock, storage: lifeStorage, log: alive(log),
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.any([init.signal, died.signal]) }),
    end() {
      died.abort()
      for (const stop of [...timers]) stop()
    },
  }
}
