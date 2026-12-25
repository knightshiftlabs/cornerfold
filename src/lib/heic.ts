// iPhone photos (HEIC) in any browser. Safari opens them itself; for the others there is a decoder of our own, in a
// worker, so even a 48-megapixel photo doesn't hold the page up. Nothing is sent anywhere, as with everything else here.
import { isHeif } from './heif'
import { heicWorker } from './platform'
import { restartable } from './restartable'

type Answer = { id: number; bitmap?: ImageBitmap; error?: string; /** The decoder itself didn't start. */ missing?: boolean }
/** The decoder couldn't be fetched, or didn't start: nothing is wrong with the photo. */
export class NoDecoderError extends Error {}
interface Decoder {
  worker: Worker
  ask(bytes: Uint8Array): Promise<ImageBitmap>
}

const decoder = restartable<Decoder>(
  () => {
    const worker = heicWorker()
    let next = 0
    const waiting = new Map<number, (a: Answer) => void>()
    worker.onmessage = (e: MessageEvent<Answer>) => {
      waiting.get(e.data.id)?.(e.data)
      waiting.delete(e.data.id)
    }
    worker.onerror = () => {
      for (const [id, tell] of waiting) tell({ id, missing: true })
      waiting.clear()
    }
    return {
      worker,
      ask: (bytes) =>
        new Promise((resolve, reject) => {
          const id = next++
          waiting.set(id, (a) => (a.bitmap ? resolve(a.bitmap) : reject(a.missing ? new NoDecoderError() : new Error(a.error))))
          worker.postMessage({ id, bytes })
        }),
    }
  },
  (d) => d.worker.terminate(),
)

/** One photo at a time: each needs several times its size in memory while it is being decoded. */
let line: Promise<unknown> = Promise.resolve()
/** The decoder never gives back the memory it has grown to, so it is ended once no more photos are coming. */
let idle: ReturnType<typeof setTimeout> | undefined
const REST = 4000

function decodeHere(bytes: Uint8Array): Promise<ImageBitmap> {
  clearTimeout(idle)
  const mine = line.then(() => decoder.use((d) => d.ask(bytes)))
  const last = mine.then(
    () => {},
    () => {},
  )
  line = last
  void last.then(() => {
    if (line !== last) return
    clearTimeout(idle)
    idle = setTimeout(() => decoder.rest(), REST)
  })
  return mine
}

/**
 * A picture file, decoded and upright. The browser does it when it can; a HEIC photo it can't open, whatever the file
 * is called, goes to the decoder here.
 */
export async function decodePicture(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch (e) {
    if (!isHeif(new Uint8Array(await file.slice(0, 256).arrayBuffer()))) throw e
    return decodeHere(new Uint8Array(await file.arrayBuffer()))
  }
}
