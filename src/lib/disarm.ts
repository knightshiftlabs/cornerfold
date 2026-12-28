// A PDF can ask the program that opens it to do things: run a script, start another program, fetch a file from a
// server. Cornerfold does none of them, but a file made here from someone else's pages would carry the requests on to
// whoever opens it next, now under a name they trust. So they are taken out of everything that is saved.
//
// What stays: links to web pages, mail and phone numbers, and to other PDFs beside this one; and the small scripts of
// form fields that show, check or work out what is in them (a total, a date), which a form needs to work.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFStream, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib'

const N = PDFName.of
/** What a script or a program would have to be opened with; an address with no kind at all is an ordinary one. */
const BAD_ADDRESS = /^(?!(https?|mailto|tel|sms|ftps?|geo):)[a-z][a-z0-9+.-]*:/i
/** A file on another machine: opening it can give that machine the person's name and password. */
const ELSEWHERE = /^(\\\\|\/\/|[a-z][a-z0-9+.-]+:)/i

const words = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '')
// Readers skip spaces and unseen characters at the front of an address, so they are skipped here too.
const address = (s: string) => [...s].filter((c) => c > ' ' && c !== '\u007f').join('')

/** When a field's own script runs: as something is typed, to show it, to check it, and to work it out. */
const FIELD_EVENTS = new Set(['K', 'F', 'V', 'C'].map((k) => N(k)))

/** Takes out what the file asks its reader to do. Says how many such requests there were. */
export function disarm(doc: PDFDocument): number {
  const { context } = doc
  let found = 0
  const at = (o: PDFObject | undefined) => (o instanceof PDFRef ? context.lookup(o) : o)
  const nameOf = (o: PDFObject | undefined) => ((o = at(o)), o instanceof PDFName ? o.decodeText() : '')

  const bad = (action: PDFDict): boolean => {
    switch (nameOf(action.get(N('S')))) {
      case 'JavaScript':
      case 'Launch':
      case 'ImportData':
        return true
      case 'Rendition':
        return action.has(N('JS'))
      case 'URI':
        return BAD_ADDRESS.test(address(words(at(action.get(N('URI'))))))
      case 'GoToR':
      case 'GoToE': {
        const file = at(action.get(N('F')))
        const names = file instanceof PDFDict ? ['F', 'UF', 'DOS', 'Unix', 'Mac'].map((k) => words(at(file.get(N(k))))) : [words(file)]
        return names.some((n) => ELSEWHERE.test(address(n)))
      }
    }
    return false
  }

  const all = context.enumerateIndirectObjects().map(([, o]) => o)
  // The lists of scripts that belong to form fields and to nothing else (a page's list looks just the same).
  const [ofFields, ofOthers] = [new Set<PDFObject>(), new Set<PDFObject>()]
  /** Each part of an object held in it directly. What it only points at comes up in its own turn. */
  const each = (start: PDFObject, visit: (o: PDFDict | PDFArray) => void) => {
    const todo = [start]
    while (todo.length) {
      const o = todo.pop()!
      const part = o instanceof PDFStream ? o.dict : o
      if (part instanceof PDFDict) {
        visit(part)
        for (const [, v] of part.entries()) if (!(v instanceof PDFRef)) todo.push(v)
      } else if (part instanceof PDFArray) {
        visit(part)
        for (const v of part.asArray()) if (!(v instanceof PDFRef)) todo.push(v)
      }
    }
  }
  for (const o of all)
    each(o, (d) => {
      const events = d instanceof PDFDict ? at(d.get(N('AA'))) : undefined
      if (!events || !(d instanceof PDFDict)) return
      ;(nameOf(d.get(N('Subtype'))) === 'Widget' || d.has(N('FT')) ? ofFields : ofOthers).add(events)
    })

  // Scripts the whole file runs when it opens. They come in pairs with their names, so the list goes as one.
  const names = at(doc.catalog.get(N('Names')))
  if (names instanceof PDFDict && names.has(N('JavaScript'))) {
    names.delete(N('JavaScript'))
    found++
  }
  for (const o of all)
    each(o, (d) => {
      if (d instanceof PDFArray) {
        for (let i = d.size() - 1; i >= 0; i--) {
          const v = at(d.get(i))
          if (!(v instanceof PDFDict) || !bad(v)) continue
          d.remove(i)
          found++
        }
        return
      }
      const mine = ofFields.has(d) && !ofOthers.has(d)
      for (const [key, value] of d.entries()) {
        const v = at(value)
        if (!(v instanceof PDFDict) || !bad(v)) continue
        if (mine && FIELD_EVENTS.has(key) && nameOf(v.get(N('S'))) === 'JavaScript') continue
        d.delete(key)
        found++
      }
    })
  return found
}
