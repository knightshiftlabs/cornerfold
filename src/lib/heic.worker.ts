// Decodes iPhone photos (HEIC) in browsers that can't do it themselves. Started only when such a photo is added there,
// and the decoder (libheif, 1.5 MB) is fetched from this site only then.
import createLibheif from 'libheif-js/libheif-wasm/libheif.js'
import wasmUrl from 'libheif-js/libheif-wasm/libheif.wasm?url'
import { heifColours, toSrgb } from './heif'

interface Problem {
  code?: { value: number }
  message?: string
}
interface Libheif {
  heif_context_alloc(): unknown
  heif_context_free(context: unknown): void
  heif_context_read_from_memory(context: unknown, bytes: Uint8Array): Problem
  heif_js_context_get_primary_image_handle(context: unknown): Problem
  heif_image_handle_release(handle: unknown): void
  heif_js_decode_image2(handle: unknown, space: unknown, order: unknown): Problem & { image: unknown; channels: { id: unknown; width: number; height: number; stride: number; data: Uint8Array }[] }
  heif_image_release(image: unknown): void
  heif_colorspace: { heif_colorspace_RGB: unknown }
  heif_chroma: { heif_chroma_interleaved_RGBA: unknown }
}

class NotStarted extends Error {}
let engine: Libheif | undefined
/** The decoder. It fetches and starts itself while this waits, which holds up nothing: this worker does nothing else. */
function start(): Libheif {
  try {
    return (engine ??= (createLibheif as unknown as (o: object) => Libheif)({ locateFile: () => wasmUrl, print: () => {}, printErr: () => {} }))
  } catch {
    throw new NotStarted() // the next photo asks for it again
  }
}

/** The main picture, upright, as red, green, blue and see-through for each point, in sRGB's colours. */
function decode(bytes: Uint8Array): ImageData {
  const heif = start()
  const context = heif.heif_context_alloc()
  let handle: Problem | undefined
  try {
    const fine = (r: Problem) => {
      if (!r || r.code?.value) throw new Error(r?.message || 'This picture can’t be decoded.')
      return r
    }
    fine(heif.heif_context_read_from_memory(context, bytes))
    handle = fine(heif.heif_js_context_get_primary_image_handle(context))
    // The turns and mirrorings the photo asks for are done here too.
    const { image, channels } = fine(heif.heif_js_decode_image2(handle, heif.heif_colorspace.heif_colorspace_RGB, heif.heif_chroma.heif_chroma_interleaved_RGBA)) as ReturnType<Libheif['heif_js_decode_image2']>
    try {
      const { width, height, stride, data } = channels[0]
      const out = new ImageData(width, height)
      if (stride === width * 4) out.data.set(data.subarray(0, out.data.length))
      else for (let y = 0; y < height; y++) out.data.set(data.subarray(y * stride, y * stride + width * 4), y * width * 4)
      const colours = heifColours(bytes)
      if (colours) toSrgb(out.data, colours)
      return out
    } finally {
      heif.heif_image_release(image)
    }
  } finally {
    if (handle) heif.heif_image_handle_release(handle)
    heif.heif_context_free(context)
  }
}

self.onmessage = async (e: MessageEvent<{ id: number; bytes: Uint8Array }>) => {
  const { id, bytes } = e.data
  try {
    const bitmap = await createImageBitmap(decode(bytes))
    ;(self as unknown as Worker).postMessage({ id, bitmap }, [bitmap])
  } catch (err) {
    ;(self as unknown as Worker).postMessage(err instanceof NotStarted ? { id, missing: true } : { id, error: err instanceof Error ? err.message : String(err) })
  }
}
