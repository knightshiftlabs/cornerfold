// Word documents, Excel workbooks and PowerPoint presentations into PDF pages: one part of the engine, loaded when the first one arrives.
import { PDFDocument } from '@cantoo/pdf-lib'
import { OFFICE_TROUBLE } from './fileTrouble'
import { regionHere } from './numberFormat'
import { BadOfficeError, OldOrLockedError, Package } from './package'
import { ZipTooLargeError } from './safeZip'
import { NOTHING_TO_PRINT, layOutBook, type OfficeNotes } from './sheetPage'
import { TOO_MANY_CELLS } from './sheetRead'
import { layOutSlides } from './slidePage'
import { Type } from './textSet'
import { likely } from './typeNames'
import { Shelf } from './typefaces'
import { layOutWord } from './wordPage'

export type OfficeKind = 'word' | 'excel' | 'powerpoint'

/** Files of fonts by name; null for one that can't be had. */
export type Typefaces = Record<string, Uint8Array | null>
export type OfficePages = { bytes: Uint8Array; notes: OfficeNotes } | { /** Fonts it needs first. */ fonts: string[] }

/**
 * `name` is what the file is called, which a sheet's header may repeat. Dates and money are written as they are where this
 * device is. It says which fonts it needs until it has them all, or knows they can't be had.
 */
export async function officeToPdf(kind: OfficeKind, bytes: Uint8Array, name: string, fonts?: Typefaces): Promise<OfficePages> {
  const region = regionHere(navigator.language || 'en', Intl.DateTimeFormat().resolvedOptions().timeZone ?? '')
  try {
    const file = new Package(bytes)
    if (fonts && !Object.keys(fonts).length) return { fonts: likely(file.texts()) }
    const doc = await PDFDocument.create({ updateMetadata: false })
    const shelf = fonts && new Shelf(doc, fonts)
    const type = new Type(doc, shelf)
    const notes = kind === 'word' ? await layOutWord(file, type, region) : kind === 'excel' ? await layOutBook(file, type, region, name, new Date()) : await layOutSlides(file, type, region)
    if (shelf?.wanted.size) return { fonts: [...shelf.wanted] }
    type.finish()
    return { bytes: await doc.save(), notes }
  } catch (e) {
    // Only words cross back to the page, so each reason has its own.
    const why =
      e instanceof OldOrLockedError ? (e.locked ? 'locked' : 'old') : e instanceof ZipTooLargeError ? 'bomb' : e instanceof Error && e.message === NOTHING_TO_PRINT ? 'empty' : e instanceof Error && e.message === TOO_MANY_CELLS ? 'cells' : e instanceof BadOfficeError ? 'bad' : undefined
    throw why ? new Error(OFFICE_TROUBLE + why) : e
  }
}
