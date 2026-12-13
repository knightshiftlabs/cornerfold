// Locking a PDF in a worker (the engine itself is in protectCore.ts, which the worker also loads).
import { TOO_SLOW, jobLimitMs, onStop } from './cancel'
import { protectWorker } from './platform'
import { ownerFor, type ProtectOptions } from './protectCore'
export * from './protectCore'

/** Locks a PDF in a worker. A fresh worker each time, ended afterwards, so the engine's memory is given back. */
export function protectPdf(bytes: Uint8Array, opts: ProtectOptions): Promise<Uint8Array> {
  const worker = protectWorker()
  const copy = bytes.slice()
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let forget = () => {}
    // Ends the worker and answers once. Cancel, and a job that runs far too long, come through here too.
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      forget()
      worker.terminate()
      settle()
    }
    forget = onStop((why) => finish(() => reject(why)))
    timer = setTimeout(() => finish(() => reject(new Error(TOO_SLOW))), jobLimitMs(bytes.length))
    worker.onmessage = (e: MessageEvent<{ ok: boolean; bytes?: Uint8Array; error?: string }>) => {
      if (e.data.ok && e.data.bytes) finish(() => resolve(e.data.bytes!))
      else finish(() => reject(new Error(e.data.error || 'The file could not be locked.')))
    }
    worker.onerror = () => finish(() => reject(new Error('The locking engine could not start. Reload the page and try again.')))
    worker.postMessage({ bytes: copy, options: opts, owner: ownerFor(opts) }, [copy.buffer])
  })
}
