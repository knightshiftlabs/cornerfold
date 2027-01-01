// Make a form: finding the blanks on a printed form, and making fields any PDF reader can fill in.
import { beforeAll, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { PDFArray, PDFCheckBox, PDFDict, PDFDocument, PDFHexString, PDFName, degrees } from '@cantoo/pdf-lib'
import { findBlanks } from '../src/lib/formFind'
import { addFields } from '../src/lib/formMake'
import { readParts } from '../src/lib/pageParts'
import type { FieldMark } from '../src/lib/marks'
import { paperForm } from './helpers/paperForm'
import { installBrowserImageApis } from './helpers/canvas'

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
const open = (bytes: Uint8Array) => pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, fontExtraProperties: true, standardFontDataUrl: resolve('node_modules/pdfjs-dist/standard_fonts') + '/' }).promise
const partsOf = async (bytes: Uint8Array) => readParts((await (await open(bytes)).getPage(1)) as never, pdfjs.OPS as never)
const N = PDFName.of
const mark = (m: Partial<FieldMark>): FieldMark => ({ id: Math.random().toString(), kind: 'field', type: 'text', name: 'Name', x: 0.1, y: 0.1, w: 0.4, h: 0.03, ...m })

describe('finding the blanks', () => {
  it('finds what is meant to be filled in on a printed form, names it, and leaves the rest alone', async () => {
    const found = findBlanks(await partsOf(await paperForm()))
    const said = found.map((b) => `${b.type}: ${b.name}${b.comb ? ` (${b.comb} letters)` : ''}`).sort()
    expect(said).toEqual(
      [
        'text: Full name', 'text: Phone', 'text: Email', 'text: PAN (10 letters)', 'check: I agree to the rules', 'check: Send me news', 'lines: Address',
        'text: Family member', 'text: Age', 'text: Relation', 'text: Family member', 'text: Age', 'text: Relation', 'sign: Signature of applicant', 'text: Date',
      ].sort(),
    )
    const name = found.find((b) => b.name === 'Full name')!
    expect([name.x, name.y + name.h, name.w].map(Math.round)).toEqual([110, 102, 290])
  })

  it('does not put a second field where there is one already', async () => {
    const parts = await partsOf(await paperForm())
    const first = findBlanks(parts)
    expect(findBlanks(parts, first)).toEqual([])
  })

  it('comes to an end on a table under a double line (it went round for ever)', () => {
    const across = [100, 102.5, 130, 160].map((y) => ({ x1: 50, y1: y, x2: 350, y2: y }))
    const down = [50, 200, 350].map((x) => ({ x1: x, y1: 100, x2: x, y2: 160 }))
    const found = findBlanks({ width: 600, height: 800, words: [], rules: [...across, ...down], fills: [], pictures: [] })
    expect(found.map((b) => [b.type, b.name, Math.round(b.y)])).toEqual([['text', 'Text', 104], ['text', 'Text', 104], ['text', 'Text', 131], ['text', 'Text', 131]])
  })

  it('stays quick on pages made of thousands of boxes, words and blanks', () => {
    const grid = (nx: number, ny: number, w: number, h: number) => [...Array.from({ length: nx + 1 }, (_, i) => ({ x1: 20 + i * w, y1: 20, x2: 20 + i * w, y2: 20 + ny * h })), ...Array.from({ length: ny + 1 }, (_, i) => ({ x1: 20, y1: 20 + i * h, x2: 20 + nx * w, y2: 20 + i * h }))]
    const word = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 4, size: 8 })
    const words = (n: number, str: string) => Array.from({ length: n }, (_, i) => word(str, 20 + (i % 50) * 200, 20 + Math.floor(i / 50) * 12))
    const pages = [
      { rules: grid(60, 80, 30, 12), words: words(4000, 'Name') },
      { rules: grid(200, 290, 30, 12), words: words(20_000, 'x') },
      { rules: [], words: words(50_000, 'Name: ________ of') },
      { rules: [], words: [word('☐'.repeat(50_000), 20, 50)] },
      { rules: [], words: [word(`${'-'.repeat(200_000)}x ☐ y`, 20, 50)] },
      { rules: Array.from({ length: 50_000 }, (_, i) => ({ x1: 20, y1: i / 10, x2: 400, y2: i / 10 })), words: words(2000, 'Name') },
    ]
    for (const [i, p] of pages.entries()) {
      const t = performance.now()
      expect(findBlanks({ width: 12_000, height: 6000, fills: [], pictures: [], ...p } as never).length).toBeLessThanOrEqual(400)
      expect(performance.now() - t, `page ${i}`).toBeLessThan(3000)
    }
  })

  it('stays quick on a page of thousands of lines', () => {
    const rules = Array.from({ length: 6000 }, (_, i) => (i % 2 ? { x1: i / 10, y1: 0, x2: i / 10, y2: 800 } : { x1: 0, y1: i / 8, x2: 600, y2: i / 8 }))
    const t = performance.now()
    findBlanks({ width: 600, height: 800, words: [], rules, fills: [], pictures: [] })
    expect(performance.now() - t).toBeLessThan(2500)
  })
})

describe('making the fields', () => {
  it('makes each kind, named and in reading order, with what was asked of it', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([600, 800])
    const places = [
      mark({ type: 'sign', name: 'Signature', y: 0.8, h: 0.06 }),
      mark({ type: 'radio', name: 'Colour', option: 'Blue', x: 0.3, y: 0.5, w: 0.02, h: 0.015 }),
      mark({ type: 'radio', name: 'Colour', option: 'Red', x: 0.1, y: 0.5, w: 0.02, h: 0.015, required: true }),
      mark({ type: 'list', name: 'City', options: ['Patna', ' Delhi ', '', 'Patna', 'दिल्ली'], y: 0.4 }),
      mark({ type: 'check', name: 'I agree', y: 0.3, w: 0.02, h: 0.015 }),
      mark({ type: 'lines', name: 'Notes v1.2', y: 0.2, h: 0.08 }),
      mark({ type: 'text', name: 'PAN', comb: 10, required: true }),
      mark({ type: 'text', name: 'नाम', y: 0.14 }),
      mark({ type: 'text', name: 'PAN', x: 0.6, w: 0.3 }),
    ]
    const made = await addFields(doc, places.map((m) => ({ page, mark: m, turned: 0 })))
    expect(made.map((m) => m.label)).toEqual(['PAN', 'PAN', 'नाम', 'Notes v1.2', 'I agree', 'City', 'Colour: Red', 'Colour: Blue', 'Signature'])
    const back = await PDFDocument.load(await doc.save())
    const form = back.getForm()
    const pan = form.getTextField('PAN')
    expect([pan.getMaxLength(), pan.isCombed(), pan.isRequired()]).toEqual([10, true, true])
    expect(form.getTextField('PAN 2').isRequired()).toBe(false)
    expect(form.getTextField('Notes v1 2').isMultiline()).toBe(true)
    expect(form.getDropdown('City').getOptions()).toEqual(['Patna', 'Delhi', 'दिल्ली'])
    expect(form.getRadioGroup('Colour').getOptions()).toEqual(['Red', 'Blue'])
    expect(form.getCheckBox('I agree').isChecked()).toBe(false)
    expect((form.getTextField('Notes v1 2').acroField.dict.lookup(N('TU')) as PDFHexString).decodeText()).toBe('Notes v1.2')
    const annots = back.getPage(0).node.lookup(N('Annots'), PDFArray)
    const sign = back.context.lookup(annots.get(annots.size() - 1), PDFDict)
    expect(sign.get(N('FT'))).toBe(N('Sig'))
    // And it can be filled in like any other.
    pan.setText('ABCDE1234F')
    form.getRadioGroup('Colour').select('Blue')
    form.getDropdown('City').select('Delhi')
    await back.save()
  })

  for (const turn of [0, 90, 180, 270])
    it(`puts them where they were placed on a page turned ${turn} degrees`, async () => {
      const doc = await PDFDocument.create()
      const page = doc.addPage([600, 800])
      page.setCropBox(50, 40, 500, 700)
      page.setRotation(degrees(turn))
      const at = { x: 0.2, y: 0.1, w: 0.5, h: 0.05 }
      await addFields(doc, [{ page, mark: mark(at), turned: turn }, { page, mark: mark({ ...at, y: 0.5, type: 'sign', name: 'Sign' }), turned: turn }])
      const seen = await (await open(await doc.save())).getPage(1)
      const vp = seen.getViewport({ scale: 1 })
      const boxes = (await seen.getAnnotations()).map((a) => {
        const [[x1, y1], [x2, y2]] = [vp.convertToViewportPoint(a.rect[0], a.rect[1]), vp.convertToViewportPoint(a.rect[2], a.rect[3])]
        return [Math.min(x1, x2) / vp.width, Math.min(y1, y2) / vp.height, Math.abs(x2 - x1) / vp.width, Math.abs(y2 - y1) / vp.height]
      })
      for (const [i, want] of [[0.2, 0.1, 0.5, 0.05], [0.2, 0.5, 0.5, 0.05]].entries()) for (let k = 0; k < 4; k++) expect(boxes[i][k]).toBeCloseTo(want[k], 2)
    })
})

describe('exporting them', () => {
  type Reply = { ok: boolean; error?: string; files: { name: string; bytes: Uint8Array }[] }
  let send: (m: unknown) => Promise<Reply>
  beforeAll(async () => {
    installBrowserImageApis()
    const got: Reply[] = []
    const scope = { postMessage: (m: Reply) => void got.push(m) } as { postMessage: (m: Reply) => void; onmessage?: (e: { data: unknown }) => Promise<void> }
    ;(globalThis as { self?: unknown }).self = scope
    await import('../src/lib/worker')
    send = async (data) => (await scope.onmessage!({ data }), got.pop()!)
  })
  const job = async (op: string, bytes: Uint8Array, pages: object[], options: object = {}, id = op + Math.random()) => send({ id: 1, op, name: 'out', pages: pages.map((p) => ({ sourceId: id, index: 0, rotation: 0, ...p })), sources: [{ id, kind: 'pdf', pageCount: 1, bytes }], options })

  it('keeps the old form’s fields and answers beside the new ones; a duplicated page asks its own questions', async () => {
    const doc = await PDFDocument.create()
    doc.getForm().createTextField('Name').addToPage(doc.addPage([600, 800]), { x: 10, y: 10, width: 100, height: 20 })
    const marks = [mark({}), mark({ type: 'radio', name: 'Q', option: 'Yes', y: 0.5 }), mark({ type: 'radio', name: 'Q', option: 'No', y: 0.6 })]
    const r = await job('merge', await doc.save(), [{ marks }, { marks }])
    expect(r.error).toBeUndefined()
    const form = (await PDFDocument.load(r.files[0].bytes)).getForm()
    expect(form.getFields().map((f) => f.getName()).sort()).toEqual(['Name', 'Name 2', 'Name 3', 'Q', 'Q 2'])
    expect(form.getRadioGroup('Q 2').getOptions()).toEqual(['Yes', 'No'])
  })

  it('locking answers locks the old fields, and leaves the new ones to be filled in', async () => {
    const doc = await PDFDocument.create()
    doc.getForm().createTextField('Old').addToPage(doc.addPage([600, 800]))
    const r = await job('merge', await doc.save(), [{ marks: [mark({ name: 'New' })] }], { flatten: true })
    expect((await PDFDocument.load(r.files[0].bytes)).getForm().getFields().map((f) => f.getName())).toEqual(['New'])
  })

  it('compressing and splitting keep them', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([600, 800])
    const bytes = await doc.save()
    for (const op of ['compress', 'split']) {
      const r = await job(op, bytes, [{ marks: [mark({ type: 'check', name: 'Tick' })] }], { preset: 'balanced' })
      expect((await PDFDocument.load(r.files[0].bytes)).getForm().getFields()[0]).toBeInstanceOf(PDFCheckBox)
    }
  })
})
