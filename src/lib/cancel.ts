// Stopping work that has gone wrong or is no longer wanted. Two things can end a job early:
//   - the person presses Cancel (`cancelWork`), and
//   - the job takes far longer than any ordinary one would (`jobLimitMs`), which means the file is too big or too
//     tangled for this device, or the engine is stuck.
// Either way the engine that runs the job is shut down, which is the only way to stop a PDF library that is in the
// middle of a calculation: ending it gives all of its memory back. The next job starts a fresh engine.

/** What a job rejects with when the person stopped it. Not an error to report: they know. */
export class CancelledError extends Error {
  constructor() {
    super('Stopped.')
    this.name = 'CancelledError'
  }
}
export const isCancelled = (e: unknown) => e instanceof CancelledError

export const TOO_SLOW =
  'This is taking much longer than it should, so Cornerfold stopped it. The file may be too big or too complex for this device. Try fewer pages or a smaller file.'

const MB = 1024 * 1024
/**
 * How long a job may run before it is given up on: three minutes, plus a minute for every 20 MB of files in it, and
 * never more than twenty. Far longer than real work takes, so a slow computer or a big file is not cut off; short
 * enough that a job that will never finish does not hold the page forever.
 */
export const jobLimitMs = (bytes: number) => Math.min(20 * 60_000, 3 * 60_000 + Math.ceil(Math.max(0, bytes) / (20 * MB)) * 60_000)

type Stopper = (e: Error) => void
const stoppers = new Set<Stopper>()
let requested = false

/** Registers how to stop one kind of work. Returns the way to take it back. */
export function onStop(stop: Stopper) {
  stoppers.add(stop)
  return () => void stoppers.delete(stop)
}

/** Stops everything running, without saying it was a Cancel (for work nobody is waiting for any more). */
export function stopAll() {
  for (const stop of [...stoppers]) stop(new CancelledError())
}

/** The person pressed Cancel: stops everything, and remembers it until the job's bar closes, so loops can notice. */
export function cancelWork() {
  requested = true
  stopAll()
}

export const cancelRequested = () => requested
export const clearCancel = () => void (requested = false)

/** For loops that do many steps (one per page): call at the top of each, so Cancel takes effect between steps. */
export function throwIfCancelled() {
  if (requested) throw new CancelledError()
}
