// Excel workbooks and PowerPoint presentations into PDF pages: one part of the engine, loaded when the first one arrives.
import { OFFICE_TROUBLE } from './fileTrouble'
import { regionHere } from './numberFormat'
import { BadOfficeError, OldOrLockedError, Package } from './package'
import { ZipTooLargeError } from './safeZip'
import { NOTHING_TO_PRINT, layOutBook, type OfficeNotes } from './sheetPage'
import { TOO_MANY_CELLS } from './sheetRead'
import { layOutSlides } from './slidePage'

export type OfficeKind = 'excel' | 'powerpoint'

/** `name` is what the file is called, which a sheet's header may repeat. Dates and money are written as they are where this device is. */
export async function officeToPdf(kind: OfficeKind, bytes: Uint8Array, name: string): Promise<{ bytes: Uint8Array; notes: OfficeNotes }> {
  const region = regionHere(navigator.language || 'en', Intl.DateTimeFormat().resolvedOptions().timeZone ?? '')
  try {
    const file = new Package(bytes)
    return kind === 'excel' ? await layOutBook(file, region, name, new Date()) : await layOutSlides(file, region)
  } catch (e) {
    // Only words cross back to the page, so each reason has its own.
    const why =
      e instanceof OldOrLockedError ? (e.locked ? 'locked' : 'old') : e instanceof ZipTooLargeError ? 'bomb' : e instanceof Error && e.message === NOTHING_TO_PRINT ? 'empty' : e instanceof Error && e.message === TOO_MANY_CELLS ? 'cells' : e instanceof BadOfficeError ? 'bad' : undefined
    throw why ? new Error(OFFICE_TROUBLE + why) : e
  }
}
