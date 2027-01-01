// Fuzzing the newer tools: edit text, make a form, save for archiving, locked Office files, saved web pages and PowerPoint.
// Saying no to a broken file is fine. Hanging, falling over, or changing what wasn't asked to be changed is not.
import { beforeAll, expect, it } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { JSDOM } from 'jsdom'
import { PDFDocument, degrees } from '@cantoo/pdf-lib'
import { FACE_FILES, toArchive, type Face } from '../../src/lib/archive'
import { findBlanks } from '../../src/lib/formFind'
import { addFields } from '../../src/lib/formMake'
import type { FieldMark } from '../../src/lib/marks'
import { buildDoc } from '../../src/lib/officeDoc'
import { unlockOffice } from '../../src/lib/officeLock'
import type { PageParts } from '../../src/lib/pageModel'
import { readParts } from '../../src/lib/pageParts'
import { writePptx } from '../../src/lib/pptxWrite'
import { asAsked } from '../../src/lib/textCheck'
import { changeText } from '../../src/lib/textEdit'
import type { Restyle } from '../../src/lib/textPlan'
import { NotWebError, withPictures } from '../../src/lib/webPage'
import { readWebPage } from '../../src/lib/webRead'
import { layOut } from '../../src/lib/wordLayout'
import { installBrowserImageApis } from '../helpers/canvas'
import { editablePage } from '../helpers/editable'
import { formPdf, textPdf } from '../helpers/fixtures'
import { classifyUnhandled } from '../helpers/fuzzErrors'
import { linesOf } from '../helpers/lines'
import { paperForm } from '../helpers/paperForm'

const ROUNDS = Number(process.env.FUZZ_ITERATIONS ?? 400)
const SEED = Number(process.env.FUZZ_SEED ?? Math.floor(Math.random() * 2 ** 31))
const SLOW = 15_000
const latin = (b: Uint8Array) => Buffer.from(b).toString('latin1')
const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'))

/** Small, fast, reproducible random numbers (mulberry32). */
function tools(seed: number) {
  const r = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (from: number, to: number) => from + Math.floor(r() * (to - from + 1))
  return { r, int, pick: <T>(list: readonly T[]) => list[int(0, list.length - 1)] }
}
type Tools = ReturnType<typeof tools>

/** Runs `body` many times, each with its own numbers; a failure says which seed it was, and keeps the file that did it. */
async function rounds(share: number, body: (t: Tools, keep: (file: Uint8Array, type: string) => void, round: number) => Promise<void> | void) {
  for (let i = 0; i < Math.max(5, Math.round(ROUNDS * share)); i++) {
    const seed = (SEED + i * 7919) | 0
    let held: [Uint8Array, string] | null = null
    const began = performance.now()
    // If the process dies, this shows which round did it.
    if (process.env.FUZZ_TRACE) writeFileSync('test-results/fuzz-trace.txt', `seed ${seed} round ${i}`)
    try {
      await body(tools(seed), (file, type) => void (held = [file, type]), i)
      expect(performance.now() - began, 'milliseconds taken').toBeLessThan(SLOW)
    } catch (e) {
      const [file, type] = held ?? [new Uint8Array(0), 'txt']
      mkdirSync('tests/fuzz/failures', { recursive: true })
      writeFileSync(`tests/fuzz/failures/tools-${seed}.${type}`, file)
      throw new Error(`seed ${seed} (round ${i}): ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
  }
}
/** Changes a file here and there: its bytes, or its words and numbers for others that could stand there. */
function spoil(file: string, t: Tools, pieces: readonly string[]) {
  for (let k = t.int(1, 4); k; k--) {
    const at = t.int(0, file.length)
    const kind = t.int(0, 4)
    if (kind === 0) file = file.slice(0, at) + String.fromCharCode(t.int(0, 255)) + file.slice(at + 1)
    else if (kind === 1) file = file.slice(0, at) + t.pick(pieces) + file.slice(at)
    else if (kind === 2) file = file.slice(0, at) + file.slice(at + t.int(1, 200))
    else if (kind === 3) file = file.slice(0, at) + file.slice(at, at + t.int(1, 400)) + file.slice(at)
    else {
      const all = [...file.matchAll(/-?\d+(?:\.\d+)?/g)]
      const m = all.length ? t.pick(all) : null
      if (m) file = file.slice(0, m.index) + t.pick(['0', '-1', '2147483648', '1e308', '99999999999', '0.00001', '']) + file.slice(m.index + m[0].length)
    }
  }
  return file
}

let pdfs: string[] = []
const fonts = Object.fromEntries(Object.entries(FACE_FILES).map(([f, n]) => [f, new Uint8Array(readFileSync(`node_modules/pdfjs-dist/standard_fonts/${n}`))])) as Record<Face, Uint8Array>
const ours: string[] = []
beforeAll(async () => {
  console.log(`fuzzing the newer tools: seed ${SEED}, ${ROUNDS} rounds`)
  installBrowserImageApis()
  process.on('unhandledRejection', (reason) => {
    if (classifyUnhandled(reason) !== 'parser') ours.push(String((reason as Error)?.stack ?? reason).split('\n').slice(0, 3).join(' | '))
  })
  // Written out in the open, so that what is changed is what the page says and not how it is packed.
  const open = async (b: Uint8Array) => {
    const doc = await PDFDocument.load(b, { updateMetadata: false })
    const { PDFRawStream, decodePDFRawStream } = await import('@cantoo/pdf-lib')
    for (const [ref, o] of doc.context.enumerateIndirectObjects()) if (o instanceof PDFRawStream && o.dict.toString().includes('FlateDecode') && !/Image|FontFile|Length1/.test(o.dict.toString())) doc.context.assign(ref, doc.context.stream(decodePDFRawStream(o).decode()))
    return latin(await doc.save({ useObjectStreams: false }))
  }
  pdfs = await Promise.all([editablePage(), paperForm(), textPdf(1), formPdf()].map(async (b) => open(await b)))
})

const PDF_PIECES = [' Tj ', ' TJ ', ' Tf ', ' q ', ' Q ', ' BT ', ' ET ', ' Td ', ' (x) ', ' <41> ', ' [ ', ' ] ', ' << ', ' >> ', ' /F1 ', ' 0 0 R ', ' EMC ', ' BDC ', ' gs ', ' Do ', ' cm ', ' \' ', ' " ', ' BI ID EI ', ' /Encoding /X ', ' /Differences [32 /constructor /__proto__] ']

it('edit text: on any page, either the line says what it was told to and nothing else moved, or nothing was changed', async () => {
  const tally = { changed: 0, refused: 0, unread: 0, unable: 0, wrong: 0 }
  await rounds(1, async (t, keep, i) => {
    const source = t.pick(pdfs)
    const file = bytes(i % 3 ? spoil(source, t, PDF_PIECES) : source)
    keep(file, 'pdf')
    const before = await linesOf(file).catch(() => null)
    const can = before?.lines.filter((l) => !l.fixed) ?? []
    const doc = can.length ? await PDFDocument.load(file, { updateMetadata: false }).catch(() => null) : null
    if (!before || !doc) return void tally.unread++
    const line = t.pick(can)
    const at = t.int(0, line.text.length)
    const words = [line.text.slice(0, at) + t.pick(['a', ' new ', '₹5', 'e', '\u202e', '(\\)', 'Zz9']) + line.text.slice(at), line.text.slice(at), line.text.slice(0, at), t.pick(['', 'Quite other words', '😀'])]
    // Words alone, a look or a place alone or for several lines at once, and both together.
    const styled = t.r() < 0.6
    const style: Restyle | undefined = styled ? { dx: t.pick([undefined, 0, t.int(-300, 300)]), dy: t.pick([undefined, t.int(-300, 300) / 7]), size: t.pick([undefined, undefined, t.int(4, 60)]), color: t.pick([undefined, '#c81e1e']), bold: t.pick([undefined, undefined, true, false]), italic: t.pick([undefined, undefined, true, false]), family: t.pick([undefined, undefined, undefined, 'sans', 'serif', 'mono'] as const) } : undefined
    const lines = styled && t.r() < 0.3 ? before.lines.filter((l) => l === line || ((!l.fixed || l.fixed === 'turned' || l.fixed === 'script') && t.r() < 0.3)) : [line]
    const to = lines.length > 1 ? t.pick([undefined, undefined, '']) : styled && t.r() < 0.7 ? undefined : t.pick(words)
    // The app only ever hands over a page it has just written itself; a file too broken for that ends here.
    const done = await changeText(doc, 0, { lines, fonts: before.fonts, shows: before.shows, view: before.view, to, style }).catch(() => null)
    if (done?.status !== 'ok') return void tally[done?.status === 'cannot' && !(i % 3) ? 'unable' : 'refused']++
    const out = await doc.save()
    await PDFDocument.load(out)
    const after = await linesOf(out)
    // What the app itself asks before it keeps a change.
    const right = asAsked(before, after, lines, { to, style })
    if (i % 3) return void tally[right ? 'changed' : 'refused']++
    tally[right ? 'changed' : 'wrong']++
    if (!right && process.env.FUZZ_TRACE) console.log(JSON.stringify({ i, to, style, lines: lines.map((l) => l.text), before: before.lines.map((l) => l.text), after: after.lines.map((l) => l.text) }).slice(0, 1500))
  })
  console.log(JSON.stringify(tally))
  expect(tally.changed).toBeGreaterThan(ROUNDS / 10)
  // A file nothing was done to can always be changed, and rightly.
  expect(tally).toMatchObject({ unable: 0, wrong: 0 })
})

it('save for archiving: a file that opens, or the reason why not, whatever the page is made of', async () => {
  const tally: Record<string, number> = {}
  await rounds(1, async (t, keep) => {
    const file = bytes(spoil(t.pick(pdfs), t, PDF_PIECES))
    keep(file, 'pdf')
    const doc = await PDFDocument.load(file, { updateMetadata: false }).catch(() => null)
    let pages = 0
    try {
      pages = doc?.getPageCount() ?? 0
    } catch {
      // its list of pages is broken
    }
    if (!doc || !pages) return
    const made = await toArchive(doc, fonts, '0123456789abcdef0123456789abcdef').catch((e: Error) => ({ status: `refused: ${e.name}` }))
    tally[made.status] = (tally[made.status] ?? 0) + 1
    if (made.status === 'ok') expect((await PDFDocument.load((made as { bytes: Uint8Array }).bytes)).getPageCount()).toBe(pages)
  })
  console.log(JSON.stringify(tally))
  expect(tally.ok).toBeGreaterThan(0)
})

it('make a form: every blank found is on the page, and the fields made from them can be filled in and saved', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  await rounds(0.5, async (t, keep, i) => {
    const place = (most: number) => t.pick([() => t.r() * most, () => t.int(0, 20) * 30, () => t.int(0, 40) * 15 + 2.5, () => t.pick([-50, most, 1e7, 0])])()
    let page: PageParts = {
      width: t.pick([600, 600, 1, 14_400]),
      height: t.pick([800, 800, 1]),
      words: Array.from({ length: t.int(0, 200) }, () => ({ str: t.pick(['Name:', 'Signature', '________', '☐ Yes', '....................', '12', 'Address', '₹', '\u0000', '_ _ _ _ _', '☐☐☐☐', ':-:']), x: place(600), y: place(800), width: t.pick([0, 5, 30, 30, 200, -4]), size: t.pick([0, 6, 10, 10, 900]) })) as never,
      rules: Array.from({ length: t.pick([0, 10, 80, 400]) }, () => {
        const [a, b, c] = [place(600), place(800), place(600)]
        return t.r() < 0.5 ? { x1: a, x2: c, y1: b, y2: b } : { x1: a, x2: a, y1: b, y2: c }
      }),
      fills: [],
      pictures: t.r() < 0.2 ? [{ x: place(600), y: place(800), w: t.int(0, 300), h: t.int(0, 300), key: 'a' }] : [],
    }
    if (i % 4 === 0) {
      const file = bytes(spoil(pdfs[1], t, PDF_PIECES))
      keep(file, 'pdf')
      const opening = pdfjs.getDocument({ data: file, verbosity: 0, fontExtraProperties: true })
      const read = await opening.promise.then(async (d) => readParts((await d.getPage(1)) as never, pdfjs.OPS as never)).catch(() => null)
      await opening.destroy().catch(() => {})
      if (!read) return
      page = read
    }
    const blanks = findBlanks(page)
    expect(blanks.length).toBeLessThanOrEqual(400)
    for (const b of blanks) expect([b.x, b.y, b.w, b.h].every(Number.isFinite) && b.w > 0 && b.h > 0 && b.name.length > 0, JSON.stringify(b)).toBe(true)
    const doc = await PDFDocument.create()
    const sheet = doc.addPage([600, 800])
    sheet.setRotation(degrees(t.pick([0, 90, 180, 270])))
    const on = blanks.slice(0, 40).map((b, n): FieldMark => ({ id: String(n), kind: 'field', ...b, x: b.x / page.width, y: b.y / page.height, w: b.w / page.width, h: b.h / page.height, name: t.pick([b.name, 'Same', '.', 'a.b.c', 'नाम', '\u0000', '']), option: t.pick([undefined, 'A', '', 'हाँ']), options: t.pick([undefined, [], ['a', 'a', '', 'ब']]), required: t.r() < 0.5, type: t.pick([b.type, 'radio', 'list', 'check', 'text', 'lines', 'sign']) }))
    const made = await addFields(doc, on.map((mark) => ({ page: sheet, mark, turned: t.pick([0, 90, 180, 270]) })))
    const again = await PDFDocument.load(await doc.save())
    expect(made.length).toBe(on.length)
    for (const f of again.getForm().getFields()) expect(f.getName()).toBeTruthy()
  })
})

it('locked Office files: open, a wrong password, or no; never anything else, and soon', async () => {
  const [agile, standard] = ['locked-2010.xlsx', 'locked-2007.docx'].map((f) => latin(new Uint8Array(readFileSync(`tests/fixtures/office/${f}`))))
  const tally: Record<string, number> = {}
  await rounds(0.5, async (t, keep) => {
    const [file, password] = t.pick([[agile, 'पास word1'], [standard, 'secret123']] as const)
    // The first half kilobyte says where everything is; the lock's own words say how much work it asks for.
    const near = t.pick([512, 4096, file.length])
    let broken = file
    for (let k = t.int(1, 12); k; k--) {
      const at = t.int(0, near)
      broken = broken.slice(0, at) + t.pick(['\xff\xff\xff\xff', '\xfe\xff\xff\xff', '\0\0\0\0', '\x01\0\0\0', String.fromCharCode(t.int(0, 255))]) + broken.slice(at)
      broken = broken.slice(0, file.length)
    }
    if (t.r() < 0.2) broken = broken.replace(/spinCount="\d+"/, `spinCount="${t.pick(['1e9', '-1', '9999999999', '', 'NaN', '1'])}"`)
    if (t.r() < 0.2) broken = broken.slice(0, t.int(0, broken.length))
    keep(bytes(broken), 'bin')
    const { status } = await unlockOffice(bytes(broken), t.pick([password, password, 'x', '', '\ud800'.repeat(300)]))
    tally[status] = (tally[status] ?? 0) + 1
    expect(['ok', 'wrong-password', 'unsupported']).toContain(status)
  })
  console.log(JSON.stringify(tally))
})

it('saved web pages: words in the order they stood, nothing that ran or hid, and a PDF that opens', async () => {
  const BITS = ['<p>', '</p>', '<div>', '</div>', '<table>', '<tr>', '<td>', '<td rowspan=1000 colspan=12>', '<th rowspan=0>', '</table>', '<ul>', '<ol start=-5>', '<li>', '</ul>', '<b>', '</b>', '<i>', '<a href="javascript:x()">', '</a>', '<br>', '<h1>', '</h1>', '<pre>\n', '</pre>', '<img src="data:image/png;base64,AAAA" width=9999999 height=1>', '<img src=x>', '<dl><dt>', '<dd>', '<blockquote>', '<sup>', '&nbsp;&#0;&#x110000;', '<!--', '-->', '<form>', '<font size=7>', '<article>', '</article>', '<main>', '<nav>', '<svg>', '</svg>', '<math>', '<template>', '<select>', '<caption>', '\u0001', '<frameset>', '<plaintext>', '<title>', '</title>'] // prettier-ignore
  const HIDE = (w: string) => [`<script>${w}</script>`, `<style>${w}</style>`, `<p hidden>${w}</p>`, `<p style="DISPLAY : none">${w}</p>`, `<iframe srcdoc="${w}"></iframe>`, `<img alt="${w}" onerror="${w}">`, `<p title="${w}" aria-hidden="true">${w}</p>`]
  await rounds(1, async (t, keep) => {
    let n = 0
    let html = '<!doctype html><body>'
    for (let k = t.int(1, 60); k; k--) html += t.pick([() => t.pick(BITS), () => t.pick(BITS), () => `w${n++}w `, () => t.pick(HIDE(`zz${n}zz`))])()
    const archive = t.r() < 0.3
    const file = new TextEncoder().encode(archive ? spoil(`Content-Type: multipart/related; boundary="B"\r\n\r\n--B\r\nContent-Type: text/html; charset=utf-8\r\n${t.pick(['', 'Content-Transfer-Encoding: quoted-printable\r\n', 'Content-Transfer-Encoding: base64\r\n'])}\r\n${html}\r\n--B\r\nContent-Type: image/png\r\nContent-ID: <x>\r\n\r\nabc\r\n--B--`, t, ['--B', '\r\n\r\n', '=', '=\r\n', 'boundary=']) : html)
    keep(file, archive ? 'mhtml' : 'html')
    let page
    try {
      page = await withPictures(readWebPage(file, archive), async (b, type) => (t.r() < 0.5 ? null : { bytes: b, type, width: 10, height: 10 }))
    } catch (e) {
      expect(e).toBeInstanceOf(NotWebError)
      return
    }
    const said = JSON.stringify(page.blocks)
    if (!archive && !/<!--|<plaintext>|<template>|<svg>|<math>|<select>|<title>|<frameset>/.test(html)) {
      expect(said).not.toMatch(/zz\d+zz|javascript:/)
      const got = [...said.matchAll(/w(\d+)w/g)].map((m) => Number(m[1]))
      if (!/<table>|<tr>|<t[dh]|<caption>|<nav>|<article>|<main>/.test(html)) expect(got).toEqual(Array.from({ length: n }, (_, i) => i))
      expect(new Set(got).size).toBe(got.length)
    }
    const made = await layOut(page.blocks, page.setup)
    expect((await PDFDocument.load(made.bytes)).getPageCount()).toBeGreaterThan(0)
  })
})

it('PowerPoint: proper files of any pages', async () => {
  const parser = new (new JSDOM('').window.DOMParser)()
  await rounds(0.15, (t) => {
    const place = (most: number) => t.pick([() => t.int(0, most), () => t.int(0, most), () => t.int(0, 10) * 60, () => t.pick([-50, 0, 1e7, 0.0001])])()
    const pages = Array.from({ length: t.int(1, 4) }, (): PageParts => ({
      width: t.pick([600, 1, 14_400]),
      height: t.pick([800, 1]),
      words: Array.from({ length: t.int(0, 120) }, () => ({ str: t.pick(['word', '• point', '<a:t>&"', '\u0000\ud800', '12,345.00', 'हिंदी', ' ']), x: place(600), y: place(800), width: t.pick([0, 5, 30, 200, -4]), size: t.pick([0, 0.5, 10, 24, 900]), font: t.pick(['Arial', '"/><x', undefined]), color: t.pick([undefined, '#12ab34', 'red;"']), link: t.pick([undefined, 'https://example.com/"&<']) })),
      rules: Array.from({ length: t.pick([0, 30]) }, () => ({ x1: place(600), x2: place(600), y1: place(800), y2: place(800), thick: t.pick([0, 1, 40]), color: t.pick(['#000000', '']) })),
      fills: Array.from({ length: t.pick([0, 20]) }, () => ({ x: place(600), y: place(800), w: t.int(0, 600), h: t.int(0, 300), color: t.pick(['#ffffff', 'none']) })),
      pictures: t.r() < 0.3 ? [{ x: place(600), y: place(800), w: t.int(0, 300), h: t.int(0, 300), key: 'a' }] : [],
    }))
    const doc = buildDoc(pages)
    for (const [name, b] of Object.entries(unzipSync(writePptx({ pages: doc.pages, images: { a: { bytes: new Uint8Array([1]), type: 'png' } }, title: '<&"\u0000' })))) {
      if (!/\.(xml|rels)$/.test(name)) continue
      const xml = new TextDecoder().decode(b)
      expect(parser.parseFromString(xml, 'application/xml').querySelector('parsererror')?.textContent, name).toBeUndefined()
      expect(xml, name).not.toMatch(/NaN|Infinity|undefined/)
    }
  })
})

it('leaves nothing of its own unhandled', () => expect(ours).toEqual([]))
