// The little of JSZip that Word files are read with (here and in mammoth, which the build points at this file), written
// over fflate, which Cornerfold already has. By the time a file gets here safeZip.ts has unpacked it under its limits
// and packed it again with nothing to unpack, so this only ever opens a zip of ours.
import { strToU8, unzipSync, zipSync } from 'fflate'

const TEXT = new TextDecoder()

export class Zip {
  constructor(private parts = new Map<string, Uint8Array>()) {}

  static async loadAsync(bytes: Uint8Array | ArrayBuffer): Promise<Zip> {
    return new Zip(new Map(Object.entries(unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)))))
  }

  /** One part, or null when there is none by that name; with `contents`, puts one there. */
  file(name: string): { async(as: 'string'): Promise<string>; async(as: 'uint8array'): Promise<Uint8Array> } | null
  file(name: string, contents: string | Uint8Array): void
  file(name: string, contents?: string | Uint8Array): unknown {
    if (contents !== undefined) return void this.parts.set(name, typeof contents === 'string' ? strToU8(contents) : contents)
    const bytes = this.parts.get(name)
    if (!bytes || name.endsWith('/')) return null
    return { async: async (as: 'string' | 'uint8array') => (as === 'string' ? TEXT.decode(bytes) : bytes) } as never
  }

  async generateAsync(): Promise<ArrayBuffer> {
    return zipSync(Object.fromEntries(this.parts), { level: 0 }).buffer as ArrayBuffer
  }
}

/** How mammoth asks for it. In the build it sees this whole file as its JSZip. */
export const loadAsync = Zip.loadAsync
