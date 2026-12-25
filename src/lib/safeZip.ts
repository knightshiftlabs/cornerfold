// An Office file (Word, Excel, PowerPoint) is a zip, and a small zip can unpack to far more than any device has memory for (a "zip bomb"), by
// accident or on purpose. So before anything reads a Word file, it is unpacked here under a limit and packed again,
// uncompressed: every reader after this one gets a file that can't grow.
import { unzipSync, zipSync } from 'fflate'

/** Far more than a real Word file unpacks to: pictures are stored already compressed, so they hardly grow. */
export const MAX_UNPACKED = 400 * 1024 * 1024
/** Text parts are read into a tree many times their size, so they get a limit of their own. */
export const MAX_XML_PART = 60 * 1024 * 1024
const MAX_ENTRIES = 20_000

export class ZipTooLargeError extends Error {}

/**
 * The same zip, with nothing left to unpack. Sizes are checked as the zip states them, before any memory is set
 * aside; and each part is unpacked into exactly that much room, so a zip that lies about its sizes can't grow either.
 */
export const boundedZip = (bytes: Uint8Array, limits?: Limits): Uint8Array => zipSync(unzipBounded(bytes, limits), { level: 0 })

interface Limits {
  total: number
  xml: number
}
/** What the zip holds, by name, under the same limits. */
export function unzipBounded(bytes: Uint8Array, limits: Limits = { total: MAX_UNPACKED, xml: MAX_XML_PART }): Record<string, Uint8Array> {
  let total = 0
  let entries = 0
  return unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize
      if (++entries > MAX_ENTRIES || total > limits.total || (/\.(xml|rels)$/i.test(f.name) && f.originalSize > limits.xml)) throw new ZipTooLargeError('This file unpacks to more than is safe to open.')
      return true
    },
  })
}
