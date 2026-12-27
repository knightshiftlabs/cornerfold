// Fuzzing Cornerfold's own readers of text and pictures: whatever a page holds, they must come back quickly, stay on
// the page, and not miss what was plainly put there. The PDF engines are fuzzed in pdf.test.ts.
import { expect, it } from 'vitest'
import { unzipSync } from 'fflate'
import { JSDOM } from 'jsdom'
import { cutNumber, snapToInk } from '../../src/lib/findText'
import { findCorners, flatSize, inOrder, isSheet, trueShape, type Corners, type Point } from '../../src/lib/flattenPhoto'
import { marksOn, tokens } from '../../src/lib/actualText'
import { say, spaced } from '../../src/lib/said'
import { PDFDocument, PDFName } from '@cantoo/pdf-lib'
import { buildDoc } from '../../src/lib/officeDoc'
import { writeDocx } from '../../src/lib/docxWrite'
import { sheetsOf, writeXlsx } from '../../src/lib/xlsxWrite'
import type { Block, PageParts } from '../../src/lib/pageModel'
import { toMarkdown, type PagePieces, type Tag } from '../../src/lib/markdown'
import { findPersonal, KINDS, luhn, nameWithoutNumbers, verhoeff, type Kind } from '../../src/lib/personal'
import { findQrCodes } from '../../src/lib/qrFind'
import { cleanPixels } from '../../src/lib/scanClean'
import { lookAt, makePage } from '../../src/lib/scanPage'
import { HOLD_MS, steadyHand } from '../../src/lib/scanSteady'
import { bookletSides, planSheets, type PerSheet } from '../../src/lib/sheets'
import { qrLike } from '../helpers/qr'

const ROUNDS = Number(process.env.FUZZ_ITERATIONS ?? 400)
const SEED = Number(process.env.FUZZ_SEED ?? Math.floor(Math.random() * 2 ** 31))
console.log(`fuzzing text and pictures: seed ${SEED}, ${ROUNDS} rounds`)

/** Small, fast, reproducible random numbers (mulberry32). */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** Runs `body` many times, each with its own numbers, and says which seed failed so it can be run again. */
function rounds(share: number, body: (r: ReturnType<typeof tools>, round: number) => void) {
  for (let i = 0; i < Math.max(5, Math.round(ROUNDS * share)); i++) {
    const seed = (SEED + i * 7919) | 0
    try {
      body(tools(rng(seed)), i)
    } catch (e) {
      throw new Error(`seed ${seed} (round ${i}): ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
  }
}
function tools(r: () => number) {
  const int = (from: number, to: number) => from + Math.floor(r() * (to - from + 1))
  const pick = <T>(list: readonly T[]) => list[int(0, list.length - 1)]
  const digits = (n: number) => Array.from({ length: n }, () => int(0, 9)).join('')
  return { r, int, pick, digits }
}
type Tools = ReturnType<typeof tools>
const timed = <T>(limit: number, what: () => T): T => {
  const t = performance.now()
  const out = what()
  expect(performance.now() - t, 'milliseconds taken').toBeLessThan(limit)
  return out
}

const EVERY = new Set(KINDS.map((k) => k.id))
const withCheck = (start: string, ok: (s: string) => boolean) => start + Array.from({ length: 10 }, (_, d) => d).find((d) => ok(start + d))
/** A made-up number of a kind that must always be found, however the page around it reads. */
const planted = ({ pick, int, digits }: Tools): { kind: Kind; text: string } => {
  const letters = (n: number) => Array.from({ length: n }, () => pick([...'ABCDEFGHJKLMNPQRSTUVWXYZ'])).join('')
  const groups = (s: string, by: string) => s.match(/.{4}/g)!.join(by)
  return pick([
    () => ({ kind: 'aadhaar' as const, text: groups(withCheck(int(2, 9) + digits(10), verhoeff), pick([' ', '-'])) }),
    () => ({ kind: 'pan' as const, text: `${letters(3)}P${letters(1)}${digits(4)}${letters(1)}` }),
    () => ({ kind: 'card' as const, text: groups(withCheck('4' + digits(14), luhn), pick([' ', '-'])) }),
    () => ({ kind: 'email' as const, text: `${pick(['asha', 'r.kumar', 'info'])}${int(1, 99)}@${pick(['example.com', 'mail.example.co.in'])}` }),
    () => ({ kind: 'phone' as const, text: `+91 ${int(6, 9)}${digits(4)} ${digits(5)}` }),
  ])()
}
const NASTY = ['0', '1', '7', ' ', ' ', '-', '.', '/', '@', '+', '(', ')', ':', 'a', 'A', 'P', 'Z', 'x', '\u00a0', '\u200d', '०', '९', 'अ', '😀', '\n', '<', '|', '%', 'aadhaar', 'a/c no', 'dob', 'pan', 'mob', 'passport', 'ssn']

it('personal numbers: quick on any text, in order, on the page, and never missing a plain one', () => {
  rounds(1, (t) => {
    const noise = (n: number) => Array.from({ length: n }, () => t.pick(NASTY)).join('')
    // Words stand between it and the noise, so what was put there can be read as one thing only. Sometimes a row's own
    // number comes just before it, as in a table.
    const put = Array.from({ length: t.int(1, 4) }, () => planted(t))
    const text = put.map((p) => `${noise(t.int(0, 200))} said the clerk, ${t.pick(['', '', `${t.int(1, 9)} `, `${t.int(1, 9)}. `])}${p.text}, who left. `).join('') + noise(t.int(0, 200))
    const letters = [...text]
    const found = timed(1500, () => findPersonal(letters, { kinds: EVERY }))
    let last = 0
    for (const p of found) {
      expect(p.start).toBeGreaterThanOrEqual(last)
      expect(p.end).toBeGreaterThan(p.start)
      last = p.end
    }
    expect(last).toBeLessThanOrEqual(letters.length)
    const said = found.map((p) => letters.slice(p.start, p.end).join(''))
    for (const p of put) expect(said.some((s) => s.includes(p.text)), `${p.kind} ${p.text} found among ${JSON.stringify(said)}`).toBe(true)
    // With the last four left showing, everything else about the finds is the same.
    const short = findPersonal(letters, { kinds: EVERY, keepLast4: true })
    expect(short.map((p) => [p.kind, p.start])).toEqual(found.map((p) => [p.kind, p.start]))
    short.forEach((p, i) => {
      const left = letters.slice(p.end, found[i].end).filter((c) => /[^\s-]/.test(c)).length
      expect([0, 4]).toContain(left)
    })
  })
})

it('personal numbers: no text, however long or repetitive, makes the search crawl', () => {
  for (const bit of ['1', '1 ', '12-', 'a@', 'a.', '@a.', '(', '+9', '2345 ', 'A', 'AB12', 'dob ', '0/', '<<', 'a/c ', '१ ', ' ', '1.1.', 'GB', 'x@x-'])
    timed(4000, () => findPersonal([...bit.repeat(Math.ceil(120_000 / bit.length))], { kinds: EVERY }))
})

it('file names lose the numbers in them, and always leave a name', () => {
  rounds(1, (t) => {
    const p = planted(t)
    const name = `${t.pick(['', 'scan_', 'my file ', 'Asha-'])}${p.text}${t.pick(['', '_final', ' (2)', '.'])}`
    const clean = nameWithoutNumbers(name)
    expect(clean).not.toBe('')
    expect(clean).not.toContain(p.text)
    expect(nameWithoutNumbers(clean)).toBe(clean)
  })
})

const canvas = (w: number, h: number, tone = 255) => ({ data: new Uint8ClampedArray(w * h * 4).fill(tone), width: w, height: h })
/** Patches of random size and darkness, down to single specks: nothing in particular, over and over. */
const scribble = (p: ReturnType<typeof canvas>, t: Tools, patches: number) => {
  for (let k = 0; k < patches; k++) {
    const [w, h, c] = [t.int(1, t.pick([2, 8, 60, p.width])), t.int(1, t.pick([2, 8, 60, p.height])), t.int(0, 255)]
    const [x0, y0] = [t.int(0, p.width - 1), t.int(0, p.height - 1)]
    for (let y = y0; y < Math.min(p.height, y0 + h); y++) for (let x = x0; x < Math.min(p.width, x0 + w); x++) p.data.fill(c, (y * p.width + x) * 4, (y * p.width + x) * 4 + 3)
  }
}

it('QR codes: found wherever they are on a busy page, and every box lies on the page', () => {
  rounds(0.15, (t) => {
    const p = canvas(t.int(300, 900), t.int(300, 900))
    scribble(p, t, t.int(0, 150))
    const size = t.pick([21, 25, 33, 45])
    const unit = t.int(3, Math.max(3, Math.floor(240 / size)))
    const side = size * unit
    const [x0, y0] = [t.int(4 * unit, p.width - side - 4 * unit), t.int(4 * unit, p.height - side - 4 * unit)]
    // The clear edge every code has round it by its own standard.
    for (let y = y0 - 4 * unit; y < y0 + side + 4 * unit; y++) p.data.fill(255, (y * p.width + x0 - 4 * unit) * 4, (y * p.width + x0 + side + 4 * unit) * 4)
    qrLike(size, t.int(1, 9999)).forEach((row, r) => row.forEach((on, c) => {
      if (on) for (let y = 0; y < unit; y++) p.data.fill(0, ((y0 + r * unit + y) * p.width + x0 + c * unit) * 4, ((y0 + r * unit + y) * p.width + x0 + (c + 1) * unit) * 4)
    }))
    const found = timed(3000, () => findQrCodes(p))
    for (const b of found) {
      expect(Math.min(b.x, b.y, b.w, b.h)).toBeGreaterThanOrEqual(0)
      expect(Math.max(b.x + b.w, b.y + b.h)).toBeLessThanOrEqual(1 + 1e-9)
    }
    const over = found.some((b) => b.x * p.width <= x0 && b.y * p.height <= y0 && (b.x + b.w) * p.width >= x0 + side && (b.y + b.h) * p.height >= y0 + side)
    expect(over, `a ${size} code of ${unit} px squares at ${x0}, ${y0} on ${p.width} × ${p.height}`).toBe(true)
  })
})

it('box fitting: never off the page, never not a number, whatever is on it', () => {
  rounds(1, (t) => {
    const p = canvas(t.int(1, 300), t.int(1, 120), t.pick([255, 230, 20]))
    scribble(p, t, t.int(0, 40))
    const box = () => {
      const [x, y] = [t.r(), t.r()]
      return { x, y, w: t.r() * (1 - x), h: t.r() * (1 - y) }
    }
    const fine = (b: { x: number; y: number; w: number; h: number }) => {
      for (const v of [b.x, b.y, b.w, b.h]) expect(v).toBeGreaterThanOrEqual(0)
      expect(Math.max(b.x + b.w, b.y + b.h)).toBeLessThanOrEqual(1 + 1e-9)
    }
    fine(snapToInk(box(), p, { left: t.pick(['word', 'letter']), right: t.pick(['word', 'letter']) }))
    const whole = Array.from({ length: t.int(0, 3) }, box)
    const cut = cutNumber(whole, t.r(), '1234 5678 9012', t.int(1, 4), (s) => s.length, p)
    if (cut) fine(cut)
  })
})

it('scans and photos: cleaned or left alone, never broken', () => {
  rounds(0.1, (t) => {
    const p = canvas(t.int(1, 700), t.int(1, 700), t.pick([255, 200, 90, 0]))
    scribble(p, t, t.int(0, 120))
    const before = p.data.slice()
    const plan = cleanPixels(p, { straighten: t.r() < 0.5, whiten: t.r() < 0.5, edges: t.r() < 0.5, look: t.pick(['colour', 'grey']) })
    if (!plan) expect(p.data, 'not paper, so not touched').toEqual(before)
    else {
      expect(Math.abs(plan.angle)).toBeLessThanOrEqual(45)
      expect(plan.scale).toBeGreaterThan(0.5)
      expect(plan.scale).toBeLessThanOrEqual(1)
    }
    const corners = findCorners(p)
    for (const [x, y] of corners ?? []) {
      expect(x).toBeGreaterThan(-0.2)
      expect(x).toBeLessThan(1.2)
      expect(y).toBeGreaterThan(-0.2)
      expect(y).toBeLessThan(1.2)
    }
  })
})

it('a flattened photo has a sane size for any four corners a hand could drag', () => {
  rounds(2, (t) => {
    const c = inOrder(Array.from({ length: 4 }, (): Point => [t.r(), t.r()])) as Corners
    if (!isSheet(c)) return
    const [w, h] = [t.int(50, 6000), t.int(50, 6000)]
    expect(trueShape(c, w, h)).toBeGreaterThan(0)
    const size = flatSize(c, w, h, 3600, t.pick(['auto', 'a4', 'letter']))
    for (const v of Object.values(size).flat()) if (typeof v === 'number') expect(Number.isFinite(v) && v > 0, JSON.stringify(size)).toBe(true)
  })
})

it('the scanner makes a page of any picture, with its corners anywhere, and never one that is larger than it was asked for', () => {
  rounds(0.15, (t) => {
    const [width, height] = [t.int(1, 220), t.int(1, 220)]
    const picture = { data: Uint8ClampedArray.from({ length: width * height * 4 }, () => (t.r() < 0.5 ? t.int(200, 255) : t.int(0, 255))), width, height }
    const seen = lookAt(picture, t.pick([true, false]), true)
    expect(!seen.corners).toBe(!seen.print)
    const any = inOrder(Array.from({ length: 4 }, (): Point => [t.r(), t.r()])) as Corners
    const corners = seen.corners ?? (isSheet(any) ? any : null)
    const longest = t.int(20, 400)
    const page = timed(2000, () => makePage(picture, { corners, paper: t.pick(['auto', 'a4', 'a5', 'letter', 'legal', 'card']), look: t.pick(['colour', 'grey', 'mono', 'photo']), ink: t.int(-2, 2), turns: t.int(-5, 5), longest }))
    expect(page.data.length).toBe(page.width * page.height * 4)
    expect(Math.max(page.width, page.height)).toBeLessThanOrEqual(longest)
    for (const v of [page.width, page.height, ...page.points]) expect(Number.isFinite(v) && v > 0, String(v)).toBe(true)
  })
})

it('the scanner never takes two pictures without the paper having been still between them, whatever the camera shows', () => {
  rounds(1, (t) => {
    const hand = steadyHand()
    const at = (dx: number, dy: number, half: number): Corners => [[0.5 - half + dx, 0.5 - half + dy], [0.5 + half + dx, 0.5 - half + dy], [0.5 + half + dx, 0.5 + half + dy], [0.5 - half + dx, 0.5 + half + dy]]
    let [now, taken] = [0, -Infinity]
    let place = at(0, 0, 0.3)
    for (let i = 0; i < 120; i++) {
      now += t.int(20, 500)
      if (t.r() < 0.15) place = at(t.r() * 0.4 - 0.2, t.r() * 0.4 - 0.2, 0.05 + t.r() * 0.4)
      const print = t.r() < 0.2 ? null : Float32Array.from({ length: 20 }, () => t.r() - 0.5)
      const { aim, progress } = hand.see({ corners: t.r() < 0.1 ? null : place, print, at: now })
      expect(progress >= 0 && progress <= 1).toBe(true)
      if (aim !== 'shoot') continue
      expect(now - taken).toBeGreaterThanOrEqual(HOLD_MS)
      taken = now
      hand.took(place, print)
    }
  })
})

it('pages per sheet: every page is printed exactly once, inside the paper', () => {
  rounds(1, (t) => {
    const count = t.int(1, 400)
    const plan = planSheets(count, [t.int(1, 5000), t.int(1, 5000)], { kind: t.pick(['pages', 'booklet']), per: t.pick([2, 4, 6, 9] as PerSheet[]), paper: t.pick(['a4', 'letter']), frame: false })
    const every = Array.from({ length: count }, (_, i) => i)
    expect(plan.sides.flat().filter((p) => p !== null).sort((a, b) => a! - b!)).toEqual(every)
    expect(bookletSides(count).flat().filter((p) => p !== null).sort((a, b) => a! - b!)).toEqual(every)
    for (const c of plan.cells) {
      expect(Math.min(c.x, c.y)).toBeGreaterThan(0)
      expect(c.width).toBeGreaterThan(0)
      expect(c.x + c.width).toBeLessThan(plan.size[0])
      expect(c.y + c.height).toBeLessThan(plan.size[1])
    }
  })
})

it('Markdown: any page and any tags come out as text, with nothing a viewer would run', () => {
  rounds(1, (t) => {
    const words = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '[a](javascript:alert(1))', '# x', '1. y', '- z', '* w', '|', '`', '\\', '', ' ', '\u0000', 'plain', '😀', '•', 'नमस्ते']
    const pieces = Array.from({ length: t.int(0, 60) }, () => ({ str: t.pick(words), x: t.pick([0, 50, 300, -10, 1e9]), y: t.pick([10, 24, 24.4, 700, -5]), width: t.pick([0, 5, 90, -3]), size: t.pick([0, 8, 12, 30, 400]), bold: t.r() < 0.3, id: t.r() < 0.5 ? String(t.int(0, 9)) : undefined }))
    const tag = (deep: number): Tag => ({ role: t.pick(['P', 'H1', 'H6', 'H', 'L', 'LI', 'LBody', 'Table', 'TR', 'TD', 'TH', 'Figure', 'Span', 'Title', 'BlockQuote', 'Odd', undefined as never]), ...(t.r() < 0.4 ? { type: 'content', id: String(t.int(0, 9)) } : {}), ...(t.r() < 0.1 ? { alt: t.pick(words) } : {}), children: deep ? Array.from({ length: t.int(0, 4) }, () => tag(deep - 1)) : [] })
    const pages: PagePieces[] = Array.from({ length: t.int(1, 3) }, () => ({ pieces, tree: t.r() < 0.6 ? tag(t.int(0, 5)) : null }))
    const out = timed(2000, () => toMarkdown(pages))
    // Every < and [ is written with a backslash before it, so none of it is a tag or a link.
    expect(out).not.toMatch(/(^|[^\\])(\\\\)*<\/?(script|img)/)
    expect(out).not.toMatch(/(^|[^\\])(\\\\)*\]\(javascript/)
  })
})

it('pages put together for Word and Excel: proper files, in good time, with every word in them once', () => {
  const said = (b: Block): string => (b.kind === 'para' ? b.runs.map((r) => r.text).join('') : b.kind === 'table' ? b.rows.map((r) => r.cells.map((c) => c?.paras.map(said).join(' ') ?? '').join(' ')).join(' ') : '')
  const parser = new (new JSDOM('').window.DOMParser)()
  rounds(0.15, (t) => {
    const place = (most: number) => t.pick([() => t.int(0, most), () => t.int(0, most), () => t.int(0, 10) * 60, () => t.int(0, 50) * 12, () => t.pick([-50, 0, 1e7, -1e9, 0.0001])])()
    let n = 0
    const pages = Array.from({ length: t.int(1, 4) }, (): PageParts => {
      const words = Array.from({ length: t.int(0, 150) }, () => {
        const size = t.pick([0, 0.5, 6, 10, 10, 10, 14, 24, 900])
        return { str: `${t.pick(['', '• ', '1. ', '(a) ', '₹ ', '<b>&"', '\u0000', '\ud800', '-'])}q${++n}z`, x: place(600), y: place(800), width: t.pick([0, 5, 30, 30, 30, 200, -4]), size, font: t.pick(['Arial', 'A & B', undefined]), bold: t.r() < 0.2, color: t.pick([undefined, '#ffffff', '#12ab34', 'red;"']), rtl: t.r() < 0.05 || undefined, role: t.pick([undefined, undefined, 'H1', 'TD']), link: t.pick([undefined, undefined, 'https://example.com/"&<']), stretch: t.pick([undefined, 58]) }
      })
      const rules = Array.from({ length: t.pick([0, 4, 60]) }, () => {
        const [a, b, c] = [place(600), place(800), place(600)]
        return t.r() < 0.5 ? { x1: Math.min(a, c), x2: Math.max(a, c), y1: b, y2: b, thick: t.pick([0, 1, 40]), color: t.pick(['#000000', '']) } : { x1: a, x2: a, y1: Math.min(b, c), y2: Math.max(b, c) }
      })
      const fills = Array.from({ length: t.pick([0, 0, 30]) }, () => ({ x: place(600), y: place(800), w: t.int(0, 600), h: t.int(0, 300), color: t.pick(['#ffffff', '#ddeeff', 'none']) }))
      return { width: t.pick([600, 1, 14400]), height: t.pick([800, 1]), words, rules, fills, pictures: t.r() < 0.2 ? [{ x: place(600), y: place(800), w: t.int(0, 300), h: t.int(0, 300), key: 'a' }] : [] }
    })
    const [docx, xlsx] = timed(4000, () => {
      const doc = buildDoc(pages)
      const { sheets, tables } = sheetsOf(doc)
      const all = [doc.header && said(doc.header.para), ...doc.pages.map((p) => p.bands.map((b) => b.columns.map((c) => c.blocks.map(said).join(' ')).join(' ')).join(' '))].join(' ')
      const got = all.match(/q\d+z/g) ?? []
      const lost = pages.flatMap((p) => p.words).filter((w) => !got.includes(/q\d+z/.exec(w.str)![0]))
      if (!doc.header && !doc.footer) expect([lost.map((w) => ({ ...w })), got.length]).toEqual([[], n])
      return [writeDocx({ ...doc, images: { a: { bytes: new Uint8Array([1]), type: 'png' } } }), tables ? writeXlsx(sheets) : null]
    })
    for (const file of [docx, xlsx]) {
      if (!file) continue
      for (const [name, bytes] of Object.entries(unzipSync(file))) {
        if (!/\.(xml|rels)$/.test(name)) continue
        const xml = new TextDecoder().decode(bytes)
        expect(parser.parseFromString(xml, 'application/xml').querySelector('parsererror')?.textContent, name).toBeUndefined()
        expect(xml, name).not.toMatch(/NaN|Infinity|undefined/)
      }
    }
  })
})

it('what a page says its writing says: each word once and in order, and never stuck on a broken page', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const N = PDFName.of
  const words = ['हिंदी', 'रिपोर्ट', 'কি', 'கோ', 'क्षत्रिय', 'plain', 'a(b)\\c', '>>', 'EMC', '']
  const hex = (w: string) => `<FEFF${[...Array(w.length).keys()].map((i) => w.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`
  const all: { seed: number; content: string; inner: string; want: string[] }[] = []
  rounds(0.25, (t, i) => {
    const want: string[] = []
    let y = 780
    // Stretches within stretches: the outermost that says something is the one that counts.
    const piece = (deep: number, said: boolean): string => {
      const show = () => (said || want.push('ab'), `BT /F1 10 Tf 50 ${(y -= 14)} Td (ab) Tj ET `)
      const kind = t.int(0, 5)
      const inside = () => Array.from({ length: t.int(0, 2) }, () => (deep ? piece(deep - 1, true) : '')).join('')
      if (kind === 0 || !deep) return show()
      if (kind === 1) return `/P <</MCID ${t.int(0, 9)}>> BDC ${piece(deep - 1, said)}EMC `
      if (kind === 2) return `/Artifact BMC ${piece(deep - 1, said)}EMC `
      const w = t.pick(words)
      if (!said && w) want.push(w)
      const what = `/Span<<${t.pick(['', '/K<</ActualText(no)>>', '/Lang (hi)'])}/ActualText${hex(w)}>>BDC `
      return `${what}BT /F1 10 Tf 50 ${(y -= 14)} Td (xy) Tj ET ${inside()}EMC `
    }
    const content = Array.from({ length: t.int(1, 12) }, () => piece(3, false)).join('')
    all.push({ seed: i, content, inner: '', want })
    // The same page, damaged: anything may come of it but a crash or a long wait.
    let broken = content
    for (let k = t.int(1, 8); k; k--) {
      const at = t.int(0, broken.length)
      broken = broken.slice(0, at) + t.pick(['', '<<', '>>', '(', ')', '<', '/', '%', ' BI ID ', ' EMC ', '\u0000', ' BDC ', '[']) + broken.slice(at + t.int(0, 6))
    }
    timed(500, () => [...tokens(broken)])
    all.push({ seed: i, content: broken, inner: 'broken', want: [] })
  })
  for (const { seed, content, inner, want } of all) {
    const doc = await PDFDocument.create()
    const p = doc.addPage()
    p.node.set(N('Resources'), doc.context.obj({ Font: { F1: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } } }))
    p.node.set(N('Contents'), doc.context.register(doc.context.stream(content)))
    const marks = timed(500, () => marksOn(doc, 0))
    const pdf = await pdfjs.getDocument({ data: await doc.save(), verbosity: 0 }).promise
    // pdf.js may refuse a damaged page, which is said to whoever opened it.
    const { items } = await (await pdf.getPage(1)).getTextContent({ includeMarkedContent: true }).catch((e) => {
      if (!inner) throw e
      return { items: [] }
    })
    const said = marks && say(items, marks)
    await pdf.loadingTask.destroy()
    if (inner) {
      if (said) spaced(said)
      continue
    }
    const got = (said ?? items).flatMap((i) => ('str' in i && i.str.trim() ? [i.str] : []))
    // Without a word that is said, the shapes are what there is.
    if (marks) expect(got, `round ${seed} of ${SEED}: ${content}`).toEqual(want.map((w) => w.normalize('NFC')))
  }
})
