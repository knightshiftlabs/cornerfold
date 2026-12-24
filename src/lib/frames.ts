// Keeps drawing going in a hidden tab. pdf.js draws a page in steps, and asks the browser for a frame before each one;
// a tab that can't be seen gets none, so a long job (cleaning, OCR, saving images) would stop until it was looked at
// again. Here a step asked for in a hidden tab runs straight away, and one that gets no frame soon runs anyway.
const SOON = 250

export function keepDrawing(w: Window & typeof globalThis = window) {
  const frame = w.requestAnimationFrame.bind(w)
  const cancelFrame = w.cancelAnimationFrame.bind(w)
  /** Steps still to run: how to call each one off. */
  const open = new Map<number, () => void>()
  let last = 0
  // Messages, unlike timers, are not slowed down in a hidden tab.
  const line = new MessageChannel()
  const now = new Map<number, () => void>()
  line.port1.onmessage = (e: MessageEvent<number>) => now.get(e.data)?.()

  w.requestAnimationFrame = (step) => {
    const id = ++last
    const run = (time: number) => {
      if (!open.has(id)) return // called off, or done already
      open.get(id)!()
      open.delete(id)
      step(time)
    }
    if (w.document.hidden) {
      now.set(id, () => run(w.performance.now()))
      open.set(id, () => now.delete(id))
      line.port2.postMessage(id)
      return id
    }
    const asked = frame(run)
    const timer = w.setTimeout(() => run(w.performance.now()), SOON)
    open.set(id, () => {
      cancelFrame(asked)
      w.clearTimeout(timer)
    })
    return id
  }
  w.cancelAnimationFrame = (id) => {
    open.get(id)?.()
    open.delete(id)
  }
}
