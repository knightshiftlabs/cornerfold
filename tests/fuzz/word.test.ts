// Fuzzing the Word reader: real .docx files with their insides changed at random, through the same code the app uses.
// Refusing a broken file is fine. Hanging, or producing a PDF that can't be opened, is not.
import { expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { unzipSync, zipSync } from 'fflate'
import { PDFDocument } from '@cantoo/pdf-lib'
import { readWord } from '../../src/lib/wordRead'
import { layOut } from '../../src/lib/wordLayout'
import { installBrowserImageApis } from '../helpers/canvas'
import { sampleDocx, sectionedDocx } from '../helpers/word'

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

const EXTREME = ['0', '-1', '99999999', '-99999999', '1e308', 'NaN', '']
const PIECES = ['<w:p>', '</w:p>', '<w:tbl>', '</w:tbl>', '<w:tr/>', '<w:numId w:val="99999"/>', '<w:ilvl w:val="99"/>', '<w:cols w:num="100000"/>', '<w:pgSz w:w="0" w:h="0"/>', '<w:pgMar w:left="99999" w:right="99999"/>', '&#0;', '&bogus;', '<!DOCTYPE a [<!ENTITY b "bb">]>', ']]>', '<w:br w:type="page"/>'.repeat(20)]

/** Changes the text inside one of the parts, or the bytes of the zip itself. */
function mutate(src: Uint8Array, r: () => number) {
  const pick = (n: number) => Math.floor(r() * n)
  if (pick(5) === 0) {
    const b = src.slice()
    for (let i = 0, n = 1 + pick(30); i < n; i++) b[pick(b.length)] = pick(256)
    return pick(3) === 0 ? b.subarray(0, 1 + pick(b.length)) : b
  }
  const parts = unzipSync(src)
  const names = Object.keys(parts).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))
  for (let k = 0, n = 1 + pick(4); k < n; k++) {
    // The document itself most of the time, since most of the reading is there.
    const name = pick(3) ? 'word/document.xml' : names[pick(names.length)]
    let s = new TextDecoder().decode(parts[name])
    const at = pick(s.length)
    switch (pick(5)) {
      case 0:
        s = s.slice(0, at) + PIECES[pick(PIECES.length)] + s.slice(at)
        break
      case 1:
        s = s.slice(0, at) + s.slice(at + 1 + pick(300))
        break
      case 2: {
        const chunk = s.slice(at, at + pick(800))
        s = s.slice(0, at) + chunk + s.slice(at)
        break
      }
      case 3: {
        const nums = [...s.matchAll(/="(\d+)"/g)]
        if (!nums.length) break
        const m = nums[pick(nums.length)]
        s = `${s.slice(0, m.index)}="${EXTREME[pick(EXTREME.length)]}"${s.slice(m.index + m[0].length)}`
        break
      }
      default:
        if (pick(4) === 0 && name !== 'word/document.xml') delete parts[name]
    }
    if (parts[name]) parts[name] = new TextEncoder().encode(s)
  }
  return zipSync(parts, { level: 1 })
}

it(`the Word reader survives ${ITERATIONS} broken files (seed ${SEED})`, async () => {
  installBrowserImageApis()
  const seeds = [await sampleDocx(), await sectionedDocx()]
  const r = rng(SEED)
  let opened = 0
  const failures: string[] = []
  for (let i = 0; i < ITERATIONS; i++) {
    const file = mutate(seeds[i % seeds.length], r)
    const keep = (why: string) => {
      mkdirSync('tests/fuzz/failures', { recursive: true })
      writeFileSync(`tests/fuzz/failures/word-${SEED}-${i}.docx`, file)
      failures.push(`#${i}: ${why}`)
    }
    const began = Date.now()
    let out: Uint8Array | null = null
    try {
      const { blocks, setup } = await readWord(file)
      out = (await layOut(blocks, setup)).bytes
    } catch (e) {
      if (e instanceof RangeError && /memory|array length|call stack/i.test(e.message)) keep(String(e))
    }
    if (Date.now() - began > SLOW) keep(`took ${Date.now() - began} ms`)
    if (!out) continue
    opened++
    const pages = await PDFDocument.load(out).then((d) => d.getPageCount()).catch((e) => (keep(`unreadable PDF: ${e}`), 1))
    if (pages < 1) keep('a PDF with no pages')
  }
  console.log(`Word fuzz: seed ${SEED}, ${opened} of ${ITERATIONS} opened, ${failures.length} failures`)
  expect(failures).toEqual([])
  expect(opened).toBeGreaterThan(0) // a fuzzer whose every file is refused at the door tests nothing
}, 1_200_000)
