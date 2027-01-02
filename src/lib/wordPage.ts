// Word documents on pages: read by docx.ts, laid out by flowLayout.ts.
import { Docx } from './docx'
import { layOutFlow } from './flowLayout'
import type { Region } from './numberFormat'
import type { Package } from './package'
import { Pictures } from './paint'
import type { OfficeNotes } from './sheetPage'
import type { Type } from './textSet'

export async function layOutWord(file: Package, type: Type, region: Region): Promise<OfficeNotes> {
  const word = new Docx(file, type, new Pictures(type.doc, type), region)
  await layOutFlow(type.doc, type, word.read())
  return { replaced: type.notes.replaced, pictures: type.notes.pictures + word.missed, hidden: 0, unsaved: 0, rules: 0, tracked: word.tracked, comments: word.comments }
}
