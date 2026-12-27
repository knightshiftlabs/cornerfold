// An engine that runs beside the page, in a worker, and may one day not answer. Whoever waits for it would then wait for
// good, with Cornerfold busy until it was reloaded. So each wait here can end three ways: with the answer; with Cancel,
// which shuts the engine down; or after a time no ordinary step takes, when the engine is replaced and asked once more.
import { onStop, TOO_SLOW } from './cancel'

class StuckError extends Error {}

/** How long the first try may take, and then the second, for a file that is merely slow. */
const LIMITS = [45_000, 3 * 60_000]

export function restartable<E>(start: () => E, stop: (engine: E) => void, usual: readonly number[] = LIMITS) {
  interface Running {
    engine: E
    /** Rejects when this engine is shut down, for everyone still waiting on it. */
    gone: Promise<never>
    end: (why: Error) => void
  }
  let now: Running | null = null
  const running = () => {
    if (now) return now
    let end = (_: Error) => {}
    const gone = new Promise<never>((_, reject) => (end = reject))
    gone.catch(() => {}) // it is fine if nobody was waiting
    return (now = { engine: start(), gone, end })
  }
  const shut = (which: Running, why: Error) => {
    if (now !== which) return // someone else has done it already
    now = null
    which.end(why)
    stop(which.engine)
  }

  return {
    /** The engine, started if it isn't yet. */
    engine: () => running().engine,
    /** Shuts it down; whoever is waiting is told why. The next step starts a new one. */
    end: (why: Error) => void (now && shut(now, why)),
    /** The engine if there is one, for giving back what it holds. */
    peek: () => now?.engine ?? null,
    /** Ends it, if it is running, when nobody is waiting for it and it won't be needed for a while. */
    rest: () => now && shut(now, new StuckError()),
    /** Does one step with it. The step may be run again from its start, with a fresh engine, so it must not keep half a result. */
    async use<T>(step: (engine: E) => Promise<T>, limits = usual): Promise<T> {
      for (let tries = 0; ; ) {
        const mine = running()
        let late = false
        const timer = setTimeout(() => {
          late = true
          shut(mine, new StuckError())
        }, limits[tries])
        const forget = onStop((why) => shut(mine, why))
        try {
          return await Promise.race([step(mine.engine), mine.gone])
        } catch (e) {
          if (!(e instanceof StuckError)) throw e
          // When another step was the late one, this one only lost its engine, and that isn't counted against it.
          if (late && ++tries === limits.length) throw new Error(TOO_SLOW)
        } finally {
          clearTimeout(timer)
          forget()
        }
      }
    },
  }
}
