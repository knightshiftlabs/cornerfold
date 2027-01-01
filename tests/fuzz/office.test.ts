// Fuzzing the Excel and PowerPoint readers: real files with their insides changed at random, through the same code the app
// uses. Refusing a broken file is fine. Hanging, running out of room, or making a PDF that can't be opened is not.
import { expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { unzipSync, zipSync } from 'fflate'
import { PDFDocument, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PLAIN_REGION } from '../../src/lib/numberFormat'
import { drawMetafile } from '../../src/lib/metafile'
import { Package } from '../../src/lib/package'
import { laidOut } from '../helpers/office'
import { layOutBook } from '../../src/lib/sheetPage'
import { layOutSlides } from '../../src/lib/slidePage'
import { Pen } from '../../src/lib/paint'
import { Type } from '../../src/lib/textSet'
import { installBrowserImageApis } from '../helpers/canvas'
import { fixture } from '../helpers/fixtures'
import { sampleDrawings } from '../helpers/metafiles'

const ITERATIONS = Math.ceil(Number(process.env.FUZZ_ITERATIONS ?? 400) / 2)
const SEED = Number(process.env.FUZZ_SEED ?? Math.floor(Math.random() * 2 ** 31))
const SLOW = 15_000

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const EXTREME = ['0', '-1', '99999999', '-99999999', '1e308', '-1e308', '1e-300', 'NaN', '', '2147483648', '0.5', 'true', 'A1:XFD1048576', '100000%']
const PIECES = ['<c r="XFD1048576"><v>1</v></c>', '<row r="1048576"/>', '<mergeCell ref="A1:Z99999"/>', '<a:p>', '</a:p>', '</p:spTree>', '<a:br/>'.repeat(50), '<a:gs pos="0"/>', '<c:ser/>', '<c:pt idx="-1"><c:v>x</c:v></c:pt>', '<a:tab pos="-5"/>', '&#0;', '&bogus;', '<!DOCTYPE a>', ']]>', '<a:t>', '\u0000', '"', '<p:grpSp><p:grpSpPr/>'.repeat(30)]

/** Changes the text inside some of the parts, or the bytes of the zip itself. */
function mutate(src: Uint8Array, r: () => number) {
  const pick = (n: number) => Math.floor(r() * n)
  if (pick(12) === 0) {
    const b = src.slice()
    for (let i = 0, n = 1 + pick(30); i < n; i++) b[pick(b.length)] = pick(256)
    return pick(3) === 0 ? b.subarray(0, 1 + pick(b.length)) : b
  }
  const parts = unzipSync(src)
  // What is drawn most of the time: sheets, slides, charts, drawings, styles and themes.
  const names = Object.keys(parts).filter((n) => /\.(xml|rels|vml)$/.test(n) && !/docProps|embeddings|slideLayouts?\/slideLayout(?:[2-9]|1\d)/.test(n))
  for (let k = 0, n = 1 + pick(5); k < n; k++) {
    const name = names[pick(names.length)]
    if (!parts[name]) continue
    let s = new TextDecoder().decode(parts[name])
    const at = pick(s.length)
    switch (pick(6)) {
      case 0:
        s = s.slice(0, at) + PIECES[pick(PIECES.length)] + s.slice(at)
        break
      case 1:
        s = s.slice(0, at) + s.slice(at + 1 + pick(300))
        break
      case 2:
        s = s.slice(0, at) + s.slice(at, at + pick(800)).repeat(1 + pick(4)) + s.slice(at)
        break
      case 3:
      case 4: {
        // Several numbers at once: one alone is often held back by the rest.
        for (let i = 0; i < 1 + pick(6); i++) {
          const nums = [...s.matchAll(/="(-?[\d.]+)"|>(-?[\d.]+)</g)]
          if (!nums.length) break
          const m = nums[pick(nums.length)]
          const v = EXTREME[pick(EXTREME.length)]
          s = s.slice(0, m.index) + (m[1] !== undefined ? `="${v}"` : `>${v}<`) + s.slice(m.index + m[0].length)
        }
        break
      }
      default:
        if (pick(4) === 0) delete parts[name]
    }
    if (parts[name]) parts[name] = new TextEncoder().encode(s)
  }
  return zipSync(parts, { level: 1 })
}

const failures: string[] = []
const keeper = (kind: string, i: number, file: Uint8Array) => (why: string) => {
  mkdirSync('tests/fuzz/failures', { recursive: true })
  writeFileSync(`tests/fuzz/failures/office-${SEED}-${i}.${kind}`, file)
  failures.push(`#${i} ${kind}: ${why}`)
}
/** What is drawn with a number that isn't one, in a page or a drawing on it. */
function senseless(doc: PDFDocument) {
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream) || /\/(Image|Length1|CIDToGIDMap)|FontFile/.test(o.dict.toString())) continue
    const said = new TextDecoder('latin1').decode(decodePDFRawStream(o).decode())
    if (!/ (cm|re|Tm|l|rg|g|Do)\b/.test(said)) continue // not something drawn
    const m = /.{0,40}(NaN|Infinity|undefined|\d[eE][+-]?\d).{0,20}/.exec(said.replace(/<[0-9A-Fa-f]*>/g, ''))
    if (m) return m[0]
  }
  return null
}
/** Errors that mean the code lost its footing, not that the file was refused. */
const STUMBLE = /memory|array length|call stack|of undefined|of null|is not a function|is not iterable|undefined is not|Invalid count|not an? (integer|object)/i

it(`the Excel and PowerPoint readers survive ${ITERATIONS} broken files (seed ${SEED})`, async () => {
  installBrowserImageApis()
  const seeds = (['charts.xlsx', 'deck.pptx', 'sales.xlsx', 'invoice.xlsx', 'letterhead.xlsx'] as const).map((n) => [n.split('.')[1], fixture(`office/${n}`)] as const)
  const r = rng(SEED)
  let opened = 0
  for (let i = 0; i < ITERATIONS; i++) {
    const [kind, seed] = seeds[i % seeds.length]
    const file = mutate(seed, r)
    const keep = keeper(kind, i, file)
    const began = Date.now()
    let out: Uint8Array | null = null
    try {
      const p = new Package(file)
      out = (await laidOut((type) => (kind === 'xlsx' ? layOutBook(p, type, PLAIN_REGION, 'fuzz', new Date(2026, 0, 1)) : layOutSlides(p, type, PLAIN_REGION)))).bytes
    } catch (e) {
      if (e instanceof Error && STUMBLE.test(e.message)) keep(e.stack?.split('\n').slice(0, 3).join(' | ') ?? String(e))
    }
    if (Date.now() - began > SLOW) keep(`took ${Date.now() - began} ms`)
    if (!out) continue
    opened++
    try {
      const doc = await PDFDocument.load(out)
      expect(doc.getPageCount()).toBeGreaterThan(0)
      const odd = senseless(doc)
      if (odd) keep(`a number that isn’t one: ${odd}`)
      // The reader says what it can't make sense of on the page.
      const page = await (await getDocument({ data: out, verbosity: 0 }).promise).getPage(1)
      await page.getOperatorList()
    } catch (e) {
      keep(`unreadable PDF: ${e}`)
    }
  }
  console.log(`Office fuzz: seed ${SEED}, ${opened} of ${ITERATIONS} opened, ${failures.length} failures`)
  expect(failures).toEqual([])
  expect(opened).toBeGreaterThan(ITERATIONS / 4)
}, 1_800_000)

it(`old Windows drawings survive ${ITERATIONS * 5} broken ones (seed ${SEED})`, async () => {
  installBrowserImageApis()
  const r = rng(SEED + 1)
  const pick = (n: number) => Math.floor(r() * n)
  const { emf, wmf } = sampleDrawings()
  const seeds = [emf, wmf]
  let drawn = 0
  for (let i = 0; i < ITERATIONS * 5; i++) {
    const b = seeds[i % 2].slice()
    const from = i % 2 ? 40 : 108
    for (let k = 0, n = 1 + pick(12); k < n; k++) {
      const at = from + pick(b.length - from - 4)
      if (pick(2)) b[at] = pick(256)
      else b.set([[255, 255, 255, 127], [0, 0, 0, 128], [255, 255, 255, 255], [0, 0, 0, 0], [1, 0, 0, 0]][pick(5)], at & ~3)
    }
    const keep = keeper(i % 2 ? 'wmf' : 'emf', i, b)
    const began = Date.now()
    try {
      const doc = await PDFDocument.create()
      const type = new Type(doc)
      const image = await drawMetafile(b, doc, type, async () => null)
      if (image) {
        drawn++
        const pen = new Pen(doc, doc.addPage([200, 200]), type)
        pen.picture({ image }, { x: 0, y: 0, w: 200, h: 200 })
        pen.finish()
        const out = await doc.save()
        const odd = senseless(await PDFDocument.load(out))
        if (odd) keep(`a number that isn’t one: ${odd}`)
        await (await (await getDocument({ data: out, verbosity: 0 }).promise).getPage(1)).getOperatorList()
      }
    } catch (e) {
      if (e instanceof Error && STUMBLE.test(e.message)) keep(e.stack?.split('\n').slice(0, 3).join(' | ') ?? String(e))
    }
    if (Date.now() - began > 5000) keep(`took ${Date.now() - began} ms`)
  }
  console.log(`Drawing fuzz: seed ${SEED}, ${drawn} of ${ITERATIONS * 5} drawn, ${failures.length} failures`)
  expect(failures).toEqual([])
  expect(drawn).toBeGreaterThan(ITERATIONS)
}, 1_800_000)
